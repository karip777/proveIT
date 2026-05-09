#!/usr/bin/env bash
#
# deploy.sh — Build, push, and deploy the ProveIT backend to AWS ECS/Fargate.
#
# Prerequisites:
#   - AWS CLI configured with a profile (default: proveit)
#   - Docker installed and running
#   - ECR repository created
#   - ECS cluster + service already provisioned
#
# Usage:
#   ./deploy.sh                  # Build, push, and deploy
#   ./deploy.sh --skip-build     # Redeploy current image (force new task)
#
# Environment overrides (or set in .env.deploy):
#   AWS_REGION, AWS_ACCOUNT_ID, AWS_PROFILE, ECR_REPO, ECS_CLUSTER, ECS_SERVICE
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

# ── Load optional .env.deploy ───────────────────────────────────────
if [ -f .env.deploy ]; then
  set -a; source .env.deploy; set +a
fi

# ── Configuration (override via env vars or .env.deploy) ────────────
AWS_REGION="${AWS_REGION:-us-east-1}"
AWS_ACCOUNT_ID="${AWS_ACCOUNT_ID:?Set AWS_ACCOUNT_ID in env or .env.deploy}"
AWS_PROFILE="${AWS_PROFILE:-proveit}"
ECR_REPO="${ECR_REPO:-proveit-backend}"
ECS_CLUSTER="${ECS_CLUSTER:-proveit-cluster}"
ECS_SERVICE="${ECS_SERVICE:-proveit-backend-service}"
IMAGE_TAG="${IMAGE_TAG:-$(git rev-parse --short HEAD 2>/dev/null || echo latest)}"

ECR_URI="${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com/${ECR_REPO}"
FULL_IMAGE="${ECR_URI}:${IMAGE_TAG}"
PROFILE_FLAG=(--profile "${AWS_PROFILE}")

SKIP_BUILD=false
for arg in "$@"; do
  case "$arg" in
    --skip-build) SKIP_BUILD=true ;;
  esac
done

echo "╔══════════════════════════════════════════════╗"
echo "║  ProveIT Backend Deploy                      ║"
echo "╠══════════════════════════════════════════════╣"
echo "║  Region:   ${AWS_REGION}"
echo "║  Profile:  ${AWS_PROFILE}"
echo "║  ECR:      ${ECR_URI}"
echo "║  Tag:      ${IMAGE_TAG}"
echo "║  Cluster:  ${ECS_CLUSTER}"
echo "║  Service:  ${ECS_SERVICE}"
echo "╚══════════════════════════════════════════════╝"
echo ""

# ── Step 1: Authenticate Docker with ECR ────────────────────────────
echo "→ Logging into ECR..."
aws ecr get-login-password --region "$AWS_REGION" "${PROFILE_FLAG[@]}" \
  | docker login --username AWS --password-stdin "${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com"

# ── Step 2: Run tests ────────────────────────────────────────────────
if [ "$SKIP_BUILD" = false ]; then
  echo ""
  echo "→ Running test suite..."
  npm test -- --forceExit
  echo "✓ Tests passed"
fi

# ── Step 3: Build and push Docker image ─────────────────────────────
if [ "$SKIP_BUILD" = false ]; then
  echo ""
  echo "→ Building Docker image (ARM64 for Fargate Graviton)..."
  docker buildx build \
    --platform linux/arm64 \
    --load \
    -t "${ECR_REPO}:${IMAGE_TAG}" \
    -t "${ECR_REPO}:latest" \
    .

  echo ""
  echo "→ Tagging image..."
  docker rmi "${FULL_IMAGE}" "${ECR_URI}:latest" 2>/dev/null || true
  docker tag "${ECR_REPO}:${IMAGE_TAG}" "${FULL_IMAGE}"
  docker tag "${ECR_REPO}:latest" "${ECR_URI}:latest"

  echo ""
  echo "→ Pushing image to ECR..."
  docker push "${FULL_IMAGE}"
  docker push "${ECR_URI}:latest"

  echo "✓ Image pushed: ${FULL_IMAGE}"
else
  echo "→ Skipping build (--skip-build)"
fi

