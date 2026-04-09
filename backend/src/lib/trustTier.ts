export type TrustTierLevel =
  | 'DEVICE_ATTESTED'
  | 'DEVICE_SIGNED'
  | 'BROWSER_HASH_ONLY'
  | 'UNVERIFIED';

export interface TrustTier {
  level: TrustTierLevel;
  label: string;
  description: string;
  equivalentToNative: boolean;
  screenDetected?: boolean;
  depthVerified?: boolean;
  moireDetected?: boolean;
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
  BROWSER_HASH_ONLY: {
    level: 'BROWSER_HASH_ONLY',
    label: 'Browser Upload (Hash-Only)',
    description: 'Uploaded via browser with hash verification, but without native device signing or attestation.',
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
  screenDetected?: boolean;
  depthCapability?: string | null;
  moireDetected?: boolean;
}): TrustTier {
  const status = input.verificationStatus.toUpperCase();

  if (status === 'FAILED' || status === 'EXPIRED') {
    return TRUST_TIERS.UNVERIFIED;
  }

  const hasDepthSensor = !!input.depthCapability && input.depthCapability !== 'none';
  const depthVerified = hasDepthSensor && input.screenDetected !== true;

  let tier: TrustTier;
  if (input.hasValidAttestation) {
    tier = { ...TRUST_TIERS.DEVICE_ATTESTED };
  } else if (input.hasValidSignature) {
    tier = { ...TRUST_TIERS.DEVICE_SIGNED };
  } else {
    tier = { ...TRUST_TIERS.BROWSER_HASH_ONLY };
  }

  tier.screenDetected = input.screenDetected ?? undefined;
  tier.depthVerified = depthVerified;
  tier.moireDetected = input.moireDetected ?? undefined;
  return tier;
}

export interface TrustCheck {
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
    return ['app_attest', 'play_integrity'].includes(checkName) && c.passed;
  });

  const hasSignature = checks.some((c) => {
    const checkName = (c.checkName || c.name || c.check || '').toLowerCase();
    return (checkName === 'ecdsa_signature' || checkName === 'hmac_signature') && c.passed;
  });

  const depthCheck = checks.find((c) => {
    const checkName = (c.checkName || c.name || c.check || '').toLowerCase();
    return checkName === 'depth_analysis';
  });

  const moireCheck = checks.find((c) => {
    const checkName = (c.checkName || c.name || c.check || '').toLowerCase();
    return checkName === 'moire_analysis';
  });

  return deriveTrustTierFromSignals({
    verificationStatus,
    hasValidSignature: hasSignature,
    hasValidAttestation: hasAttestation,
    screenDetected: depthCheck ? !depthCheck.passed : undefined,
    depthCapability: depthCheck ? 'present' : undefined,
    moireDetected: moireCheck ? !moireCheck.passed : undefined,
  });
}

export function deriveTrustTierFromEvidence(input: {
  verificationStatus: string;
  signatureAlgorithm?: string | null;
  checks?: TrustCheck[] | null;
}): TrustTier {
  if (input.checks && input.checks.length > 0) {
    return deriveTrustTierFromChecks(input.verificationStatus, input.checks);
  }

  return deriveTrustTierFromSignals({
    verificationStatus: input.verificationStatus,
    hasValidSignature: !!input.signatureAlgorithm && input.signatureAlgorithm.toLowerCase() !== 'none',
    hasValidAttestation: false,
  });
}

export function toPublicTrustTier(trustTier: TrustTier) {
  return {
    level: trustTier.level.toLowerCase(),
    label: trustTier.label,
    description: trustTier.description,
    equivalent_to_native: trustTier.equivalentToNative,
    ...(trustTier.screenDetected !== undefined && { screen_detected: trustTier.screenDetected }),
    ...(trustTier.depthVerified !== undefined && { depth_verified: trustTier.depthVerified }),
    ...(trustTier.moireDetected !== undefined && { moire_detected: trustTier.moireDetected }),
  };
}
