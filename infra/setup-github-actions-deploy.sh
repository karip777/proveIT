#!/usr/bin/env bash
#
# setup-github-actions-deploy.sh — Bootstrap GitHub Actions OIDC deploy access.
#
# Creates or updates:
#   - AWS IAM OIDC provider for token.actions.githubusercontent.com
#   - IAM role trusted by a single GitHub repository + branch
#   - Inline policy for ECR push + ECS deploy
#   - Optional GitHub Actions secret containing the role ARN
#
# Usage:
#   ./infra/setup-github-actions-deploy.sh
#   AWS_PROFILE=proveit ./infra/setup-github-actions-deploy.sh
#   GITHUB_REPO=karip777/proveIT GITHUB_BRANCH=main ./infra/setup-github-actions-deploy.sh
#   SET_GITHUB_SECRET=0 ./infra/setup-github-actions-deploy.sh
#
set -euo pipefail

AWS_REGION="${AWS_REGION:-us-east-1}"
AWS_PROFILE="${AWS_PROFILE:-proveit}"
AWS_ACCOUNT_ID="${AWS_ACCOUNT_ID:-}"
GITHUB_REPO="${GITHUB_REPO:-karip777/proveIT}"
GITHUB_BRANCH="${GITHUB_BRANCH:-main}"
ROLE_NAME="${ROLE_NAME:-proveit-github-actions-deploy}"
POLICY_NAME="${POLICY_NAME:-proveit-github-actions-deploy-inline}"
GITHUB_SECRET_NAME="${GITHUB_SECRET_NAME:-AWS_DEPLOY_ROLE_ARN}"
ECR_REPO="${ECR_REPO:-proveit-backend}"
TASK_ROLE_NAME="${TASK_ROLE_NAME:-proveit-ecs-task-role}"
EXECUTION_ROLE_NAME="${EXECUTION_ROLE_NAME:-proveit-ecs-execution-role}"
SET_GITHUB_SECRET="${SET_GITHUB_SECRET:-1}"

OIDC_URL="https://token.actions.githubusercontent.com"
OIDC_HOST="token.actions.githubusercontent.com"
OIDC_AUDIENCE="sts.amazonaws.com"
OIDC_THUMBPRINT="6938fd4d98bab03faadb97b34396831e3780aea1"

PROFILE_ARGS=(--region "$AWS_REGION")
if [[ -n "$AWS_PROFILE" ]]; then
  PROFILE_ARGS+=(--profile "$AWS_PROFILE")
fi

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Missing required command: $1" >&2
    exit 1
  fi
}

require_cmd aws

if [[ -z "$AWS_ACCOUNT_ID" ]]; then
  AWS_ACCOUNT_ID="$(aws sts get-caller-identity "${PROFILE_ARGS[@]}" --query 'Account' --output text)"
fi

ROLE_ARN="arn:aws:iam::${AWS_ACCOUNT_ID}:role/${ROLE_NAME}"
PROVIDER_ARN="arn:aws:iam::${AWS_ACCOUNT_ID}:oidc-provider/${OIDC_HOST}"
REPO_SUBJECT="repo:${GITHUB_REPO}:ref:refs/heads/${GITHUB_BRANCH}"
ECR_REPO_ARN="arn:aws:ecr:${AWS_REGION}:${AWS_ACCOUNT_ID}:repository/${ECR_REPO}"
TASK_ROLE_ARN="arn:aws:iam::${AWS_ACCOUNT_ID}:role/${TASK_ROLE_NAME}"
EXECUTION_ROLE_ARN="arn:aws:iam::${AWS_ACCOUNT_ID}:role/${EXECUTION_ROLE_NAME}"

TMPDIR="$(mktemp -d)"
trap 'rm -rf "$TMPDIR"' EXIT

TRUST_POLICY_FILE="$TMPDIR/trust-policy.json"
INLINE_POLICY_FILE="$TMPDIR/inline-policy.json"

cat > "$TRUST_POLICY_FILE" <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "Federated": "${PROVIDER_ARN}"
      },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": {
          "${OIDC_HOST}:aud": "${OIDC_AUDIENCE}",
          "${OIDC_HOST}:sub": "${REPO_SUBJECT}"
        }
      }
    }
  ]
}
EOF

