import { prisma } from '../lib/prisma';
import { config } from '../config';
import { blockchainService, BatchRegistrationItem } from './blockchain';

const MAX_RETRIES = 3;
const SUBMITTED_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes

let intervalHandle: ReturnType<typeof setInterval> | null = null;
let isProcessing = false;

async function recoverStuckSubmissions(): Promise<void> {
  const cutoff = new Date(Date.now() - SUBMITTED_TIMEOUT_MS);
  const result = await prisma.capture.updateMany({
    where: {
      blockchainStatus: 'SUBMITTED',
      updatedAt: { lt: cutoff },
    },
    data: { blockchainStatus: 'PENDING' },
  });
  if (result.count > 0) {
    console.log(`Recovered ${result.count} stuck SUBMITTED capture(s) back to PENDING`);
  }
}

/**
 * Atomically claim a batch of PENDING captures by flipping them to SUBMITTED
 * in a single query. Returns only the rows this instance actually claimed,
 * preventing two ECS tasks from grabbing the same captures.
 */
async function claimPendingBatch() {
  const claimed: Array<{
    id: string;
    file_hash: string;
    c2pa_manifest_hash: string | null;
    captured_at: Date;
    verified: boolean;
    blockchain_retries: number;
  }> = await prisma.$queryRaw`
    UPDATE captures
    SET blockchain_status = 'SUBMITTED', updated_at = NOW()
    WHERE id IN (
      SELECT id FROM captures
      WHERE blockchain_status = 'PENDING'
        AND blockchain_retries < ${MAX_RETRIES}
      ORDER BY uploaded_at ASC
      LIMIT ${config.blockchain.batchSize}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id, file_hash, c2pa_manifest_hash, captured_at, verified, blockchain_retries
  `;
  return claimed;
}

async function processBatch(): Promise<void> {
  if (isProcessing) return;
  isProcessing = true;

  try {
    await recoverStuckSubmissions();
    const claimed = await claimPendingBatch();
    if (claimed.length === 0) return;

    const items: BatchRegistrationItem[] = claimed.map((c) => ({
      contentHash: c.file_hash,
      c2paManifestHash: c.c2pa_manifest_hash || undefined,
      capturedAt: c.captured_at,
      verified: c.verified,
      captureId: c.id,
      devicePlatform: 'ios',
    }));

    const ids = claimed.map((c) => c.id);
    const result = await blockchainService.registerCaptureBatch(items);

    if (result.success) {
      await prisma.capture.updateMany({
        where: { id: { in: ids } },
        data: {
          blockchainTxHash: result.transactionHash,
          blockchainBlockNum: result.blockNumber,
          blockchainTimestamp: result.blockNumber ? new Date() : null,
          blockchainNetwork: config.blockchain.network,
          blockchainStatus: 'CONFIRMED',
        },
      });
      console.log(
        `Blockchain batch: ${ids.length} capture(s) confirmed in tx ${result.transactionHash}`,
      );
    } else {
      for (const cap of claimed) {
        const newRetries = (cap.blockchain_retries ?? 0) + 1;
        await prisma.capture.update({
          where: { id: cap.id },
          data: {
            blockchainRetries: newRetries,
            blockchainStatus: newRetries >= MAX_RETRIES ? 'FAILED' : 'PENDING',
          },
        });
      }
      console.warn(`Blockchain batch failed (will retry): ${result.error}`);
    }
  } catch (error) {
    console.error('Blockchain batch worker error:', error instanceof Error ? error.message : error);
  } finally {
    isProcessing = false;
  }
}

export function startBatchWorker(): void {
  if (intervalHandle) return;

  // Random jitter (0-15s) so multiple ECS tasks don't all fire at the same instant
  const jitterMs = Math.floor(Math.random() * 15_000);

  console.log(
    `Blockchain batch worker started (interval: ${config.blockchain.batchIntervalMs}ms, jitter: ${jitterMs}ms, batch size: ${config.blockchain.batchSize})`,
  );

  setTimeout(() => {
    processBatch();
    intervalHandle = setInterval(processBatch, config.blockchain.batchIntervalMs);
  }, jitterMs);
}

export function stopBatchWorker(): void {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
}
