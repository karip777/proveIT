import express from 'express';
import multer from 'multer';
import { websiteRouter } from '../src/routes/website';

interface MockCapture {
  id: string;
  mimeType: string;
  verificationStatus: 'pending';
  trust: {
    level: 'browser_unattested';
    label: 'Browser Upload (Lower Trust Tier)';
    description: 'Uploaded via browser without native device attestation guarantees.';
    equivalent_to_native: false;
  };
  message: string;
}

const app = express();
const upload = multer({ storage: multer.memoryStorage() });

const captures = new Map<string, MockCapture>();
let counter = 0;

app.use((_, res, next) => {
  res.locals.cspNonce = 'e2e-test-nonce';
  next();
});

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

app.post('/api/v1/captures', upload.single('file'), (req, res) => {
  const authHeader = req.header('authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing bearer token' });
    return;
  }

  if (!req.file) {
    res.status(400).json({ error: 'No file provided' });
    return;
  }

  counter += 1;
  const captureId = `mock-capture-${counter}`;
  const trust = {
    level: 'browser_unattested' as const,
    label: 'Browser Upload (Lower Trust Tier)' as const,
    description: 'Uploaded via browser without native device attestation guarantees.' as const,
    equivalent_to_native: false as const,
  };

  const capture: MockCapture = {
    id: captureId,
    mimeType: req.file.mimetype || 'application/octet-stream',
    verificationStatus: 'pending',
    trust,
    message: 'Upload successful, verification pending (no valid signature)',
  };

  captures.set(captureId, capture);

  res.status(201).json({
    capture: {
      id: capture.id,
      verification_status: capture.verificationStatus,
      mime_type: capture.mimeType,
    },
    verification_result: {
      passed: false,
      checks: [
        { name: 'hash_integrity', passed: true },
        { name: 'device_signature', passed: false },
      ],
    },
    trust,
    message: capture.message,
  });
});

app.get('/api/v1/verify/:id', (req, res) => {
  const capture = captures.get(req.params.id);
  if (!capture) {
    res.status(404).json({ error: 'Capture not found' });
    return;
  }

  res.json({
    id: capture.id,
    verification_status: capture.verificationStatus,
    trust: capture.trust,
  });
});

app.get('/verify/:id', (req, res) => {
  const capture = captures.get(req.params.id);
  if (!capture) {
    res.status(404).send('<h1>Capture not found</h1>');
    return;
  }

  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Mock Verify</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #0a0a0a; color: #fff; margin: 0; }
    .wrap { max-width: 560px; margin: 48px auto; background: #171717; border: 1px solid #262626; border-radius: 12px; padding: 18px; }
    .line { margin: 10px 0; color: #a3a3a3; }
    .value { color: #fff; font-weight: 700; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1 style="margin-top:0;">Verification Result</h1>
    <div class="line">Status: <span id="verify-status" class="value">${capture.verificationStatus.toUpperCase()}</span></div>
    <div class="line">Trust Tier: <span id="verify-trust" class="value">${capture.trust.label}</span></div>
  </div>
</body>
</html>`);
});

app.use('/', websiteRouter);

const port = Number(process.env.E2E_PORT || 4217);
app.listen(port, '127.0.0.1', () => {
  console.log(`Webapp E2E mock server running on http://127.0.0.1:${port}`);
});