# ── Step 4: Register new task definition with updated image ─────────
echo ""
echo "→ Fetching current task definition..."
TASK_FAMILY="proveit-backend"

CURRENT_TASK_FILE="/tmp/proveit-current-task.json"
NEW_TASK_FILE="/tmp/proveit-new-task.json"

aws ecs describe-task-definition \
  --region "$AWS_REGION" "${PROFILE_FLAG[@]}" \
  --task-definition "$TASK_FAMILY" \
  --query 'taskDefinition' \
  --output json > "$CURRENT_TASK_FILE"

python3 -c "
import json

with open('$CURRENT_TASK_FILE', 'r', encoding='utf-8') as infile:
    td = json.load(infile)

container = td['containerDefinitions'][0]
container['image'] = '${FULL_IMAGE}'

def ensure_secret(name, source_name='APP_BASE_URL'):
    secrets = container.setdefault('secrets', [])
    if any(secret.get('name') == name for secret in secrets):
        return

    source_value = next(
        (
            secret.get('valueFrom')
            for secret in secrets
            if secret.get('name') == source_name
        ),
        None,
    )
    if not source_value:
        raise SystemExit(f'Cannot add {name}: missing {source_name} secret mapping')

    source_suffix = f':{source_name}::'
    if not source_value.endswith(source_suffix):
        raise SystemExit(f'Cannot derive {name}: unexpected {source_name} secret mapping format')

    secrets.append({
        'name': name,
        'valueFrom': f'{source_value[:-len(source_suffix)]}:{name}::',
    })

for analytics_secret in (
    'PUBLIC_APP_ENV',
    'PUBLIC_POSTHOG_KEY',
    'PUBLIC_POSTHOG_HOST',
):
    ensure_secret(analytics_secret)

out = {
    k: td[k]
    for k in (
        'family',
        'taskRoleArn',
        'executionRoleArn',
        'networkMode',
        'containerDefinitions',
        'requiresCompatibilities',
        'cpu',
        'memory',
        'runtimePlatform',
    )
    if k in td
}

with open('$NEW_TASK_FILE', 'w', encoding='utf-8') as outfile:
    json.dump(out, outfile)
"

REVISION=$(aws ecs register-task-definition \
  --region "$AWS_REGION" "${PROFILE_FLAG[@]}" \
  --cli-input-json "file://${NEW_TASK_FILE}" \
  --query 'taskDefinition.revision' \
  --output text)

echo "✓ Registered task definition revision: ${TASK_FAMILY}:${REVISION}"

# ── Step 5: Deploy new revision to ECS ────────────────────────────────
echo ""
echo "→ Updating ECS service (forcing new deployment)..."
aws ecs update-service \
  --region "$AWS_REGION" "${PROFILE_FLAG[@]}" \
  --cluster "$ECS_CLUSTER" \
  --service "$ECS_SERVICE" \
  --task-definition "${TASK_FAMILY}:${REVISION}" \
  --force-new-deployment \
  --query 'service.deployments[0].{status:status,desired:desiredCount,running:runningCount}' \
  --output table

echo ""
echo "✓ Deployment triggered. Monitoring..."

# ── Step 6: Wait for deployment to stabilize ────────────────────────
echo "→ Waiting for service to stabilize (this may take 2-5 minutes)..."
aws ecs wait services-stable \
  --region "$AWS_REGION" "${PROFILE_FLAG[@]}" \
  --cluster "$ECS_CLUSTER" \
  --services "$ECS_SERVICE" \
  2>/dev/null && echo "✓ Service is stable and healthy." \
  || echo "⚠ Timed out waiting for stabilization. Check AWS Console."

echo ""
echo "╔══════════════════════════════════════════════╗"
echo "║  Deploy complete                             ║"
echo "║                                              ║"
echo "║  Routes now live:                            ║"
echo "║    /           Landing page                  ║"
echo "║    /privacy    Privacy Policy                ║"
echo "║    /terms      Terms of Service              ║"
echo "║    /verify/*   Verification pages            ║"
echo "║    /author/*   Author profiles               ║"
echo "║    /admin      Moderator dashboard           ║"
echo "║    /api/v1/*   API endpoints                 ║"
echo "╚══════════════════════════════════════════════╝"
