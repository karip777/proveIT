import request from 'supertest';
import crypto from 'crypto';
import {
  browserDisplayDerivativeMock,
  prismaMock,
  mockAuthenticatedUser,
  mockVerifyToken,
  mockGetUserProfile,
  blockchainServiceMock,
} from '../helpers/mocks';
import { createTestApp } from '../helpers/app';
import { isC2PAEnabled, signAsset } from '../../services/c2pa';
import { uploadFile, deleteFiles, getCaptureFilePath } from '../../lib/storage';
import { config } from '../../config';
import { verifyAssertion } from '../../services/appAttest';
import { buildAndroidUploadRequestHash } from '../../services/playIntegrity';

const app = createTestApp();
const originalVideoUploadEnabled = config.videoUploadEnabled;
const originalAppAttestEnabled = config.appAttest.enabled;
const originalPlayIntegrityEnabled = config.playIntegrity.enabled;

beforeEach(() => {
  jest.clearAllMocks();
  config.videoUploadEnabled = originalVideoUploadEnabled;
  config.appAttest.enabled = originalAppAttestEnabled;
  config.playIntegrity.enabled = originalPlayIntegrityEnabled;
  prismaMock.capture.findFirst.mockReset();
  prismaMock.capture.findMany.mockReset();
  prismaMock.capture.count.mockReset();
  prismaMock.capture.count.mockResolvedValue(0);
  prismaMock.capture.findMany.mockResolvedValue([]);
  prismaMock.capture.create.mockReset();
  prismaMock.capture.delete.mockReset();
  prismaMock.device.findFirst.mockReset();
  prismaMock.device.update.mockReset();
  prismaMock.verificationLog.createMany.mockReset();
  mockVerifyToken.mockReset();
  mockGetUserProfile.mockReset();
  isC2PAEnabledMock.mockReset();
  isC2PAEnabledMock.mockReturnValue(false);
  signAssetMock.mockReset();
  uploadFileMock.mockReset();
  deleteFilesMock.mockReset();
  verifyAssertionMock.mockReset();
  buildAndroidUploadRequestHashMock.mockReset();
  buildAndroidUploadRequestHashMock.mockReturnValue('android-upload-hash');
  browserDisplayDerivativeMock.scheduleHeifBrowserDisplayDerivative.mockReset();
  uploadFileMock.mockResolvedValue('captures/test-upload.dat');
  deleteFilesMock.mockResolvedValue(undefined);
  jest.mocked(getCaptureFilePath).mockReset();
  jest.mocked(getCaptureFilePath).mockImplementation((userId: string, captureId: string, extension = 'jpg') => (
    `captures/${userId}/${captureId}.${extension}`
  ));
});

afterAll(() => {
  config.videoUploadEnabled = originalVideoUploadEnabled;
  config.appAttest.enabled = originalAppAttestEnabled;
  config.playIntegrity.enabled = originalPlayIntegrityEnabled;
});

function makeJpegBuffer(): Buffer {
  const header = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]);
  const padding = Buffer.alloc(64);
  return Buffer.concat([header, padding]);
}

function makeHeicBuffer(): Buffer {
  const ftyp = Buffer.alloc(24);
  ftyp.writeUInt32BE(24, 0);
  ftyp.write('ftyp', 4, 'ascii');
  ftyp.write('heic', 8, 'ascii');
  ftyp.writeUInt32BE(0, 12);
  ftyp.write('heic', 16, 'ascii');
  ftyp.write('mif1', 20, 'ascii');
  return Buffer.concat([ftyp, Buffer.alloc(64)]);
}

