/**
 * CloudWatch custom metrics for ProveIT production monitoring.
 * Publishes wallet balance, batch worker stats, and API health metrics.
 * Only active in production (NODE_ENV=production) and when AWS SDK is available.
 */

import { config } from '../config';
import { prisma } from '../lib/prisma';
import { blockchainService } from './blockchain';

const NAMESPACE = 'ProveIT/Backend';
const INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

let intervalHandle: ReturnType<typeof setInterval> | null = null;
let cwClient: any = null;

async function initCloudWatch() {
  try {
    const { CloudWatchClient, PutMetricDataCommand } = await import(
      '@aws-sdk/client-cloudwatch'
    );
    cwClient = { Client: CloudWatchClient, PutCmd: PutMetricDataCommand };
    return true;
  } catch {
    return false;
  }
}

async function putMetrics(
  metrics: Array<{
    name: string;
    value: number;
    unit: string;
  }>,
) {
  if (!cwClient) return;

  const { Client, PutCmd } = cwClient;
  const client = new Client({ region: process.env.AWS_REGION || 'us-east-1' });

  const metricData = metrics.map((m) => ({
    MetricName: m.name,
    Value: m.value,
    Unit: m.unit,
    Timestamp: new Date(),
    Dimensions: [{ Name: 'Environment', Value: config.nodeEnv }],
  }));

  try {
    await client.send(
      new PutCmd({ Namespace: NAMESPACE, MetricData: metricData }),
    );
  } catch (error) {
    console.error(
      'CloudWatch metric publish failed:',
      error instanceof Error ? error.message : error,
    );
  }
}

async function collectAndPublish() {
  const metrics: Array<{ name: string; value: number; unit: string }> = [];

  // Wallet ETH balance
  if (blockchainService.isReadEnabled()) {
    try {
      const status = blockchainService.getStatus();
      if (status.writeEnabled) {
        const addr = blockchainService.getWalletAddress();
        if (addr) {
          const { ethers } = await import('ethers');
          const provider = new ethers.JsonRpcProvider(
            config.blockchain.rpcUrl,
          );
          const balance = await provider.getBalance(addr);
          const ethBalance = parseFloat(ethers.formatEther(balance));
          metrics.push({
            name: 'WalletBalanceETH',
            value: ethBalance,
            unit: 'None',
          });
        }
      }
    } catch {
      // Non-fatal
    }
  }

  // Blockchain queue depths
  try {
    const [pending, failed, confirmed] = await Promise.all([
      prisma.capture.count({ where: { blockchainStatus: 'PENDING' } }),
      prisma.capture.count({ where: { blockchainStatus: 'FAILED' } }),
      prisma.capture.count({ where: { blockchainStatus: 'CONFIRMED' } }),
    ]);
    metrics.push(
      { name: 'BlockchainPendingCaptures', value: pending, unit: 'Count' },
      { name: 'BlockchainFailedCaptures', value: failed, unit: 'Count' },
      { name: 'BlockchainConfirmedCaptures', value: confirmed, unit: 'Count' },
    );
  } catch {
    // Non-fatal
  }

  // Total captures and active users
  try {
    const [totalCaptures, totalUsers] = await Promise.all([
      prisma.capture.count(),
      prisma.profile.count({ where: { deletedAt: null } }),
    ]);
    metrics.push(
      { name: 'TotalCaptures', value: totalCaptures, unit: 'Count' },
      { name: 'TotalUsers', value: totalUsers, unit: 'Count' },
    );
  } catch {
    // Non-fatal
  }

  if (metrics.length > 0) {
    await putMetrics(metrics);
  }
}

export async function startMonitoring(): Promise<void> {
  if (intervalHandle) return;
  if (config.nodeEnv !== 'production') return;

  const available = await initCloudWatch();
  if (!available) {
    console.log('CloudWatch SDK not available — monitoring disabled');
    return;
  }

  console.log(`Monitoring started (interval: ${INTERVAL_MS / 1000}s)`);
  collectAndPublish();
  intervalHandle = setInterval(collectAndPublish, INTERVAL_MS);
}

export function stopMonitoring(): void {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
}
