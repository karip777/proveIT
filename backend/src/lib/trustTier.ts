export type TrustTierLevel =
  | 'DEVICE_ATTESTED'
  | 'DEVICE_SIGNED'
  | 'BROWSER_UNATTESTED'
  | 'UNVERIFIED';

export interface TrustTier {
  level: TrustTierLevel;
  label: string;
  description: string;
  equivalentToNative: boolean;
}

const TRUST_TIERS: Record<TrustTierLevel, TrustTier> = {
  DEVICE_ATTESTED: {
    level: 'DEVICE_ATTESTED',
    label: 'Native Device Attested',
    description: 'Valid device signature and attestation were verified.',
    equivalentToNative: true,
  },
  DEVICE_SIGNED: {
    level: 'DEVICE_SIGNED',
    label: 'Native Device Signed',
    description: 'Valid device signature was verified, but attestation proof is missing.',
    equivalentToNative: false,
  },
  BROWSER_UNATTESTED: {
    level: 'BROWSER_UNATTESTED',
    label: 'Browser Upload (Lower Trust Tier)',
    description: 'Uploaded via browser without native device attestation guarantees.',
    equivalentToNative: false,
  },
  UNVERIFIED: {
    level: 'UNVERIFIED',
    label: 'Failed Verification',
    description: 'Integrity checks failed, so this capture is not trusted.',
    equivalentToNative: false,
  },
};

export function deriveTrustTierFromSignals(input: {
  verificationStatus: string;
  hasValidSignature: boolean;
  hasValidAttestation: boolean;
}): TrustTier {
  const status = input.verificationStatus.toUpperCase();

  if (status === 'FAILED' || status === 'EXPIRED') {
    return TRUST_TIERS.UNVERIFIED;
  }

  if (input.hasValidAttestation) {
    return TRUST_TIERS.DEVICE_ATTESTED;
  }

  if (input.hasValidSignature) {
    return TRUST_TIERS.DEVICE_SIGNED;
  }

  return TRUST_TIERS.BROWSER_UNATTESTED;
}

interface TrustCheck {
  checkName?: string;
  name?: string;
  check?: string;
  passed: boolean;
}

export function deriveTrustTierFromChecks(
  verificationStatus: string,
  checks: TrustCheck[],
): TrustTier {
  const hasAttestation = checks.some((c) => {
    const checkName = (c.checkName || c.name || c.check || '').toLowerCase();
    return checkName === 'app_attest' && c.passed;
  });

  const hasSignature = checks.some((c) => {
    const checkName = (c.checkName || c.name || c.check || '').toLowerCase();
    return (checkName === 'ecdsa_signature' || checkName === 'hmac_signature') && c.passed;
  });

  return deriveTrustTierFromSignals({
    verificationStatus,
    hasValidSignature: hasSignature,
    hasValidAttestation: hasAttestation,
  });
}

export function toPublicTrustTier(trustTier: TrustTier) {
  return {
    level: trustTier.level.toLowerCase(),
    label: trustTier.label,
    description: trustTier.description,
    equivalent_to_native: trustTier.equivalentToNative,
  };
}