function makeMp4Buffer(brand = 'isom'): Buffer {
  const mvhd = Buffer.alloc(28);
  mvhd.writeUInt32BE(28, 0);
  mvhd.write('mvhd', 4, 'ascii');
  mvhd.writeUInt32BE(0, 8); // version + flags
  mvhd.writeUInt32BE(0, 12); // creation time
  mvhd.writeUInt32BE(0, 16); // modification time
  mvhd.writeUInt32BE(1000, 20); // timescale
  mvhd.writeUInt32BE(5000, 24); // duration = 5 seconds

  const moov = Buffer.alloc(8);
  moov.writeUInt32BE(36, 0);
  moov.write('moov', 4, 'ascii');

  return Buffer.concat([
    Buffer.from([
      0x00, 0x00, 0x00, 0x18,
      0x66, 0x74, 0x79, 0x70,
      brand.charCodeAt(0), brand.charCodeAt(1), brand.charCodeAt(2), brand.charCodeAt(3),
      0x00, 0x00, 0x02, 0x00,
      brand.charCodeAt(0), brand.charCodeAt(1), brand.charCodeAt(2), brand.charCodeAt(3),
      0x6D, 0x70, 0x34, 0x31,
    ]),
    moov,
    mvhd,
  ]);
}

function hashBuffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

const isC2PAEnabledMock = jest.mocked(isC2PAEnabled);
const signAssetMock = jest.mocked(signAsset);
const uploadFileMock = jest.mocked(uploadFile);
const deleteFilesMock = jest.mocked(deleteFiles);
const verifyAssertionMock = jest.mocked(verifyAssertion);
const buildAndroidUploadRequestHashMock = jest.mocked(buildAndroidUploadRequestHash);

// ── POST /api/v1/captures ───────────────────────────────────────