cat > "$INLINE_POLICY_FILE" <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "EcrLogin",
      "Effect": "Allow",
      "Action": [
        "ecr:GetAuthorizationToken"
      ],
      "Resource": "*"
    },
    {
      "Sid": "EcrPushImage",
      "Effect": "Allow",
      "Action": [
        "ecr:BatchCheckLayerAvailability",
        "ecr:BatchGetImage",
        "ecr:CompleteLayerUpload",
        "ecr:DescribeImages",
        "ecr:DescribeRepositories",
        "ecr:GetDownloadUrlForLayer",
        "ecr:InitiateLayerUpload",
        "ecr:PutImage",
        "ecr:UploadLayerPart"
      ],
      "Resource": "${ECR_REPO_ARN}"
    },
    {
      "Sid": "EcsDeploy",
      "Effect": "Allow",
      "Action": [
        "ecs:DescribeServices",
        "ecs:DescribeTaskDefinition",
        "ecs:RegisterTaskDefinition",
        "ecs:UpdateService"
      ],
      "Resource": "*"
    },
    {
      "Sid": "PassTaskRoles",
      "Effect": "Allow",
      "Action": "iam:PassRole",
      "Resource": [
        "${TASK_ROLE_ARN}",
        "${EXECUTION_ROLE_ARN}"
      ]
    }
  ]
}
EOF

echo "→ Ensuring GitHub Actions OIDC provider exists..."
EXISTING_PROVIDER_ARN="$(
  aws iam list-open-id-connect-providers "${PROFILE_ARGS[@]}" \
    --query "OpenIDConnectProviderList[?contains(Arn, '${OIDC_HOST}')].Arn | [0]" \
    --output text
)"

if [[ -z "$EXISTING_PROVIDER_ARN" || "$EXISTING_PROVIDER_ARN" == "None" ]]; then
  aws iam create-open-id-connect-provider "${PROFILE_ARGS[@]}" \
    --url "$OIDC_URL" \
    --client-id-list "$OIDC_AUDIENCE" \
    --thumbprint-list "$OIDC_THUMBPRINT" \
    >/dev/null
  echo "  Created ${PROVIDER_ARN}"
else
  echo "  Reusing ${EXISTING_PROVIDER_ARN}"
fi

echo "→ Ensuring deploy role exists..."
if aws iam get-role "${PROFILE_ARGS[@]}" --role-name "$ROLE_NAME" >/dev/null 2>&1; then
  aws iam update-assume-role-policy "${PROFILE_ARGS[@]}" \
    --role-name "$ROLE_NAME" \
    --policy-document "file://${TRUST_POLICY_FILE}"
  echo "  Updated trust policy for ${ROLE_NAME}"
else
  aws iam create-role "${PROFILE_ARGS[@]}" \
    --role-name "$ROLE_NAME" \
    --assume-role-policy-document "file://${TRUST_POLICY_FILE}" \
    --description "GitHub Actions OIDC deploy role for ${GITHUB_REPO}" \
    >/dev/null
  echo "  Created ${ROLE_NAME}"
fi

echo "→ Updating inline deploy policy..."
aws iam put-role-policy "${PROFILE_ARGS[@]}" \
  --role-name "$ROLE_NAME" \
  --policy-name "$POLICY_NAME" \
  --policy-document "file://${INLINE_POLICY_FILE}"
echo "  Policy ${POLICY_NAME} applied"

if [[ "$SET_GITHUB_SECRET" == "1" ]]; then
  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    echo "→ Updating GitHub Actions secret ${GITHUB_SECRET_NAME}..."
    gh secret set "$GITHUB_SECRET_NAME" --repo "$GITHUB_REPO" --body "$ROLE_ARN"
    echo "  Secret updated for ${GITHUB_REPO}"
  else
    echo "→ Skipping GitHub secret update (gh missing or unauthenticated)"
    echo "  Set ${GITHUB_SECRET_NAME} manually to ${ROLE_ARN}"
  fi
else
  echo "→ Skipping GitHub secret update (SET_GITHUB_SECRET=0)"
  echo "  Set ${GITHUB_SECRET_NAME} manually to ${ROLE_ARN}"
fi

echo ""
echo "GitHub Actions deploy bootstrap complete."
echo "  AWS account:   ${AWS_ACCOUNT_ID}"
echo "  Repository:    ${GITHUB_REPO}"
echo "  Branch:        ${GITHUB_BRANCH}"
echo "  OIDC provider: ${PROVIDER_ARN}"
echo "  Role ARN:      ${ROLE_ARN}"
