# ProveIT AWS Backend Source Of Truth

Generated from live AWS reads on 2026-06-20 using profile `proveit`.

This document is the shutdown inventory for the AWS-hosted ProveIT backend. It is intentionally not based on CloudFormation IaC Generator output because the generated template captured mostly AWS-managed/default account resources and missed the actual ProveIT runtime path.

No secret values are recorded here.

## Account And Region

- AWS account: `372048261669`
- Primary region: `us-east-1`
- Route 53 hosted zones in this account: none
- CloudFormation stacks in `us-east-1`: none

## Current State

- The backend is still running.
- ECS cluster `proveit-cluster` has `runningTasksCount=1` and `activeServicesCount=1`.
- ECS service `proveit-backend-service` has `desiredCount=1`, `runningCount=1`, and target health is `healthy`.
- Blockchain is enabled in production secrets:
  - `BLOCKCHAIN_ENABLED=true`
  - `BLOCKCHAIN_NETWORK=base-mainnet`
  - `BLOCKCHAIN_BATCH_ENABLED=true`
  - `BLOCKCHAIN_BATCH_SIZE=10`
  - `BLOCKCHAIN_BATCH_INTERVAL_MS=60000`

## Runtime Traffic Path

External DNS, outside this AWS account, points the ProveIT domains at CloudFront.

```text
proveit-app.com / www.proveit-app.com / dev.proveit-app.com
  -> CloudFront distribution ECJM906P19KJS
  -> WAF web ACL proveit-waf
  -> ALB proveit-alb
  -> target group proveit-tg
  -> ECS/Fargate service proveit-backend-service
  -> container proveit-backend on port 3000
  -> external dependencies from secrets: Supabase, Base mainnet RPC, PostHog, SMTP, TSA/C2PA providers
```

## Resources To Delete

### CloudFront

- Distribution ID: `ECJM906P19KJS`
- ARN: `arn:aws:cloudfront::372048261669:distribution/ECJM906P19KJS`
- Status: `Deployed`
- Enabled: `true`
- Domain: `djsui44kmett4.cloudfront.net`
- Aliases:
  - `proveit-app.com`
  - `www.proveit-app.com`
  - `dev.proveit-app.com`
- Origin: `proveit-alb-292692430.us-east-1.elb.amazonaws.com`
- Cache policy: `Managed-CachingDisabled` (`4135ea2d-6df8-44a3-9df3-4b5a84be39ad`, AWS-managed; do not delete)
- Origin request policy: `Managed-AllViewer` (`216adef6-5c7f-47e4-b989-5492eafa07d3`, AWS-managed; do not delete)
- Viewer certificate: `arn:aws:acm:us-east-1:372048261669:certificate/2e29815d-639a-4574-ab17-ee679826e33b`
- Web ACL: `arn:aws:wafv2:us-east-1:372048261669:global/webacl/proveit-waf/38eb7be2-3a65-4a8f-a73b-29a5c454e0e0`

### CloudFront Access Logs

- S3 bucket: `proveit-cloudfront-logs-prod`
- Region: `us-east-1`
- Tags: none
- Versioning: not enabled
- Lifecycle configuration: none
- Object count at scan time: `3592`
- Total object bytes at scan time: `43857971`
- CloudWatch Logs delivery source: `CreatedByCloudFront-ECJM906P19KJS-ACCESS_LOGS`
- Delivery source ARN: `arn:aws:logs:us-east-1:372048261669:delivery-source:CreatedByCloudFront-ECJM906P19KJS-ACCESS_LOGS`
- Delivery destination: `CF-ECJM906P19KJS-proveit-cloudfront-logs-prod-1778248631554`
- Delivery destination ARN: `arn:aws:logs:us-east-1:372048261669:delivery-destination:CF-ECJM906P19KJS-proveit-cloudfront-logs-prod-1778248631554`
- Delivery ID: `Q9avLbKm9BXdKQcG`

