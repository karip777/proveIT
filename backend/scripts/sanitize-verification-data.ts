import path from 'path';
import { Prisma, PrismaClient } from '@prisma/client';
import dotenv from 'dotenv';
import { threeWordCode, threeWordsAtOffset, uniqueThreeWordCode } from '../src/lib/hashWordMapper';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

interface Options {
  apply: boolean;
  json: boolean;
  maxRows: number;
  disableIncompleteC2pa: boolean;
  removeHmacLogs: boolean;
}

interface PlannedChange {
  id: string;
  captureId?: string;
  detail: string;
}

interface CaptureForSanitization {
  id: string;
  fileHash: string;
  wordCode: string | null;
  verified: boolean;
  verificationStatus: string;
  depthCapability: string | null;
  depthVariance: number | null;
  flatSurfaceRatio: number | null;
  moireScore: number | null;
  moireDetected: boolean | null;
  screenDetected: boolean | null;
  c2paEnabled: boolean;
  c2paManifestHash: string | null;
  c2paClaimGenerator: string | null;
  c2paTimestamp: Date | null;
  c2paCertIssuer: string | null;
  uploadedAt: Date;
  verificationLog: Array<{
    id: string;
    checkName: string;
    passed: boolean;
  }>;
}

const prisma = new PrismaClient();
const REMOVABLE_FAILED_OPTIONAL_CHECKS = new Set([
  'device_signature',
  'hmac_signature',
  'c2pa_signing',
]);

function readOptions(): Options {
  const args = process.argv.slice(2);
  const getValue = (name: string, fallback: string) => {
    const prefix = `--${name}=`;
    const inline = args.find((arg) => arg.startsWith(prefix));
    if (inline) return inline.slice(prefix.length);
    const idx = args.indexOf(`--${name}`);
    if (idx >= 0 && args[idx + 1]) return args[idx + 1];
    return fallback;
  };
  const maxRows = Number(getValue('max-rows', '50000'));

  return {
    apply: args.includes('--apply'),
    json: args.includes('--json'),
    maxRows: Number.isFinite(maxRows) ? Math.max(1, Math.floor(maxRows)) : 50000,
    disableIncompleteC2pa: args.includes('--disable-incomplete-c2pa'),
    removeHmacLogs: args.includes('--remove-hmac-logs'),
  };
}

function normalizeWordCode(value: string): string {
  return value.replace(/[\u00B7·.,\-\s]+/g, '\u00B7').toLowerCase();
}

function candidateWordCodes(hash: string): string[] {
  return [0, 6, 12, 18, 24].map((offset) => (
    threeWordsAtOffset(hash, offset).join('\u00B7').toLowerCase()
  ));
}

function isValidCanonicalWordCode(hash: string, wordCode: string): boolean {
  const normalised = normalizeWordCode(wordCode);
  const parts = normalised.split('\u00B7');
  if (parts.length !== 3 && parts.length !== 4) return false;
  if (!parts.slice(0, 3).every((part) => part.length >= 2)) return false;
  if (parts.length === 4 && !/^[1-9]\d*$/.test(parts[3])) return false;

  const primary = threeWordCode(hash).toLowerCase();
  const suffixCode = parts.length === 4 && normalised.startsWith(`${primary}\u00B7`);
  return candidateWordCodes(hash).includes(normalised) || suffixCode;
}

function describeDepthCheck(capture: CaptureForSanitization) {
  const passed = capture.depthCapability !== 'none' && capture.screenDetected !== true;
  return {
    checkName: 'depth_analysis',
    passed,
    details: {
      detail: capture.screenDetected
        ? `Screen detected (${capture.depthCapability}, variance=${capture.depthVariance?.toFixed(4)}, flat=${capture.flatSurfaceRatio?.toFixed(2)})`
        : capture.depthCapability === 'none'
          ? 'No depth sensor available'
          : `Scene appears natural (${capture.depthCapability}, variance=${capture.depthVariance?.toFixed(4)})`,
      source: 'one_time_sanitization',
    },
  };
}

function describeMoireCheck(capture: CaptureForSanitization) {
  const score = capture.moireScore ?? 0;
  return {
    checkName: 'moire_analysis',
    passed: capture.moireDetected !== true,
    details: {
      detail: capture.moireDetected
        ? `Moiré pattern detected (score=${score.toFixed(3)})`
        : `No moiré pattern (score=${score.toFixed(3)})`,
      source: 'one_time_sanitization',
    },
  };
}

