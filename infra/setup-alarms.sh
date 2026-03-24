#!/usr/bin/env bash
#
# setup-alarms.sh — Create CloudWatch alarms for ProveIT production monitoring.
#
# Prerequisites:
#   - AWS CLI configured with proveit profile
#   - SNS topic for alert delivery (created by this script if missing)
#   - Backend must be publishing custom metrics to ProveIT/Backend namespace
#
# Usage:
#   ./setup-alarms.sh                    # Create all alarms
#   ./setup-alarms.sh --delete           # Delete all alarms
#   ALERT_EMAIL=you@example.com ./setup-alarms.sh   # Set alert email
#
set -euo pipefail

AWS_REGION="${AWS_REGION:-us-east-1}"
AWS_PROFILE="${AWS_PROFILE:-proveit}"
ALERT_EMAIL="${ALERT_EMAIL:-}"
SNS_TOPIC_NAME="proveit-alerts"
ECS_CLUSTER="proveit-cluster"
ECS_SERVICE="proveit-backend-service"
ALB_TARGET_GROUP="targetgroup/proveit-tg/9278ddc111f37909"
PROFILE=(--profile "$AWS_PROFILE" --region "$AWS_REGION")

# ── Delete mode ──────────────────────────────────────────────────
if [[ "${1:-}" == "--delete" ]]; then
  echo "Deleting ProveIT alarms..."
  for alarm in \
    proveit-wallet-balance-low \
    proveit-blockchain-failures \
    proveit-blockchain-pending-backlog \
    proveit-ecs-cpu-high \
    proveit-ecs-memory-high \
    proveit-alb-5xx-errors \
    proveit-alb-target-unhealthy \
    proveit-ecs-task-count-low; do
    aws cloudwatch delete-alarms --alarm-names "$alarm" "${PROFILE[@]}" 2>/dev/null || true
    echo "  Deleted $alarm"
  done
  echo "Done."
  exit 0
fi

# ── Create SNS topic ────────────────────────────────────────────
echo "→ Setting up SNS topic..."
TOPIC_ARN=$(aws sns create-topic --name "$SNS_TOPIC_NAME" "${PROFILE[@]}" --query 'TopicArn' --output text)
echo "  Topic: $TOPIC_ARN"

if [[ -n "$ALERT_EMAIL" ]]; then
  aws sns subscribe --topic-arn "$TOPIC_ARN" --protocol email --notification-endpoint "$ALERT_EMAIL" "${PROFILE[@]}" --output text > /dev/null
  echo "  Subscribed: $ALERT_EMAIL (check inbox to confirm)"
fi

echo ""
echo "→ Creating alarms..."

# ── 1. Wallet balance low (< 0.001 ETH) ─────────────────────────
aws cloudwatch put-metric-alarm "${PROFILE[@]}" \
  --alarm-name proveit-wallet-balance-low \
  --alarm-description "Blockchain wallet ETH balance is critically low — batch worker will stop registering captures" \
  --namespace ProveIT/Backend \
  --metric-name WalletBalanceETH \
  --dimensions Name=Environment,Value=production \
  --statistic Minimum \
  --period 300 \
  --evaluation-periods 2 \
  --threshold 0.001 \
  --comparison-operator LessThanThreshold \
  --treat-missing-data notBreaching \
  --alarm-actions "$TOPIC_ARN" \
  --ok-actions "$TOPIC_ARN"
echo "  ✓ proveit-wallet-balance-low (< 0.001 ETH)"

# ── 2. Blockchain failed captures > 0 ────────────────────────────
aws cloudwatch put-metric-alarm "${PROFILE[@]}" \
  --alarm-name proveit-blockchain-failures \
  --alarm-description "Captures have permanently failed blockchain registration after max retries" \
  --namespace ProveIT/Backend \
  --metric-name BlockchainFailedCaptures \
  --dimensions Name=Environment,Value=production \
  --statistic Maximum \
  --period 300 \
  --evaluation-periods 1 \
  --threshold 0 \
  --comparison-operator GreaterThanThreshold \
  --treat-missing-data notBreaching \
  --alarm-actions "$TOPIC_ARN" \
  --ok-actions "$TOPIC_ARN"
echo "  ✓ proveit-blockchain-failures (any FAILED captures)"

# ── 3. Blockchain pending backlog > 50 ───────────────────────────
aws cloudwatch put-metric-alarm "${PROFILE[@]}" \
  --alarm-name proveit-blockchain-pending-backlog \
  --alarm-description "Large backlog of captures waiting for blockchain registration — possible batch worker issue" \
  --namespace ProveIT/Backend \
  --metric-name BlockchainPendingCaptures \
  --dimensions Name=Environment,Value=production \
  --statistic Maximum \
  --period 300 \
  --evaluation-periods 3 \
  --threshold 50 \
  --comparison-operator GreaterThanThreshold \
  --treat-missing-data notBreaching \
  --alarm-actions "$TOPIC_ARN" \
  --ok-actions "$TOPIC_ARN"
