import { deriveTrustTierFromChecks, deriveTrustTierFromSignals } from '../../lib/trustTier';

describe('trustTier', () => {
  it('classifies attested captures as DEVICE_ATTESTED', () => {
    const trust = deriveTrustTierFromSignals({
      verificationStatus: 'VERIFIED',
      hasValidSignature: true,
      hasValidAttestation: true,
    });

    expect(trust.level).toBe('DEVICE_ATTESTED');
    expect(trust.equivalentToNative).toBe(true);
  });

  it('classifies verified hash-only captures as BROWSER_HASH_ONLY', () => {
    const trust = deriveTrustTierFromSignals({
      verificationStatus: 'VERIFIED',
      hasValidSignature: false,
      hasValidAttestation: false,
    });

    expect(trust.level).toBe('BROWSER_HASH_ONLY');
    expect(trust.equivalentToNative).toBe(false);
  });

  it('classifies failed captures without signature proof as UNVERIFIED', () => {
    const trust = deriveTrustTierFromSignals({
      verificationStatus: 'FAILED',
      hasValidSignature: false,
      hasValidAttestation: false,
    });

    expect(trust.level).toBe('UNVERIFIED');
    expect(trust.label).toContain('Failed');
  });

  it('preserves device-signed trust when attestation fails after a valid signature', () => {
    const trust = deriveTrustTierFromSignals({
      verificationStatus: 'FAILED',
      hasValidSignature: true,
      hasValidAttestation: false,
    });

    expect(trust.level).toBe('DEVICE_SIGNED');
    expect(trust.equivalentToNative).toBe(false);
  });

  it('derives trust from verification checks', () => {
    const trust = deriveTrustTierFromChecks('VERIFIED', [
      { checkName: 'hash_integrity', passed: true },
      { checkName: 'ecdsa_signature', passed: true },
    ]);

    expect(trust.level).toBe('DEVICE_SIGNED');
    expect(trust.equivalentToNative).toBe(false);
  });

  it('derives browser hash-only trust from verified captures without signature checks', () => {
    const trust = deriveTrustTierFromChecks('VERIFIED', [
      { checkName: 'hash_integrity', passed: true },
      { checkName: 'device_signature', passed: false },
    ]);

    expect(trust.level).toBe('BROWSER_HASH_ONLY');
    expect(trust.label.toLowerCase()).toContain('hash-only');
  });
});
