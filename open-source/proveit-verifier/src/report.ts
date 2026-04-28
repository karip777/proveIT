export type CheckStatus =
  | 'pass'
  | 'fail'
  | 'warning'
  | 'not_checked'
  | 'not_applicable'
  | 'backend_assertion';

export type CheckCategory = 'schema' | 'hash' | 'word_code' | 'c2pa' | 'blockchain' | 'backend';

export interface VerificationCheck {
  id: string;
  category: CheckCategory;
  status: CheckStatus;
  summary: string;
  details?: Record<string, unknown>;
}

export interface VerificationWarning {
  id: string;
  summary: string;
  details?: Record<string, unknown>;
}

export interface BackendAssertion {
  id: string;
  summary: string;
  details?: Record<string, unknown>;
}

export interface VerificationReport {
  checks: VerificationCheck[];
  warnings: VerificationWarning[];
  assertions: BackendAssertion[];
  independentlyVerified: string[];
}

const INDEPENDENT_PROOF_CHECK_IDS = new Set([
  'canonical_file_hash',
  'blockchain_content_hash',
  'blockchain_capture_id',
  'blockchain_verified_flag',
  'blockchain_contract_verify_capture',
  'blockchain_c2pa_manifest_hash',
]);

export function createReport(checks: VerificationCheck[]): VerificationReport {
  const warnings = checks
    .filter((check) => check.status === 'warning')
    .map((check) => ({
      id: check.id,
      summary: check.summary,
      details: check.details,
    }));

  const assertions = checks
    .filter((check) => check.status === 'backend_assertion')
    .map((check) => ({
      id: check.id,
      summary: check.summary,
      details: check.details,
    }));

  const independentlyVerified = checks
    .filter((check) => check.status === 'pass' && INDEPENDENT_PROOF_CHECK_IDS.has(check.id))
    .map((check) => check.id);

  return {
    checks,
    warnings,
    assertions,
    independentlyVerified,
  };
}
