export type FailureReason =
  | 'capture_integrity_failed'
  | 'device_registration_failed'
  | 'device_signature_failed'
  | 'device_attestation_failed';

interface FailureCheck {
  checkName?: string;
  name?: string;
  check?: string;
  passed: boolean;
}

const CHECK_TO_FAILURE_REASON: Array<{
  names: string[];
  reason: FailureReason;
}> = [
  {
    names: ['hash_integrity', 'signature_hash_bind'],
    reason: 'capture_integrity_failed',
  },
  {
    names: ['device_registration'],
    reason: 'device_registration_failed',
  },
  {
    names: ['ecdsa_signature', 'hmac_signature', 'device_signature'],
    reason: 'device_signature_failed',
  },
  {
    names: [
      'app_attest',
      'play_integrity',
      'play_integrity_enrollment',
      'device_attestation_enrollment',
    ],
    reason: 'device_attestation_failed',
  },
];

export function deriveFailureReasonFromChecks(
  checks: FailureCheck[],
): FailureReason | null {
  for (const mapping of CHECK_TO_FAILURE_REASON) {
    const failedCheck = checks.find((check) => {
      const checkName = (check.checkName || check.name || check.check || '').toLowerCase();
      return mapping.names.includes(checkName) && !check.passed;
    });

    if (failedCheck) {
      return mapping.reason;
    }
  }

  return null;
}