describe('POST /api/v1/captures', () => {
  it('returns 400 when no file is provided', async () => {
    mockAuthenticatedUser();

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(400);
  });

  it('returns 400 for invalid magic bytes', async () => {
    mockAuthenticatedUser();

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token')
      .attach('file', Buffer.from('not-a-jpeg'), {
        filename: 'test.jpg',
        contentType: 'image/jpeg',
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('content does not match');
  });

  it('returns 400 for invalid metadata JSON', async () => {
    mockAuthenticatedUser();
    const jpegBuf = makeJpegBuffer();

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token')
      .attach('file', jpegBuf, {
        filename: 'test.jpg',
        contentType: 'image/jpeg',
      })
      .field('metadata', '{bad json');

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Invalid metadata JSON');
  });

  it('returns 400 for future timestamp', async () => {
    mockAuthenticatedUser();
    const jpegBuf = makeJpegBuffer();

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token')
      .attach('file', jpegBuf, {
        filename: 'test.jpg',
        contentType: 'image/jpeg',
      })
      .field('metadata', JSON.stringify({
        captured_at: new Date(Date.now() + 600_000).toISOString(),
      }));

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('future');
  });

  it('returns 422 when client hash mismatches server hash', async () => {
    mockAuthenticatedUser();
    const jpegBuf = makeJpegBuffer();

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token')
      .attach('file', jpegBuf, {
        filename: 'test.jpg',
        contentType: 'image/jpeg',
      })
      .field('metadata', JSON.stringify({
        client_hash: 'definitely_wrong_hash',
      }));

    expect(res.status).toBe(422);
    expect(res.body.error).toContain('Hash mismatch');
  });

  it('stores valid hash-only uploads as VERIFIED with browser_hash_only trust', async () => {
    const { userId } = mockAuthenticatedUser();
    const jpegBuf = makeJpegBuffer();
    const hash = hashBuffer(jpegBuf);
    const now = new Date();

    prismaMock.device.findFirst.mockResolvedValue(null);
    prismaMock.capture.create.mockResolvedValue({
      id: 'cap-new',
      userId,
      filePath: 'captures/user-1/cap-new.jpg',
      fileHash: hash,
      wordCode: 'time·new·good',
      wordCodeVersion: 1,
      fileSize: jpegBuf.length,
      mimeType: 'image/jpeg',
      capturedAt: now,
      uploadedAt: now,
      verified: true,
      verificationStatus: 'VERIFIED',
      latitude: null,
      longitude: null,
      deviceId: null,
      device: null,
    });
    prismaMock.verificationLog.createMany.mockResolvedValue({ count: 1 });

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token')
      .attach('file', jpegBuf, {
        filename: 'test.jpg',
        contentType: 'image/jpeg',
      })
      .field('metadata', JSON.stringify({ client_hash: hash }));

    expect(res.status).toBe(201);
    expect(res.body.capture.id).toBe('cap-new');
    expect(res.body.capture.word_code).toBe('time·new·good');
    expect(res.body.capture.word_code_version).toBe(1);
    expect(res.body.capture.verified).toBe(true);
    expect(res.body.capture.verification_status).toBe('verified');
    expect(res.body.verification_result).toBeDefined();
    expect(res.body.trust.level).toBe('browser_hash_only');
    expect(res.body.trust.label).toContain('Browser');
    expect(prismaMock.capture.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        verified: true,
        verificationStatus: 'VERIFIED',
        wordCode: expect.any(String),
        wordCodeVersion: 1,
      }),
    }));
    expect(prismaMock.verificationLog.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.arrayContaining([
        expect.objectContaining({
          checkName: 'hash_integrity',
          passed: true,
        }),
      ]),
    }));
    const logEntries = prismaMock.verificationLog.createMany.mock.calls[0]?.[0].data as Array<{ checkName: string; passed: boolean }>;
    expect(logEntries).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ checkName: 'device_signature', passed: false }),
      expect.objectContaining({ checkName: 'c2pa_signing', passed: false }),
    ]));
    expect(browserDisplayDerivativeMock.scheduleHeifBrowserDisplayDerivative).not.toHaveBeenCalled();
  });

  it('schedules HEIC browser-display derivative generation after verified uploads', async () => {
    const { userId } = mockAuthenticatedUser();
    const heicBuf = makeHeicBuffer();
    const hash = hashBuffer(heicBuf);
    const now = new Date();

    prismaMock.device.findFirst.mockResolvedValue(null);
    prismaMock.capture.create.mockResolvedValue({
      id: 'cap-heic',
      userId,
      filePath: 'captures/user-1/cap-heic.heic',
      fileHash: hash,
      fileSize: heicBuf.length,
      mimeType: 'image/heic',
      capturedAt: now,
      uploadedAt: now,
      verified: true,
      verificationStatus: 'VERIFIED',
      latitude: null,
      longitude: null,
      deviceId: null,
      device: null,
    });
    prismaMock.verificationLog.createMany.mockResolvedValue({ count: 1 });

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token')
      .attach('file', heicBuf, {
        filename: 'test.heic',
        contentType: 'image/heic',
      })
      .field('metadata', JSON.stringify({ client_hash: hash }));

    expect(res.status).toBe(201);
    expect(getCaptureFilePath).toHaveBeenCalledWith(userId, expect.any(String), 'heic');
    expect(uploadFileMock).toHaveBeenCalledWith(
      heicBuf,
      expect.stringMatching(/^captures\/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee\/.+\.heic$/),
      'image/heic',
    );
    expect(browserDisplayDerivativeMock.scheduleHeifBrowserDisplayDerivative).toHaveBeenCalledWith(
      expect.stringMatching(/^captures\/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee\/.+\.heic$/),
      'image/heic',
      heicBuf,
    );
  });

  it('cleans up uploaded storage objects when database creation fails', async () => {
    mockAuthenticatedUser();
    const jpegBuf = makeJpegBuffer();
    const hash = hashBuffer(jpegBuf);

    prismaMock.device.findFirst.mockResolvedValue(null);
    prismaMock.capture.create.mockRejectedValue(new Error('missing database column'));

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token')
      .attach('file', jpegBuf, {
        filename: 'test.jpg',
        contentType: 'image/jpeg',
      })
      .field('metadata', JSON.stringify({ client_hash: hash }));

    expect(res.status).toBe(500);
    expect(uploadFileMock).toHaveBeenCalledTimes(1);
    expect(deleteFilesMock).toHaveBeenCalledWith([
      expect.stringMatching(/^captures\/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee\/.+\.jpg$/),
    ]);
    expect(prismaMock.verificationLog.createMany).not.toHaveBeenCalled();
  });

  it('persists depth and moire checks when scene evidence is submitted', async () => {
    const { userId } = mockAuthenticatedUser();
    const jpegBuf = makeJpegBuffer();
    const hash = hashBuffer(jpegBuf);
    const now = new Date();

    prismaMock.device.findFirst.mockResolvedValue(null);
    prismaMock.capture.create.mockResolvedValue({
      id: 'cap-scene-evidence',
      userId,
      filePath: 'captures/user-1/cap-scene-evidence.jpg',
      fileHash: hash,
      fileSize: jpegBuf.length,
      mimeType: 'image/jpeg',
      capturedAt: now,
      uploadedAt: now,
      verified: true,
      verificationStatus: 'VERIFIED',
      latitude: null,
      longitude: null,
      deviceId: null,
      device: null,
    });
    prismaMock.verificationLog.createMany.mockResolvedValue({ count: 3 });

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token')
      .attach('file', jpegBuf, {
        filename: 'test.jpg',
        contentType: 'image/jpeg',
      })
      .field('metadata', JSON.stringify({
        client_hash: hash,
        depth_capability: 'lidar',
        depth_variance: 0.1234,
        flat_surface_ratio: 0.25,
        screen_detected: false,
        moire_score: 0.05,
        moire_detected: false,
      }));

    expect(res.status).toBe(201);
    expect(prismaMock.verificationLog.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.arrayContaining([
        expect.objectContaining({
          checkName: 'depth_analysis',
          passed: true,
        }),
        expect.objectContaining({
          checkName: 'moire_analysis',
          passed: true,
        }),
      ]),
    }));
  });

  it('stores ios quicktime captures with a mov storage path', async () => {
    const { userId } = mockAuthenticatedUser();
    const movBuf = makeMp4Buffer('qt  ');
    const hash = hashBuffer(movBuf);
    const now = new Date();

    prismaMock.device.findFirst.mockResolvedValue({
      id: 'device-ios',
      platform: 'ios',
      publicKey: null,
      attested: false,
      attestPublicKey: null,
      attestCounter: 0,
    });
    prismaMock.capture.create.mockResolvedValue({
      id: 'cap-mov',
      userId,
      filePath: `captures/${userId}/cap-mov.mov`,
      fileHash: hash,
      fileSize: movBuf.length,
      mimeType: 'video/quicktime',
      capturedAt: now,
      uploadedAt: now,
      verified: true,
      verificationStatus: 'VERIFIED',
      latitude: null,
      longitude: null,
      deviceId: 'device-ios',
      device: null,
    });
    prismaMock.verificationLog.createMany.mockResolvedValue({ count: 1 });
    config.videoUploadEnabled = true;

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token')
      .attach('file', movBuf, {
        filename: 'test.mov',
        contentType: 'video/quicktime',
      })
      .field('metadata', JSON.stringify({
        client_hash: hash,
        device_id: 'ios-device-1',
      }));

    expect(res.status).toBe(201);
    expect(getCaptureFilePath).toHaveBeenCalledWith(userId, expect.any(String), 'mov');
  });

  it('verifies ios app attest against attestation_payload when provided', async () => {
    const { userId } = mockAuthenticatedUser();
    const jpegBuf = makeJpegBuffer();
    const hash = hashBuffer(jpegBuf);
    const now = new Date();
    config.appAttest.enabled = true;
    const attestationPayload = JSON.stringify({
      captured_at: now.toISOString(),
      client_hash: hash,
      device_id: 'ios-device-1',
    });

    prismaMock.device.findFirst.mockResolvedValue({
      id: 'device-ios',
      platform: 'ios',
      publicKey: null,
      attested: true,
      attestPublicKey: 'attested-public-key',
      attestCounter: 3,
    });
    verifyAssertionMock.mockReturnValue({ valid: true, newCounter: 4, detail: 'Assertion verified (counter=4)' });
    prismaMock.device.update.mockResolvedValue({
      id: 'device-ios',
      userId,
      deviceId: 'ios-device-1',
      platform: 'ios',
      deviceName: 'iPhone',
      deviceModel: 'iPhone17,2',
      osVersion: '18.0',
      appVersion: '1.0',
      buildNumber: '1',
      publicKey: null,
      attestKeyId: 'key-id',
      attestPublicKey: 'attested-public-key',
      attestCounter: 4,
      attested: true,
      registeredAt: now,
      lastActiveAt: now,
    });
    prismaMock.capture.create.mockResolvedValue({
      id: 'cap-ios-attest',
      userId,
      filePath: 'captures/user-1/cap-ios-attest.jpg',
      fileHash: hash,
      fileSize: jpegBuf.length,
      mimeType: 'image/jpeg',
      capturedAt: now,
      uploadedAt: now,
      verified: false,
      verificationStatus: 'FAILED',
      latitude: null,
      longitude: null,
      deviceId: 'device-ios',
      device: null,
    });
    prismaMock.verificationLog.createMany.mockResolvedValue({ count: 1 });

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token')
      .attach('file', jpegBuf, {
        filename: 'test.jpg',
        contentType: 'image/jpeg',
      })
      .field('metadata', JSON.stringify({
        captured_at: now.toISOString(),
        client_hash: hash,
        device_id: 'ios-device-1',
        app_attest_assertion: 'assertion',
      }))
      .field('attestation_payload', attestationPayload);

    expect(res.status).toBe(201);
    expect(verifyAssertionMock).toHaveBeenCalledWith(
      'assertion',
      Buffer.from(attestationPayload, 'utf8'),
      'attested-public-key',
      expect.any(String),
      3,
    );
  });

  it('rejects mp4 uploads from ios devices', async () => {
    mockAuthenticatedUser();
    const mp4Buf = makeMp4Buffer();
    const hash = hashBuffer(mp4Buf);
    config.videoUploadEnabled = true;

    prismaMock.device.findFirst.mockResolvedValue({
      id: 'device-ios',
      platform: 'ios',
      publicKey: null,
      attested: false,
      attestPublicKey: null,
      attestCounter: 0,
    });

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token')
      .attach('file', mp4Buf, {
        filename: 'test.mp4',
        contentType: 'video/mp4',
      })
      .field('metadata', JSON.stringify({
        client_hash: hash,
        device_id: 'ios-device-1',
      }));

    expect(res.status).toBe(415);
    expect(res.body.error).toContain('ios captures must use one of');
  });

  it('stores android video captures with an mp4 storage path', async () => {
    const { userId } = mockAuthenticatedUser();
    const mp4Buf = makeMp4Buffer();
    const hash = hashBuffer(mp4Buf);
    const now = new Date();

    config.videoUploadEnabled = true;
    prismaMock.device.findFirst.mockResolvedValue({
      id: 'device-android',
      platform: 'android',
      publicKey: null,
      attested: false,
      attestPublicKey: null,
      attestCounter: 0,
    });
    prismaMock.capture.create.mockResolvedValue({
      id: 'cap-android-mp4',
      userId,
      filePath: `captures/${userId}/cap-android-mp4.mp4`,
      fileHash: hash,
      fileSize: mp4Buf.length,
      mimeType: 'video/mp4',
      capturedAt: now,
      uploadedAt: now,
      verified: true,
      verificationStatus: 'VERIFIED',
      latitude: null,
      longitude: null,
      deviceId: 'device-android',
      device: null,
    });
    prismaMock.verificationLog.createMany.mockResolvedValue({ count: 1 });

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token')
      .attach('file', mp4Buf, {
        filename: 'test.mp4',
        contentType: 'video/mp4',
      })
      .field('metadata', JSON.stringify({
        client_hash: hash,
        device_id: 'android-device-1',
      }));

    expect(res.status).toBe(201);
    expect(getCaptureFilePath).toHaveBeenCalledWith(userId, expect.any(String), 'mp4');
  });

  it('rejects videos longer than 30 seconds', async () => {
    mockAuthenticatedUser();
    config.videoUploadEnabled = true;

    const longVideoBuf = makeMp4Buffer();
    longVideoBuf.writeUInt32BE(31_000, longVideoBuf.length - 4);

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token')
      .attach('file', longVideoBuf, {
        filename: 'too-long.mp4',
        contentType: 'video/mp4',
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('30 seconds or shorter');
  });

  it('rejects uploads when the weekly photo quota is exhausted', async () => {
    mockAuthenticatedUser();
    const jpegBuf = makeJpegBuffer();
    prismaMock.capture.findMany.mockResolvedValueOnce(
      Array.from({ length: 20 }, (_, index) => ({
        uploadedAt: new Date(`2026-04-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`),
        durationSeconds: null,
      })),
    );

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token')
      .attach('file', jpegBuf, {
        filename: 'test.jpg',
        contentType: 'image/jpeg',
      });

    expect(res.status).toBe(429);
    expect(res.body.error).toContain("You've already verified 20 photos in the last 7 days");
    expect(res.body.error).toContain('You can verify again on');
    expect(res.body.quota.next_reset_at).toBeTruthy();
    expect(res.body.quota.retry_after_seconds).toBeGreaterThan(0);
  });

  it('returns promptly while blockchain registration continues in the background', async () => {
    const { userId } = mockAuthenticatedUser();
    const jpegBuf = makeJpegBuffer();
    const hash = hashBuffer(jpegBuf);
    const now = new Date();
    const originalEnabled = config.blockchain.enabled;
    const originalBatchEnabled = config.blockchain.batchEnabled;

    config.blockchain.enabled = true;
    config.blockchain.batchEnabled = false;

    try {
      prismaMock.device.findFirst.mockResolvedValue(null);
      prismaMock.capture.create.mockResolvedValue({
        id: 'cap-blockchain-pending',
        userId,
        filePath: 'captures/user-1/cap-blockchain-pending.jpg',
        fileHash: hash,
        fileSize: jpegBuf.length,
        mimeType: 'image/jpeg',
        capturedAt: now,
        uploadedAt: now,
        durationSeconds: null,
        verified: true,
        verificationStatus: 'VERIFIED',
        latitude: null,
        longitude: null,
        deviceId: null,
        device: null,
        blockchainEnabled: true,
        blockchainStatus: 'PENDING',
        blockchainTxHash: null,
        blockchainNetwork: null,
      });
      prismaMock.verificationLog.createMany.mockResolvedValue({ count: 1 });
      prismaMock.capture.update.mockResolvedValue({
        id: 'cap-blockchain-pending',
        blockchainStatus: 'SUBMITTED',
      });

      let resolveRegistration: ((value: { success: boolean; error: string }) => void) | undefined;
      const registrationPromise = new Promise<{ success: boolean; error: string }>((resolve) => {
        resolveRegistration = resolve;
      });
      blockchainServiceMock.registerCapture.mockReturnValueOnce(registrationPromise);

      const res = await request(app)
        .post('/api/v1/captures')
        .set('Authorization', 'Bearer valid-token')
        .attach('file', jpegBuf, {
          filename: 'test.jpg',
          contentType: 'image/jpeg',
        })
        .field('metadata', JSON.stringify({ client_hash: hash }));

      expect(res.status).toBe(201);
      expect(res.body.capture.blockchain_status).toBe('pending');

      await new Promise((resolve) => setImmediate(resolve));
      expect(blockchainServiceMock.registerCapture).toHaveBeenCalledWith(expect.objectContaining({
        captureId: expect.any(String),
        contentHash: hash,
      }));

      resolveRegistration?.({ success: false, error: 'later' });
    } finally {
      config.blockchain.enabled = originalEnabled;
      config.blockchain.batchEnabled = originalBatchEnabled;
    }
  });

  it('verifies android request integrity against attestation_payload when provided', async () => {
    mockAuthenticatedUser();
    const jpegBuf = makeJpegBuffer();
    const hash = hashBuffer(jpegBuf);
    const now = new Date();
    config.playIntegrity.enabled = true;
    const attestationPayload = JSON.stringify({
      captured_at: now.toISOString(),
      client_hash: hash,
      device_id: 'android-device-1',
    });

    prismaMock.device.findFirst.mockResolvedValue({
      id: 'device-android',
      platform: 'android',
      publicKey: null,
      attested: true,
      attestPublicKey: null,
      attestCounter: 0,
    });
    prismaMock.capture.create.mockResolvedValue({
      id: 'cap-android-attest',
      userId: 'user-1',
      filePath: 'captures/user-1/cap-android-attest.jpg',
      fileHash: hash,
      fileSize: jpegBuf.length,
      mimeType: 'image/jpeg',
      capturedAt: now,
      uploadedAt: now,
      verified: false,
      verificationStatus: 'FAILED',
      latitude: null,
      longitude: null,
      deviceId: 'device-android',
      device: null,
    });
    prismaMock.verificationLog.createMany.mockResolvedValue({ count: 1 });

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token')
      .attach('file', jpegBuf, {
        filename: 'test.jpg',
        contentType: 'image/jpeg',
      })
      .field('metadata', JSON.stringify({
        captured_at: now.toISOString(),
        client_hash: hash,
        device_id: 'android-device-1',
        play_integrity_token: 'token',
      }))
      .field('attestation_payload', attestationPayload);

    expect(res.status).toBe(201);
    expect(buildAndroidUploadRequestHashMock).toHaveBeenCalledWith(attestationPayload);
  });

  it('signs verified video uploads with C2PA and preserves the original file for hash-matching downloads', async () => {
    const { userId } = mockAuthenticatedUser();
    const videoBuf = makeMp4Buffer();
    const signedVideoBuf = Buffer.concat([videoBuf, Buffer.from('c2pa')]);
    const hash = hashBuffer(videoBuf);
    const now = new Date('2026-04-02T09:30:00Z');

    config.videoUploadEnabled = true;
    prismaMock.device.findFirst.mockResolvedValue(null);
    prismaMock.capture.create.mockResolvedValue({
      id: 'cap-video',
      userId,
      filePath: 'captures/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/cap-video.mp4',
      fileHash: hash,
      fileSize: videoBuf.length,
      mimeType: 'video/mp4',
      capturedAt: now,
      uploadedAt: now,
      verified: true,
      verificationStatus: 'VERIFIED',
      latitude: null,
      longitude: null,
      deviceId: null,
      device: null,
    });
    prismaMock.verificationLog.createMany.mockResolvedValue({ count: 1 });
    isC2PAEnabledMock.mockReturnValue(true);
    signAssetMock.mockResolvedValue({
      signedBuffer: signedVideoBuf,
      manifestHash: 'manifest-hash-123',
      claimGenerator: 'ProveIT/1.0.0',
      certIssuer: 'ProveIT Dev Cert',
      signedAt: now,
    });

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token')
      .attach('file', videoBuf, {
        filename: 'clip.mp4',
        contentType: 'video/mp4',
      })
      .field('metadata', JSON.stringify({ client_hash: hash }));

    expect(res.status).toBe(201);
    expect(res.body.capture.verified).toBe(true);
    expect(res.body.capture.mime_type).toBe('video/mp4');
    expect(res.body.c2pa.enabled).toBe(true);
    expect(getCaptureFilePath).toHaveBeenCalledWith(userId, expect.any(String), 'mp4');
    expect(signAssetMock).toHaveBeenCalledWith(expect.objectContaining({
      assetBuffer: videoBuf,
      mimeType: 'video/mp4',
      fileHash: hash,
    }));
    const signedPath = uploadFileMock.mock.calls[0]?.[1];
    const originalPath = uploadFileMock.mock.calls[1]?.[1];
    expect(uploadFileMock).toHaveBeenNthCalledWith(
      1,
      signedVideoBuf,
      expect.stringMatching(/^captures\/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee\/.+\.mp4$/),
      'video/mp4',
    );
    expect(uploadFileMock).toHaveBeenNthCalledWith(
      2,
      videoBuf,
      expect.stringMatching(/^captures\/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee\/.+\.original\.mp4$/),
      'video/mp4',
    );
    expect(typeof signedPath).toBe('string');
    expect(typeof originalPath).toBe('string');
    expect(originalPath).toBe((signedPath as string).replace(/\.mp4$/, '.original.mp4'));
    expect(prismaMock.capture.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        mimeType: 'video/mp4',
        c2paEnabled: true,
        c2paManifestHash: 'manifest-hash-123',
        c2paClaimGenerator: 'ProveIT/1.0.0',
        c2paCertIssuer: 'ProveIT Dev Cert',
      }),
    }));
    expect(prismaMock.verificationLog.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.arrayContaining([
        expect.objectContaining({
          checkName: 'c2pa_signing',
          passed: true,
          details: expect.objectContaining({
            manifestHash: 'manifest-hash-123',
            mediaType: 'video/mp4',
          }),
        }),
      ]),
    }));
  });

  it('returns 401 without auth', async () => {
    const res = await request(app)
      .post('/api/v1/captures')
      .attach('file', makeJpegBuffer(), {
        filename: 'test.jpg',
        contentType: 'image/jpeg',
      });

    expect(res.status).toBe(401);
  });
});

