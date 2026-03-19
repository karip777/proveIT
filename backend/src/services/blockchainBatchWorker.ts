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

async function processBatch(): Promise<void> {
  if (isProcessing) return;
  isProcessing = true;

  try {
    const pending = await prisma.capture.findMany({
      where: {
        blockchainStatus: 'PENDING',
        blockchainRetries: { lt: MAX_RETRIES },
      },
      orderBy: { uploadedAt: 'asc' },
      take: config.blockchain.batchSize,
      select: {
        id: true,
        fileHash: true,
        c2paManifestHash: true,
        capturedAt: true,
        verified: true,
        blockchainRetries: true,
      },
    });

    if (pending.length === 0) return;

    const items: BatchRegistrationItem[] = pending.map((c) => ({
      contentHash: c.fileHash,
      c2paManifestHash: c.c2paManifestHash || undefined,
      capturedAt: c.capturedAt,
      verified: c.verified,
      captureId: c.id,
      devicePlatform: 'ios',
    }));

    const ids = pending.map((c) => c.id);
    await prisma.capture.updateMany({
      where: { id: { in: ids } },
      data: { blockchainStatus: 'SUBMITTED' },
    });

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
      // Increment retry count; only mark FAILED after MAX_RETRIES
      for (const cap of pending) {
        const newRetries = (cap.blockchainRetries ?? 0) + 1;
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

  console.log(
    `Blockchain batch worker started (interval: ${config.blockchain.batchIntervalMs}ms, batch size: ${config.blockchain.batchSize})`,
  );

  recoverStuckSubmissions().then(() => processBatch());

  intervalHandle = setInterval(processBatch, config.blockchain.batchIntervalMs);
}

export function stopBatchWorker(): void {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
}
