import crypto from 'crypto';
import path from 'path';
import { PrismaClient } from '@prisma/client';
import dotenv from 'dotenv';
import { threeWordCode, threeWordsAtOffset } from '../src/lib/hashWordMapper';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

type Severity = 'error' | 'warning';

interface Finding {
  id: string;
  severity: Severity;
  captureId?: string;
  detail: string;
}

interface ApiValidation {
  checked: number;
  verifyJson: number;
  lookup: number;
  verifyPage: number;
  downloads: number;
}

interface Options {
  apiBase: string;
  sampleLimit: number;
  downloadSampleLimit: number;
  maxDownloadBytes: number;
  maxDbRows: number;
  skipApi: boolean;
  skipDownload: boolean;
  json: boolean;
  failOnFindings: boolean;
}

const prisma = new PrismaClient();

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

  const sampleLimit = Number(getValue('sample-limit', '5'));
  const downloadSampleLimit = Number(getValue('download-sample-limit', '2'));
  const maxDownloadMb = Number(getValue('max-download-mb', '25'));
  const maxDbRows = Number(getValue('max-db-rows', '5000'));

  return {
    apiBase: getValue('api-base', process.env.APP_BASE_URL || 'https://proveit-app.com').replace(/\/+$/, ''),
    sampleLimit: Number.isFinite(sampleLimit) ? Math.max(0, Math.floor(sampleLimit)) : 5,
    downloadSampleLimit: Number.isFinite(downloadSampleLimit) ? Math.max(0, Math.floor(downloadSampleLimit)) : 2,
    maxDownloadBytes: (Number.isFinite(maxDownloadMb) ? Math.max(1, maxDownloadMb) : 25) * 1024 * 1024,
    maxDbRows: Number.isFinite(maxDbRows) ? Math.max(1, Math.floor(maxDbRows)) : 5000,
    skipApi: args.includes('--skip-api'),
    skipDownload: args.includes('--skip-download'),
    json: args.includes('--json'),
    failOnFindings: args.includes('--fail-on-findings'),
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

function addFinding(findings: Finding[], finding: Finding) {
  findings.push(finding);
}

async function fetchJson(url: string): Promise<{ status: number; body: any; error?: string }> {
  let response: Response;
  try {
    response = await fetch(url, { redirect: 'follow' });
  } catch (error) {
    return { status: 0, body: null, error: error instanceof Error ? error.message : String(error) };
  }
  let body: any = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

async function fetchText(url: string): Promise<{ status: number; body: string; error?: string }> {
  let response: Response;
  try {
    response = await fetch(url, { redirect: 'follow' });
  } catch (error) {
    return { status: 0, body: '', error: error instanceof Error ? error.message : String(error) };
  }
  return { status: response.status, body: await response.text() };
}

async function fetchHash(url: string, maxBytes: number): Promise<{ status: number; hash?: string; skipped?: string; error?: string }> {
  let response: Response;
  try {
    response = await fetch(url, { redirect: 'follow' });
  } catch (error) {
    return { status: 0, error: error instanceof Error ? error.message : String(error) };
  }
  const contentLength = response.headers.get('content-length');
  if (contentLength && Number(contentLength) > maxBytes) {
    return { status: response.status, skipped: `content-length ${contentLength} exceeds limit ${maxBytes}` };
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > maxBytes) {
    return { status: response.status, skipped: `downloaded ${bytes.length} bytes exceeds limit ${maxBytes}` };
  }
  return {
    status: response.status,
    hash: crypto.createHash('sha256').update(bytes).digest('hex'),
  };
}

async function main() {
  const options = readOptions();
  const findings: Finding[] = [];

  const captures = await prisma.capture.findMany({
    orderBy: { uploadedAt: 'desc' },
    take: options.maxDbRows,
    select: {
      id: true,
      fileHash: true,
      wordCode: true,
      verified: true,
      verificationStatus: true,
      hiddenAt: true,
      filePath: true,
      mimeType: true,
      c2paEnabled: true,
      c2paManifestHash: true,
      c2paClaimGenerator: true,
      c2paTimestamp: true,
      c2paCertIssuer: true,
      depthCapability: true,
      screenDetected: true,
      moireScore: true,
      moireDetected: true,
      profile: {
        select: {
          suspendedAt: true,
        },
      },
      verificationLog: {
        select: {
          checkName: true,
          passed: true,
        },
      },
    },
  });

  const wordCodeOwners = new Map<string, string[]>();

  for (const capture of captures) {
    if (!capture.wordCode) {
      addFinding(findings, {
        id: 'capture_word_code_missing',
        severity: 'error',
        captureId: capture.id,
        detail: 'Capture has no persisted wordCode.',
      });
    } else {
      const normalised = normalizeWordCode(capture.wordCode);
      const owners = wordCodeOwners.get(normalised) ?? [];
      owners.push(capture.id);
      wordCodeOwners.set(normalised, owners);

      if (capture.wordCode !== normalised) {
        addFinding(findings, {
          id: 'capture_word_code_not_normalized',
          severity: 'warning',
          captureId: capture.id,
          detail: `wordCode should be normalized to ${normalised}.`,
        });
      }

      if (!isValidCanonicalWordCode(capture.fileHash, capture.wordCode)) {
        addFinding(findings, {
          id: 'capture_word_code_not_hash_derived',
          severity: 'error',
          captureId: capture.id,
          detail: `wordCode ${capture.wordCode} is not a valid candidate for fileHash.`,
        });
      }
    }

    const expectedVerified = capture.verificationStatus === 'VERIFIED';
    if (capture.verified !== expectedVerified) {
      addFinding(findings, {
        id: 'capture_verified_status_mismatch',
        severity: 'error',
        captureId: capture.id,
        detail: `verified=${capture.verified} but verificationStatus=${capture.verificationStatus}.`,
      });
    }

    const failedChecks = capture.verificationLog
      .filter((check) => !check.passed)
      .map((check) => check.checkName.toLowerCase());

    if (capture.verificationStatus === 'VERIFIED') {
      for (const checkName of failedChecks) {
        if (['device_signature', 'hmac_signature', 'c2pa_signing'].includes(checkName)) {
          addFinding(findings, {
            id: `verified_capture_failed_${checkName}`,
            severity: 'error',
            captureId: capture.id,
            detail: `Verified capture has failed ${checkName} log entry.`,
          });
        }
      }
    }

    if (capture.verificationLog.some((check) => check.checkName.toLowerCase() === 'hmac_signature')) {
      addFinding(findings, {
        id: 'legacy_hmac_signature_log_present',
        severity: 'warning',
        captureId: capture.id,
        detail: 'Capture uses legacy hmac_signature verification log.',
      });
    }

    const checkNames = new Set(capture.verificationLog.map((check) => check.checkName.toLowerCase()));
    if (capture.depthCapability && !checkNames.has('depth_analysis')) {
      addFinding(findings, {
        id: 'depth_fields_missing_depth_log',
        severity: 'warning',
        captureId: capture.id,
        detail: 'Capture has depth fields but no persisted depth_analysis log.',
      });
    }
    if (capture.moireScore !== null && !checkNames.has('moire_analysis')) {
      addFinding(findings, {
        id: 'moire_fields_missing_moire_log',
        severity: 'warning',
        captureId: capture.id,
        detail: 'Capture has moire fields but no persisted moire_analysis log.',
      });
    }

    if (capture.c2paEnabled) {
      const missing = [
        ['c2paManifestHash', capture.c2paManifestHash],
        ['c2paClaimGenerator', capture.c2paClaimGenerator],
        ['c2paTimestamp', capture.c2paTimestamp],
        ['c2paCertIssuer', capture.c2paCertIssuer],
      ]
        .filter(([, value]) => value === null || value === '')
        .map(([field]) => field);

      if (missing.length > 0) {
        addFinding(findings, {
          id: 'c2pa_enabled_missing_public_fields',
          severity: 'error',
          captureId: capture.id,
          detail: `c2paEnabled=true but missing ${missing.join(', ')}.`,
        });
      }
    }
  }

  for (const [wordCode, owners] of wordCodeOwners) {
    if (owners.length > 1) {
      for (const owner of owners) {
        addFinding(findings, {
          id: 'capture_word_code_duplicate',
          severity: 'error',
          captureId: owner,
          detail: `wordCode ${wordCode} is shared by ${owners.length} captures: ${owners.join(', ')}.`,
        });
      }
    }
  }

  const apiValidation: ApiValidation = {
    checked: 0,
    verifyJson: 0,
    lookup: 0,
    verifyPage: 0,
    downloads: 0,
  };

  if (!options.skipApi && options.sampleLimit > 0) {
    const publicSamples = captures
      .filter((capture) => (
        capture.verificationStatus === 'VERIFIED'
        && !capture.hiddenAt
        && !capture.profile?.suspendedAt
      ))
      .slice(0, options.sampleLimit);

    for (const capture of publicSamples) {
      apiValidation.checked++;

      const verifyUrl = `${options.apiBase}/api/v1/verify/${capture.id}`;
      const verifyResult = await fetchJson(verifyUrl);
      if (verifyResult.status !== 200) {
        addFinding(findings, {
          id: 'api_verify_json_not_200',
          severity: 'error',
          captureId: capture.id,
          detail: `${verifyUrl} returned ${verifyResult.status}${verifyResult.error ? ` (${verifyResult.error})` : ''}.`,
        });
      } else {
        apiValidation.verifyJson++;
        const body = verifyResult.body;
        const expectedWordCode = capture.wordCode ? normalizeWordCode(capture.wordCode) : null;
        if (body?.id !== capture.id || body?.file_hash !== capture.fileHash) {
          addFinding(findings, {
            id: 'api_verify_json_identity_mismatch',
            severity: 'error',
            captureId: capture.id,
            detail: 'Public verify JSON id/file_hash does not match database row.',
          });
        }
        if (expectedWordCode && normalizeWordCode(String(body?.word_code ?? '')) !== expectedWordCode) {
          addFinding(findings, {
            id: 'api_verify_json_word_code_mismatch',
            severity: 'error',
            captureId: capture.id,
            detail: `Public verify JSON word_code=${body?.word_code} but database wordCode=${capture.wordCode}.`,
          });
        }
        if (body?.verified !== true || body?.verification_status !== 'verified') {
          addFinding(findings, {
            id: 'api_verify_json_status_mismatch',
            severity: 'error',
            captureId: capture.id,
            detail: `Public verify JSON has verified=${body?.verified}, verification_status=${body?.verification_status}.`,
          });
        }
        if (body?.failure_reason) {
          addFinding(findings, {
            id: 'api_verified_record_has_failure_reason',
            severity: 'error',
            captureId: capture.id,
            detail: `Public verified record exposes failure_reason=${body.failure_reason}.`,
          });
        }
      }

      if (capture.wordCode) {
        const lookupUrl = `${options.apiBase}/api/v1/lookup?q=${encodeURIComponent(capture.wordCode)}`;
        const lookupResult = await fetchJson(lookupUrl);
        if (lookupResult.status !== 200 || lookupResult.body?.match?.id !== capture.id) {
          addFinding(findings, {
            id: 'api_lookup_word_code_mismatch',
            severity: 'error',
            captureId: capture.id,
            detail: `${lookupUrl} returned ${lookupResult.status}${lookupResult.error ? ` (${lookupResult.error})` : ''} with match ${lookupResult.body?.match?.id ?? 'none'}.`,
          });
        } else {
          apiValidation.lookup++;
        }

        const pageUrl = `${options.apiBase}/verify/${capture.id}`;
        const pageResult = await fetchText(pageUrl);
        if (pageResult.status !== 200 || !pageResult.body.includes(capture.wordCode)) {
          addFinding(findings, {
            id: 'api_verify_page_word_code_mismatch',
            severity: 'error',
            captureId: capture.id,
            detail: `${pageUrl} returned ${pageResult.status}${pageResult.error ? ` (${pageResult.error})` : ''} and did not contain database wordCode.`,
          });
        } else {
          apiValidation.verifyPage++;
        }
      }
    }

    if (!options.skipDownload && options.downloadSampleLimit > 0) {
      for (const capture of publicSamples.slice(0, options.downloadSampleLimit)) {
        const downloadUrl = `${options.apiBase}/download/${capture.id}`;
        const downloadResult = await fetchHash(downloadUrl, options.maxDownloadBytes);
        if (downloadResult.skipped) {
          addFinding(findings, {
            id: 'api_download_hash_check_skipped',
            severity: 'warning',
            captureId: capture.id,
            detail: `${downloadUrl} skipped: ${downloadResult.skipped}.`,
          });
          continue;
        }
        if (downloadResult.status !== 200 || downloadResult.hash !== capture.fileHash) {
          addFinding(findings, {
            id: 'api_download_hash_mismatch',
            severity: 'error',
            captureId: capture.id,
            detail: `${downloadUrl} returned status ${downloadResult.status}${downloadResult.error ? ` (${downloadResult.error})` : ''}, hash ${downloadResult.hash ?? 'none'}, expected ${capture.fileHash}.`,
          });
        } else {
          apiValidation.downloads++;
        }
      }
    }
  }

  const summary = {
    checkedCaptures: captures.length,
    apiValidation,
    findingCount: findings.length,
    errorCount: findings.filter((finding) => finding.severity === 'error').length,
    warningCount: findings.filter((finding) => finding.severity === 'warning').length,
    findings,
  };

  if (options.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`Checked ${summary.checkedCaptures} capture row(s).`);
    console.log(`API validation: ${JSON.stringify(apiValidation)}`);
    console.log(`Findings: ${summary.errorCount} error(s), ${summary.warningCount} warning(s).`);
    for (const finding of findings) {
      const capture = finding.captureId ? ` capture=${finding.captureId}` : '';
      console.log(`[${finding.severity}] ${finding.id}${capture}: ${finding.detail}`);
    }
  }

  if (options.failOnFindings && summary.errorCount > 0) {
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