### WAF

- Name: `proveit-waf`
- Scope: `CLOUDFRONT`
- ID: `38eb7be2-3a65-4a8f-a73b-29a5c454e0e0`
- ARN: `arn:aws:wafv2:us-east-1:372048261669:global/webacl/proveit-waf/38eb7be2-3a65-4a8f-a73b-29a5c454e0e0`
- Associated with CloudFront distribution `ECJM906P19KJS`.
- Rules:
  - `AWS-AWSManagedRulesCommonRuleSet`
  - `AWS-AWSManagedRulesKnownBadInputsRuleSet`
  - `AWS-AWSManagedRulesSQLiRuleSet`
  - `RateLimit`
- Logging configurations: none

### ACM

- Certificate ARN: `arn:aws:acm:us-east-1:372048261669:certificate/2e29815d-639a-4574-ab17-ee679826e33b`
- Domain: `proveit-app.com`
- SANs:
  - `proveit-app.com`
  - `*.proveit-app.com`
- Status: `ISSUED`
- Expires: 2027-03-18
- In use by:
  - `arn:aws:cloudfront::372048261669:distribution/ECJM906P19KJS`
  - `arn:aws:elasticloadbalancing:us-east-1:372048261669:loadbalancer/app/proveit-alb/4a03e072a470644a`
- DNS validation CNAME:
  - Name: `_082229d906e1bcc07ac77b1c85860335.proveit-app.com.`
  - Value: `_043097265e67d81016f0260510018ea9.jkddzztszm.acm-validations.aws.`

### Load Balancer

- ALB name: `proveit-alb`
- ARN: `arn:aws:elasticloadbalancing:us-east-1:372048261669:loadbalancer/app/proveit-alb/4a03e072a470644a`
- DNS name: `proveit-alb-292692430.us-east-1.elb.amazonaws.com`
- Scheme: `internet-facing`
- VPC: `vpc-05307667b814846ae`
- Security group: `sg-0218b73173e468cc6` (`proveit-alb-sg`)
- Subnets:
  - `subnet-0590ee27ac1f3f727` (`proveit-public-1a`)
  - `subnet-01c35f72d4364d737` (`proveit-public-1b`)
- Listeners:
  - HTTP `:80`, default forward to `proveit-tg`
  - HTTPS `:443`, default forward to `proveit-tg`, certificate `2e29815d-639a-4574-ab17-ee679826e33b`
- Service-managed public IPs:
  - `3.85.116.112`
  - `54.235.161.119`

### Target Group

- Name: `proveit-tg`
- ARN: `arn:aws:elasticloadbalancing:us-east-1:372048261669:targetgroup/proveit-tg/9278ddc111f37909`
- Protocol: `HTTP`
- Port: `3000`
- Target type: `ip`
- Health check path: `/health`
- Registered target at scan time:
  - `10.0.2.5:3000`, state `healthy`

### ECS

- Cluster name: `proveit-cluster`
- Cluster ARN: `arn:aws:ecs:us-east-1:372048261669:cluster/proveit-cluster`
- Capacity provider: `FARGATE`
- Container Insights: `enabled`
- Service name: `proveit-backend-service`
- Service ARN: `arn:aws:ecs:us-east-1:372048261669:service/proveit-cluster/proveit-backend-service`
- Launch type: `FARGATE`
- Platform version: `1.4.0`
- Desired count at scan time: `1`
- Running count at scan time: `1`
- Task definition in use: `arn:aws:ecs:us-east-1:372048261669:task-definition/proveit-backend:59`
- Active task at scan time: `arn:aws:ecs:us-east-1:372048261669:task/proveit-cluster/633381ba1abc42e2b4fe373dc457ba06`
- Active task ENI: `eni-0f85ff3e8c3843220`
- Active task public IP: `3.85.32.56`
- Active task private IP: `10.0.2.5`

### ECS Task Definition

