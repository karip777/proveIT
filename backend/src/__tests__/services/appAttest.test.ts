import fs from 'node:fs';
import path from 'node:path';
import { getAppleAppAttestRootCertificate, verifyAssertion } from '../../services/appAttest';

describe('App Attest root certificate', () => {
  it('parses the embedded Apple App Attestation root CA', () => {
    const certificate = getAppleAppAttestRootCertificate();

    expect(certificate.subject).toContain('CN=Apple App Attestation Root CA');
    expect(certificate.issuer).toContain('CN=Apple App Attestation Root CA');
  });
});

describe('App Attest assertion verification', () => {
  it('verifies a real assertion fixture from the iOS verification flow', () => {
    const fixturePath = path.resolve(__dirname, '../fixtures/app-attest-assertion.json');
    const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8')) as {
      appId: string;
      assertion: string;
      attestationPayload: string;
      storedPublicKey: string;
      storedCounter: number;
      expectedCounter: number;
    };

    const result = verifyAssertion(
      fixture.assertion,
      Buffer.from(fixture.attestationPayload, 'utf8'),
      fixture.storedPublicKey,
      fixture.appId,
      fixture.storedCounter,
    );

    expect(result.valid).toBe(true);
    expect(result.newCounter).toBe(fixture.expectedCounter);
    expect(result.detail).toContain('Assertion verified');
  });
});
