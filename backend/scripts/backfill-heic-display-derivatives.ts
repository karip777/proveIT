import path from 'path';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { config } from '../src/config';
import { fileExists } from '../src/lib/storage';
import { getBrowserDisplayDerivativePath } from '../src/lib/media';
import { getOrCreateHeifBrowserDisplayDerivativePath } from '../src/services/browserDisplayDerivative';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

interface Options {
  concurrency: number;
  execute: boolean;
  includeUnverified: boolean;
  json: boolean;
  limit: number | null;
}

interface Candidate {
  id: string;
  filePath: string;
  mimeType: string;
  fileSize: number;
}

interface JobResult {
  captureId: string;
  sourcePath: string;
  derivativePath: string;
  status: 'created' | 'dry-run' | 'exists' | 'error';
  error?: string;
}

const prisma = new PrismaClient();

function readOptions(): Options {
  const args = process.argv.slice(2);

  const getValue = (name: string): string | undefined => {
    const prefix = `--${name}=`;
    const inline = args.find((arg) => arg.startsWith(prefix));
    if (inline) return inline.slice(prefix.length);
    const idx = args.indexOf(`--${name}`);
    if (idx >= 0) return args[idx + 1];
    return undefined;
  };

  const concurrency = Number(getValue('concurrency') ?? '2');
  const limitValue = getValue('limit');
  const limit = limitValue === undefined ? null : Number(limitValue);

  return {
    concurrency: Number.isFinite(concurrency) ? Math.max(1, Math.floor(concurrency)) : 2,
    execute: args.includes('--execute'),
    includeUnverified: args.includes('--include-unverified'),
    json: args.includes('--json'),
    limit: limit !== null && Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : null,
  };
}

function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(unitIndex === 0 ? 0 : 2)} ${units[unitIndex]}`;
}

async function findCandidates(options: Options): Promise<Candidate[]> {
  return prisma.capture.findMany({
    where: {
      mimeType: { in: ['image/heic', 'image/heif'] },
      ...(options.includeUnverified ? {} : { verified: true }),
    },
    orderBy: { uploadedAt: 'asc' },
    ...(options.limit ? { take: options.limit } : {}),
    select: {
      id: true,
      filePath: true,
      mimeType: true,
      fileSize: true,
    },
  });
}

async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let nextIndex = 0;

  async function runWorker() {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      results[currentIndex] = await worker(items[currentIndex]);
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    () => runWorker(),
  );
  await Promise.all(workers);
  return results;
}

async function processCandidate(candidate: Candidate, options: Options): Promise<JobResult> {
  const derivativePath = getBrowserDisplayDerivativePath(candidate.filePath);

  try {
    if (await fileExists(derivativePath)) {
      return {
        captureId: candidate.id,
        sourcePath: candidate.filePath,
        derivativePath,
        status: 'exists',
      };
    }

    if (!options.execute) {
      return {
        captureId: candidate.id,
        sourcePath: candidate.filePath,
        derivativePath,
        status: 'dry-run',
      };
    }

    await getOrCreateHeifBrowserDisplayDerivativePath(candidate.filePath, candidate.mimeType);
    return {
      captureId: candidate.id,
      sourcePath: candidate.filePath,
      derivativePath,
      status: 'created',
    };
  } catch (error) {
    return {
      captureId: candidate.id,
      sourcePath: candidate.filePath,
      derivativePath,
      status: 'error',
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function printResults(options: Options, candidates: Candidate[], results: JobResult[], startedAt: number) {
  const summary = {
    bucket: config.supabase.storageBucket,
    mode: options.execute ? 'execute' : 'dry-run',
    candidates: candidates.length,
    sourceBytes: candidates.reduce((sum, candidate) => sum + candidate.fileSize, 0),
    exists: results.filter((result) => result.status === 'exists').length,
    wouldCreate: results.filter((result) => result.status === 'dry-run').length,
    created: results.filter((result) => result.status === 'created').length,
    errors: results.filter((result) => result.status === 'error').length,
    durationMs: Date.now() - startedAt,
  };

  if (options.json) {
    console.log(JSON.stringify({ summary, results }, null, 2));
    return;
  }

  console.log(`HEIC browser-display derivative backfill (${summary.mode})`);
  console.log(`Bucket: ${summary.bucket}`);
  console.log(`Candidates: ${summary.candidates}`);
  console.log(`Source bytes considered: ${formatBytes(summary.sourceBytes)}`);
  console.log(`Already present: ${summary.exists}`);
  console.log(`Would create: ${summary.wouldCreate}`);
  console.log(`Created: ${summary.created}`);
  console.log(`Errors: ${summary.errors}`);
  console.log(`Duration: ${(summary.durationMs / 1000).toFixed(1)}s`);

  const errors = results.filter((result) => result.status === 'error');
  if (errors.length > 0) {
    console.log('\nErrors:');
    for (const error of errors) {
      console.log(`- ${error.captureId} ${error.sourcePath}: ${error.error}`);
    }
  }
}

async function main() {
  const startedAt = Date.now();
  const options = readOptions();
  const candidates = await findCandidates(options);
  const results = await runWithConcurrency(
    candidates,
    options.concurrency,
    (candidate) => processCandidate(candidate, options),
  );
  printResults(options, candidates, results, startedAt);

  if (results.some((result) => result.status === 'error')) {
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
