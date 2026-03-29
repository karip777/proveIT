import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const outputDir = path.resolve(process.cwd(), '.tmp/e2e-fixtures');
const imagePath = path.join(outputDir, 'test-image.jpg');
const videoPath = path.join(outputDir, 'test-video.mp4');

// Minimal deterministic MP4 fixture for upload-route tests.
const tinyMp4Base64 = 'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMQ==';

async function generateImageFixture() {
  const image = sharp({
    create: {
      width: 32,
      height: 32,
      channels: 3,
      background: { r: 34, g: 197, b: 94 },
    },
  });
  return image.jpeg({ quality: 80 }).toBuffer();
}

async function main() {
  await fs.mkdir(outputDir, { recursive: true });

  const imageBuffer = await generateImageFixture();
  const videoBuffer = Buffer.from(tinyMp4Base64, 'base64');

  await fs.writeFile(imagePath, imageBuffer);
  await fs.writeFile(videoPath, videoBuffer);

  console.log(`Generated E2E fixtures:
- ${imagePath}
- ${videoPath}`);
}

main().catch((error) => {
  console.error('Failed to generate E2E fixtures:', error);
  process.exit(1);
});

