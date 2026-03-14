import { prisma } from '../lib/prisma';
import { config } from '../config';
import { blockchainService, BatchRegistrationItem } from './blockchain';

let intervalHandle: ReturnType<typeof setInterval> | null = null;
let isProcessing = false;

async function processBatch(): Promise<void> {
  if (isProcessing) return;
  isProcessing = true;

  try {
    const pending = await prisma.capture.findMany({
      where: { blockchainStatus: 'PENDING' },
      orderBy: { uploadedAt: 'asc' },
      take: config.blockchain.batchSize,
      select: {
        id: true,
        fileHash: true,
        c2paManifestHash: true,
        capturedAt: true,
        verified: true,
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

    // Mark as SUBMITTED before sending the transaction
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
          blockchainTimestamp: result.blockNumber
            ? new Date()
            : null,
          blockchainNetwork: config.blockchain.network,
          blockchainStatus: 'CONFIRMED',
        },
      });
      console.log(
        `Blockchain batch: ${ids.length} capture(s) confirmed in tx ${result.transactionHash}`,
      );
    } else {
      await prisma.capture.updateMany({
        where: { id: { in: ids } },
        data: { blockchainStatus: 'FAILED' },
      });
      console.warn(`Blockchain batch failed: ${result.error}`);
    }
  } catch (error) {
    console.error('Blockchain batch worker error:', error);
  } finally {
    isProcessing = false;
  }
}

export function startBatchWorker(): void {
  if (intervalHandle) return;

  console.log(
    `Blockchain batch worker started (interval: ${config.blockchain.batchIntervalMs}ms, batch size: ${config.blockchain.batchSize})`,
  );

  // Run once immediately to pick up any captures left PENDING from a prior crash
  processBatch();

  intervalHandle = setInterval(processBatch, config.blockchain.batchIntervalMs);
}

export function stopBatchWorker(): void {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
}