function incompleteC2paFields(capture: CaptureForSanitization): string[] {
  return [
    ['c2paManifestHash', capture.c2paManifestHash],
    ['c2paClaimGenerator', capture.c2paClaimGenerator],
    ['c2paTimestamp', capture.c2paTimestamp],
    ['c2paCertIssuer', capture.c2paCertIssuer],
  ]
    .filter(([, value]) => value === null || value === '')
    .map(([field]) => String(field));
}

async function planWordCodeUpdates(captures: CaptureForSanitization[]) {
  const used = new Set<string>();
  const updates: Array<{ id: string; from: string | null; to: string }> = [];

  for (const capture of captures) {
    const current = capture.wordCode ? normalizeWordCode(capture.wordCode) : null;
    const canKeepCurrent = !!current
      && isValidCanonicalWordCode(capture.fileHash, current)
      && !used.has(current);

    if (canKeepCurrent) {
      used.add(current);
      if (capture.wordCode !== current) {
        updates.push({ id: capture.id, from: capture.wordCode, to: current });
      }
      continue;
    }

    const next = normalizeWordCode(await uniqueThreeWordCode(capture.fileHash, async (code) => (
      used.has(normalizeWordCode(code))
    )));
    used.add(next);

    if (capture.wordCode !== next) {
      updates.push({ id: capture.id, from: capture.wordCode, to: next });
    }
  }

  return updates;
}