// ── GET /api/v1/captures ────────────────────────────────────────

describe('GET /api/v1/captures', () => {
  it('returns paginated captures', async () => {
    const { userId } = mockAuthenticatedUser();
    const now = new Date();

    prismaMock.capture.findMany.mockResolvedValue([
      {
        id: 'cap-1',
        userId,
        filePath: 'captures/u/1.jpg',
        fileHash: 'abc',
        fileSize: 1024,
        mimeType: 'image/jpeg',
        capturedAt: now,
        uploadedAt: now,
        verified: true,
        verificationStatus: 'VERIFIED',
        latitude: null,
        longitude: null,
        deviceId: null,
        device: null,
      },
    ]);
    prismaMock.capture.count.mockResolvedValue(1);

    const res = await request(app)
      .get('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(200);
    expect(res.body.captures).toHaveLength(1);
    expect(res.body.total).toBe(1);
    expect(res.body.has_more).toBe(false);
    expect(res.body.captures[0].trust).toBeDefined();
    expect(res.body.captures[0].trust.level).toBe('browser_hash_only');
  });

  it('returns empty list when no captures', async () => {
    mockAuthenticatedUser();
    prismaMock.capture.findMany.mockResolvedValue([]);
    prismaMock.capture.count.mockResolvedValue(0);

    const res = await request(app)
      .get('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(200);
    expect(res.body.captures).toHaveLength(0);
  });
});

// ── GET /api/v1/captures/:id ────────────────────────────────────

describe('GET /api/v1/captures/:id', () => {
  it('returns a capture by ID', async () => {
    const { userId } = mockAuthenticatedUser();
    const now = new Date();
    const captureId = '11111111-2222-3333-4444-555555555555';

    prismaMock.capture.findFirst.mockResolvedValue({
      id: captureId,
      userId,
      filePath: 'captures/u/1.jpg',
      fileHash: 'abc',
      fileSize: 1024,
      mimeType: 'image/jpeg',
      capturedAt: now,
      uploadedAt: now,
      verified: true,
      verificationStatus: 'VERIFIED',
      latitude: null,
      longitude: null,
      deviceId: null,
      device: null,
    });

    const res = await request(app)
      .get(`/api/v1/captures/${captureId}`)
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(200);
    expect(res.body.capture.id).toBe(captureId);
    expect(res.body.capture.trust).toBeDefined();
  });

  it('returns 400 for invalid UUID', async () => {
    mockAuthenticatedUser();

    const res = await request(app)
      .get('/api/v1/captures/not-a-uuid')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(400);
  });

  it('returns 404 when capture not found', async () => {
    mockAuthenticatedUser();
    prismaMock.capture.findFirst.mockResolvedValue(null);

    const res = await request(app)
      .get('/api/v1/captures/11111111-2222-3333-4444-555555555555')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(404);
  });
});

// ── DELETE /api/v1/captures/:id ─────────────────────────────────

describe('DELETE /api/v1/captures/:id', () => {
  it('returns 400 for invalid UUID', async () => {
    mockAuthenticatedUser();

    const res = await request(app)
      .delete('/api/v1/captures/bad-id')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(400);
  });

  it('returns 404 when capture not found', async () => {
    mockAuthenticatedUser();
    prismaMock.capture.findFirst.mockResolvedValue(null);

    const res = await request(app)
      .delete('/api/v1/captures/11111111-2222-3333-4444-555555555555')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(404);
  });

  it('returns 403 for verified capture', async () => {
    mockAuthenticatedUser();
    prismaMock.capture.findFirst.mockResolvedValue({
      id: '11111111-2222-3333-4444-555555555555',
      verificationStatus: 'VERIFIED',
    });

    const res = await request(app)
      .delete('/api/v1/captures/11111111-2222-3333-4444-555555555555')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(403);
  });

  it('deletes a FAILED capture', async () => {
    mockAuthenticatedUser();
    prismaMock.capture.findFirst.mockResolvedValue({
      id: '11111111-2222-3333-4444-555555555555',
      filePath: 'captures/u/1.jpg',
      verificationStatus: 'FAILED',
    });
    prismaMock.capture.delete.mockResolvedValue({});

    const res = await request(app)
      .delete('/api/v1/captures/11111111-2222-3333-4444-555555555555')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(204);
  });
});