echo "  ✓ proveit-blockchain-pending-backlog (> 50 pending for 15 min)"

# ── 4. ECS CPU utilization > 80% ────────────────────────────────
aws cloudwatch put-metric-alarm "${PROFILE[@]}" \
  --alarm-name proveit-ecs-cpu-high \
  --alarm-description "ECS backend CPU utilization sustained above 80% — may need scaling" \
  --namespace AWS/ECS \
  --metric-name CPUUtilization \
  --dimensions Name=ClusterName,Value="$ECS_CLUSTER" Name=ServiceName,Value="$ECS_SERVICE" \
  --statistic Average \
  --period 300 \
  --evaluation-periods 3 \
  --threshold 80 \
  --comparison-operator GreaterThanThreshold \
  --treat-missing-data notBreaching \
  --alarm-actions "$TOPIC_ARN" \
  --ok-actions "$TOPIC_ARN"
echo "  ✓ proveit-ecs-cpu-high (> 80% for 15 min)"

# ── 5. ECS Memory utilization > 85% ─────────────────────────────
aws cloudwatch put-metric-alarm "${PROFILE[@]}" \
  --alarm-name proveit-ecs-memory-high \
  --alarm-description "ECS backend memory utilization sustained above 85% — risk of OOM" \
  --namespace AWS/ECS \
  --metric-name MemoryUtilization \
  --dimensions Name=ClusterName,Value="$ECS_CLUSTER" Name=ServiceName,Value="$ECS_SERVICE" \
  --statistic Average \
  --period 300 \
  --evaluation-periods 3 \
  --threshold 85 \
  --comparison-operator GreaterThanThreshold \
  --treat-missing-data notBreaching \
  --alarm-actions "$TOPIC_ARN" \
  --ok-actions "$TOPIC_ARN"
echo "  ✓ proveit-ecs-memory-high (> 85% for 15 min)"

# ── 6. ALB 5xx errors > 10 in 5 minutes ─────────────────────────
aws cloudwatch put-metric-alarm "${PROFILE[@]}" \
  --alarm-name proveit-alb-5xx-errors \
  --alarm-description "Backend returning server errors — check logs" \
  --namespace AWS/ApplicationELB \
  --metric-name HTTPCode_Target_5XX_Count \
  --dimensions Name=TargetGroup,Value="$ALB_TARGET_GROUP" \
  --statistic Sum \
  --period 300 \
  --evaluation-periods 1 \
  --threshold 10 \
  --comparison-operator GreaterThanThreshold \
  --treat-missing-data notBreaching \
  --alarm-actions "$TOPIC_ARN" \
  --ok-actions "$TOPIC_ARN"
echo "  ✓ proveit-alb-5xx-errors (> 10 in 5 min)"

# ── 7. ALB unhealthy targets ────────────────────────────────────
aws cloudwatch put-metric-alarm "${PROFILE[@]}" \
  --alarm-name proveit-alb-target-unhealthy \
  --alarm-description "One or more ECS tasks failing health checks" \
  --namespace AWS/ApplicationELB \
  --metric-name UnHealthyHostCount \
  --dimensions Name=TargetGroup,Value="$ALB_TARGET_GROUP" \
  --statistic Maximum \
  --period 60 \
  --evaluation-periods 3 \
  --threshold 1 \
  --comparison-operator GreaterThanOrEqualToThreshold \
  --treat-missing-data notBreaching \
  --alarm-actions "$TOPIC_ARN" \
  --ok-actions "$TOPIC_ARN"
echo "  ✓ proveit-alb-target-unhealthy (any unhealthy target for 3 min)"

# ── 8. ECS running task count drops below desired ────────────────
aws cloudwatch put-metric-alarm "${PROFILE[@]}" \
  --alarm-name proveit-ecs-task-count-low \
  --alarm-description "Fewer ECS tasks running than desired — tasks may be crashing" \
  --namespace ECS/ContainerInsights \
  --metric-name RunningTaskCount \
  --dimensions Name=ClusterName,Value="$ECS_CLUSTER" Name=ServiceName,Value="$ECS_SERVICE" \
  --statistic Minimum \
  --period 60 \
  --evaluation-periods 5 \
  --threshold 1 \
  --comparison-operator LessThanThreshold \
  --treat-missing-data breaching \
  --alarm-actions "$TOPIC_ARN" \
  --ok-actions "$TOPIC_ARN"
echo "  ✓ proveit-ecs-task-count-low (< 1 running for 5 min)"

echo ""
echo "╔══════════════════════════════════════════════╗"
echo "║  All 8 alarms created successfully           ║"
echo "║                                              ║"
echo "║  SNS Topic: $SNS_TOPIC_NAME"
echo "║                                              ║"
echo "║  To add email alerts:                        ║"
echo "║  ALERT_EMAIL=you@example.com ./setup-alarms.sh║"
echo "╚══════════════════════════════════════════════╝"