async function main() {
  const options = readOptions();
  const captures = await prisma.capture.findMany({
    orderBy: { uploadedAt: 'asc' },
    take: options.maxRows,
    select: {
      id: true,
      fileHash: true,
      wordCode: true,
      verified: true,
      verificationStatus: true,
      depthCapability: true,
      depthVariance: true,
      flatSurfaceRatio: true,
      moireScore: true,
      moireDetected: true,
      screenDetected: true,
      c2paEnabled: true,
      c2paManifestHash: true,
      c2paClaimGenerator: true,
      c2paTimestamp: true,
      c2paCertIssuer: true,
      uploadedAt: true,
      verificationLog: {
        select: {
          id: true,
          checkName: true,
          passed: true,
        },
      },
    },
  }) as CaptureForSanitization[];

  const plannedChanges: PlannedChange[] = [];
  const manualReview: PlannedChange[] = [];
  const wordCodeUpdates = await planWordCodeUpdates(captures);
  const statusUpdates = captures
    .map((capture) => ({
      id: capture.id,
      from: capture.verified,
      to: capture.verificationStatus === 'VERIFIED',
      verificationStatus: capture.verificationStatus,
    }))
    .filter((update) => update.from !== update.to);
  const logIdsToDelete = new Set<string>();
  const logRowsToCreate: Array<{
    captureId: string;
    checkName: string;
    passed: boolean;
    details: Prisma.InputJsonValue;
  }> = [];
  const c2paDisableIds: string[] = [];

  for (const update of wordCodeUpdates) {
    plannedChanges.push({
      id: 'word_code_update',
      captureId: update.id,
      detail: `wordCode ${update.from ?? 'null'} -> ${update.to}`,
    });
  }

  for (const update of statusUpdates) {
    plannedChanges.push({
      id: 'verified_status_sync',
      captureId: update.id,
      detail: `verified ${update.from} -> ${update.to} for verificationStatus=${update.verificationStatus}`,
    });
  }

  for (const capture of captures) {
    const checkNames = new Set(capture.verificationLog.map((log) => log.checkName.toLowerCase()));

    if (options.removeHmacLogs) {
      for (const log of capture.verificationLog) {
        if (log.checkName.toLowerCase() === 'hmac_signature') {
          logIdsToDelete.add(log.id);
          plannedChanges.push({
            id: 'remove_hmac_signature_log',
            captureId: capture.id,
            detail: `Remove legacy hmac_signature log ${log.id}.`,
          });
        }
      }
    }

    if (capture.verificationStatus === 'VERIFIED') {
      for (const log of capture.verificationLog) {
        const checkName = log.checkName.toLowerCase();
        if (!log.passed && REMOVABLE_FAILED_OPTIONAL_CHECKS.has(checkName) && !logIdsToDelete.has(log.id)) {
          logIdsToDelete.add(log.id);
          plannedChanges.push({
            id: 'remove_failed_optional_check',
            captureId: capture.id,
            detail: `Remove failed ${log.checkName} log ${log.id} from verified capture.`,
          });
        }
      }
    }

    if (!options.removeHmacLogs && capture.verificationLog.some((log) => log.checkName.toLowerCase() === 'hmac_signature' && log.passed)) {
      manualReview.push({
        id: 'passed_hmac_signature_requires_review',
        captureId: capture.id,
        detail: 'Passed hmac_signature cannot be safely rewritten automatically; quarantine or reverify before removing HMAC runtime support.',
      });
    }

    if (capture.depthCapability && !checkNames.has('depth_analysis')) {
      const depthCheck = describeDepthCheck(capture);
      logRowsToCreate.push({ captureId: capture.id, ...depthCheck });
      plannedChanges.push({
        id: 'create_depth_analysis_log',
        captureId: capture.id,
        detail: `Create depth_analysis log with passed=${depthCheck.passed}.`,
      });
    }

    if (capture.moireScore !== null && !checkNames.has('moire_analysis')) {
      const moireCheck = describeMoireCheck(capture);
      logRowsToCreate.push({ captureId: capture.id, ...moireCheck });
      plannedChanges.push({
        id: 'create_moire_analysis_log',
        captureId: capture.id,
        detail: `Create moire_analysis log with passed=${moireCheck.passed}.`,
      });
    }

    if (capture.c2paEnabled) {
      const missing = incompleteC2paFields(capture);
      if (missing.length > 0) {
        if (options.disableIncompleteC2pa) {
          c2paDisableIds.push(capture.id);
          plannedChanges.push({
            id: 'disable_incomplete_c2pa',
            captureId: capture.id,
            detail: `Set c2paEnabled=false because fields are missing: ${missing.join(', ')}.`,
          });
        } else {
          manualReview.push({
            id: 'incomplete_c2pa_requires_review',
            captureId: capture.id,
            detail: `c2paEnabled=true but fields are missing: ${missing.join(', ')}.`,
          });
        }
      }
    }
  }

  const applyBlocked = options.apply && manualReview.length > 0;

  if (options.apply && !applyBlocked) {
    await prisma.$transaction(
      async (tx) => {
        for (const update of wordCodeUpdates) {
          await tx.capture.update({
            where: { id: update.id },
            data: { wordCode: update.to },
          });
        }

        for (const update of statusUpdates) {
          await tx.capture.update({
            where: { id: update.id },
            data: { verified: update.to },
          });
        }

        if (logIdsToDelete.size > 0) {
          await tx.verificationLog.deleteMany({
            where: { id: { in: [...logIdsToDelete] } },
          });
        }

        if (logRowsToCreate.length > 0) {
          await tx.verificationLog.createMany({
            data: logRowsToCreate,
          });
        }

        if (c2paDisableIds.length > 0) {
          await tx.capture.updateMany({
            where: { id: { in: c2paDisableIds } },
            data: { c2paEnabled: false },
          });
        }
      },
      { maxWait: 10000, timeout: 60000 },
    );
  }

  const summary = {
    mode: applyBlocked ? 'apply-blocked' : options.apply ? 'apply' : 'dry-run',
    checkedCaptures: captures.length,
    plannedChangeCount: plannedChanges.length,
    manualReviewCount: manualReview.length,
    counts: {
      wordCodeUpdates: wordCodeUpdates.length,
      verifiedStatusUpdates: statusUpdates.length,
      verificationLogsDeleted: logIdsToDelete.size,
      verificationLogsCreated: logRowsToCreate.length,
      c2paRowsDisabled: c2paDisableIds.length,
    },
    plannedChanges,
    manualReview,
  };

  if (options.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`Mode: ${summary.mode}`);
    console.log(`Checked ${summary.checkedCaptures} capture row(s).`);
    console.log(`Planned changes: ${summary.plannedChangeCount}`);
    console.log(`Manual review items: ${summary.manualReviewCount}`);
    console.log(JSON.stringify(summary.counts, null, 2));
    for (const change of plannedChanges) {
      console.log(`[change] ${change.id}${change.captureId ? ` capture=${change.captureId}` : ''}: ${change.detail}`);
    }
    for (const item of manualReview) {
      console.log(`[manual] ${item.id}${item.captureId ? ` capture=${item.captureId}` : ''}: ${item.detail}`);
    }
  }

  if (manualReview.length > 0) {
    process.exitCode = options.apply ? 1 : 0;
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