- Family: `proveit-backend`
- Active revisions: `1` through `59`
- Current revision: `59`
- Current image: `372048261669.dkr.ecr.us-east-1.amazonaws.com/proveit-backend:5ca6da4c41cc0affaad0e57fbfa769481e85f002`
- CPU: `512`
- Memory: `1024`
- Runtime: Linux ARM64
- Network mode: `awsvpc`
- Container: `proveit-backend`
- Container port: `3000`
- Log group: `/ecs/proveit-backend`
- Task role: `arn:aws:iam::372048261669:role/proveit-ecs-task-role`
- Execution role: `arn:aws:iam::372048261669:role/proveit-ecs-execution-role`
- Secret source: `arn:aws:secretsmanager:us-east-1:372048261669:secret:proveit/backend/prod-PWSKjh`

### ECR

- Repository name: `proveit-backend`
- ARN: `arn:aws:ecr:us-east-1:372048261669:repository/proveit-backend`
- URI: `372048261669.dkr.ecr.us-east-1.amazonaws.com/proveit-backend`
- Image tag mutability: `MUTABLE`
- Scan on push: `true`
- Image count at scan time: `3`
- Tagged image:
  - `latest`
  - `5ca6da4c41cc0affaad0e57fbfa769481e85f002`

### Secrets Manager

- Secret name: `proveit/backend/prod`
- ARN: `arn:aws:secretsmanager:us-east-1:372048261669:secret:proveit/backend/prod-PWSKjh`
- Description: `ProveIT backend production environment variables`
- Created: 2026-02-17
- Last changed: 2026-05-09
- Last accessed: 2026-06-19
- Current version stage: `AWSCURRENT`
- Previous version stage: `AWSPREVIOUS`
- Contains these keys:
  - `APPLE_BUNDLE_ID`
  - `APPLE_TEAM_ID`
  - `APP_ATTEST_ENABLED`
  - `APP_BASE_URL`
  - `APP_VERSION`
  - `BLOCKCHAIN_BATCH_ENABLED`
  - `BLOCKCHAIN_BATCH_INTERVAL_MS`
  - `BLOCKCHAIN_BATCH_SIZE`
  - `BLOCKCHAIN_CONTRACT_ADDRESS`
  - `BLOCKCHAIN_ENABLED`
  - `BLOCKCHAIN_NETWORK`
  - `BLOCKCHAIN_PRIVATE_KEY`
  - `BLOCKCHAIN_RPC_URL`
  - `C2PA_CERTIFICATE_BASE64`
  - `C2PA_CLAIM_GENERATOR`
  - `C2PA_ENABLED`
  - `C2PA_PRIVATE_KEY_BASE64`
  - `CAPTURE_TIMESTAMP_FUTURE_TOLERANCE_SECONDS`
  - `CORS_ORIGINS`
  - `DATABASE_URL`
  - `DIRECT_URL`
  - `MAX_UPLOAD_SIZE_MB`
  - `NODE_ENV`
  - `PORT`
  - `PUBLIC_APP_ENV`
  - `PUBLIC_POSTHOG_HOST`
  - `PUBLIC_POSTHOG_KEY`
  - `RATE_LIMIT_MAX_REQUESTS`
  - `RATE_LIMIT_WINDOW_MS`
  - `SMTP_FROM`
  - `SMTP_HOST`
  - `SMTP_PASS`
  - `SMTP_PORT`
  - `SMTP_USER`
  - `SUPABASE_ANON_KEY`
  - `SUPABASE_SERVICE_ROLE_KEY`
  - `SUPABASE_STORAGE_BUCKET`
  - `SUPABASE_URL`
  - `TSA_TIMEOUT`
  - `TSA_URL`
  - `VIDEO_UPLOAD_ENABLED`

### CloudWatch Logs

- Log group: `/ecs/proveit-backend`
- ARN: `arn:aws:logs:us-east-1:372048261669:log-group:/ecs/proveit-backend`
- Retention: 30 days
- Stored bytes at scan time: `58710707`
- Log class: `STANDARD`

### CloudWatch Alarms

Delete all of these:

- `proveit-alb-5xx-errors`
- `proveit-alb-target-unhealthy`
- `proveit-alb-unhealthy-targets`
- `proveit-blockchain-failures`
- `proveit-blockchain-pending-backlog`
- `proveit-ecs-cpu-high`
- `proveit-ecs-high-cpu`
- `proveit-ecs-high-memory`
- `proveit-ecs-memory-high`
- `proveit-ecs-task-count-low`
- `proveit-wallet-balance-low`

### SNS

- Topic ARN: `arn:aws:sns:us-east-1:372048261669:proveit-alerts`
- Subscriptions at scan time: none

### IAM

#### ECS task role

- Role: `proveit-ecs-task-role`
- ARN: `arn:aws:iam::372048261669:role/proveit-ecs-task-role`
- Trust: `ecs-tasks.amazonaws.com`
- Inline policies:
  - `CloudWatchMetrics`
- Attached policies: none

#### ECS execution role

- Role: `proveit-ecs-execution-role`
- ARN: `arn:aws:iam::372048261669:role/proveit-ecs-execution-role`
- Trust: `ecs-tasks.amazonaws.com`
- Attached policies:
  - `arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy`
- Inline policies:
  - `proveit-secrets-access`

#### GitHub Actions deploy role

- Role: `proveit-github-actions-deploy`
- ARN: `arn:aws:iam::372048261669:role/proveit-github-actions-deploy`
- Trust: `arn:aws:iam::372048261669:oidc-provider/token.actions.githubusercontent.com`
- Subject restriction: `repo:karip777/proveIT:ref:refs/heads/main`
- Inline policies:
  - `proveit-github-actions-deploy-inline`
- Attached policies: none

#### GitHub OIDC provider

- ARN: `arn:aws:iam::372048261669:oidc-provider/token.actions.githubusercontent.com`
- Only role found using this provider at scan time: `proveit-github-actions-deploy`

### VPC And Networking

- VPC: `vpc-05307667b814846ae`
- Name: `proveit-vpc`
- CIDR: `10.0.0.0/16`
- Subnets:
  - `subnet-0590ee27ac1f3f727`, `proveit-public-1a`, `10.0.1.0/24`, `us-east-1a`
  - `subnet-01c35f72d4364d737`, `proveit-public-1b`, `10.0.2.0/24`, `us-east-1b`
- Route table: `rtb-0a0fb6bd7cc8f5a92`
- Route table name: `proveit-public-rt`
- Internet gateway: `igw-02a2d195532fe9d17`
- Internet gateway name: `proveit-igw`
- ECS security group: `sg-0ebe5f3d98affc11a`, `proveit-ecs-sg`
- ALB security group: `sg-0218b73173e468cc6`, `proveit-alb-sg`
- NAT gateways in VPC: none
- VPC endpoints in VPC: none
- ENIs at scan time:
  - `eni-0b4832adfe4059461`, ALB-managed
  - `eni-0ea63e7cf1eb4fb30`, ALB-managed
  - `eni-0f85ff3e8c3843220`, ECS task-managed

Do not manually delete the ALB/ECS managed ENIs or service-managed ALB public IPs. They are released when their owning ALB/task resources are deleted.

## Exact Deletion Order

Use this order in the AWS console or with equivalent AWS CLI commands.

1. Change external DNS outside AWS so `proveit-app.com`, `www.proveit-app.com`, and `dev.proveit-app.com` no longer point at CloudFront.
2. Scale ECS service `proveit-backend-service` in cluster `proveit-cluster` to desired count `0`; wait until running count is `0`. This is the fastest AWS-side step to stop backend traffic, Fargate compute, and backend-originated blockchain writes.
3. Delete ECS service `proveit-backend-service`.
4. Disable CloudFront distribution `ECJM906P19KJS`, wait for status `Deployed`, then delete it.
5. Delete CloudFront log delivery:
   - delivery `Q9avLbKm9BXdKQcG`
   - delivery source `CreatedByCloudFront-ECJM906P19KJS-ACCESS_LOGS`
   - delivery destination `CF-ECJM906P19KJS-proveit-cloudfront-logs-prod-1778248631554`
6. Empty and delete S3 bucket `proveit-cloudfront-logs-prod`.
7. Delete WAF web ACL `proveit-waf` after CloudFront no longer references it.
8. Delete ALB `proveit-alb`; this deletes its listeners and releases ALB-managed ENIs/public IPs.
9. Delete target group `proveit-tg`.
10. Deregister all active ECS task definition revisions `proveit-backend:1` through `proveit-backend:59`.
11. Delete ECS cluster `proveit-cluster`.
12. Delete ECR repository `proveit-backend`, including all images.
13. Delete CloudWatch log group `/ecs/proveit-backend`.
14. Delete all CloudWatch alarms listed above.
15. Delete SNS topic `arn:aws:sns:us-east-1:372048261669:proveit-alerts`.
16. Delete Secrets Manager secret `proveit/backend/prod`.
17. Delete IAM role policies and roles:
   - remove inline policy `CloudWatchMetrics`, then delete `proveit-ecs-task-role`
   - detach `AmazonECSTaskExecutionRolePolicy`, remove inline policy `proveit-secrets-access`, then delete `proveit-ecs-execution-role`
   - remove inline policy `proveit-github-actions-deploy-inline`, then delete `proveit-github-actions-deploy`
18. Delete GitHub OIDC provider `arn:aws:iam::372048261669:oidc-provider/token.actions.githubusercontent.com`.
19. Delete ACM certificate `2e29815d-639a-4574-ab17-ee679826e33b` after CloudFront and ALB no longer use it.
20. Delete networking resources:
   - security group `sg-0ebe5f3d98affc11a`
   - security group `sg-0218b73173e468cc6`
   - route table associations for `rtb-0a0fb6bd7cc8f5a92`
   - route table `rtb-0a0fb6bd7cc8f5a92`
   - detach and delete internet gateway `igw-02a2d195532fe9d17`
   - subnets `subnet-0590ee27ac1f3f727` and `subnet-01c35f72d4364d737`
   - VPC `vpc-05307667b814846ae`

## AWS-Managed Or Default Resources Not To Treat As ProveIT Infrastructure

The prior IaC Generator template included these classes of resources. Do not use that template as a teardown checklist.

- `AWS::AppConfig::DeploymentStrategy` recommended/default strategies
- `AWS::AppConfig::Extension` AWS-managed/default extensions
- `AWS::AppRunner::AutoScalingConfiguration DefaultConfiguration`
- `AWS::AppRunner::ObservabilityConfiguration DefaultConfiguration`
- `AWS::CloudFront::CachePolicy` managed policies such as Amplify or caching-disabled policies
- `AWS::Billing::BillingView Primary View`
- `AWS::Cassandra::Keyspace system_multiregion_info`
- `AWS::Athena::WorkGroup primary`, unless you intentionally want to clean up Athena
- Cost Explorer anomaly monitor/subscription, unless you intentionally want to stop billing anomaly alerts

## External Non-AWS Shutdown Items

These are not AWS resources, but the backend depends on them through the production secret and they can continue billing after AWS is deleted:

- Supabase project, database, auth, and storage bucket `captures`
- Base mainnet RPC provider behind `BLOCKCHAIN_RPC_URL`
- Base mainnet submitter wallet behind `BLOCKCHAIN_PRIVATE_KEY`
- PostHog project/API key
- SMTP/email provider
- C2PA certificate/key provider or storage
- Domain registrar/DNS provider for `proveit-app.com`
- Apple Developer / App Store and Google Play Console accounts, if still paid/active
