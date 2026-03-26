import path from 'path';
import { test, expect } from '@playwright/test';

const imageFixture = path.resolve(process.cwd(), 'e2e/fixtures/test-image.jpg');
const videoFixture = path.resolve(process.cwd(), 'e2e/fixtures/test-video.mp4');

test('supports auth/session persistence and API base override', async ({ page }) => {
  await page.goto('/app/upload?api_base_url_override=https://staging.example.com');

  await expect(page.locator('#apiBaseUrl')).toHaveValue('https://staging.example.com');

  await page.click('#useCurrentOriginButton');
  await expect(page.locator('#apiBaseUrl')).toHaveValue(/http:\/\/127\.0\.0\.1:4217/);

  await page.fill('#sessionToken', 'test-session-token');
  await page.click('#saveSessionButton');
  await expect(page.locator('#sessionStatus')).toContainText('saved');

  await page.reload();
  await expect(page.locator('#sessionToken')).toHaveValue('test-session-token');
});

test('uploads an image and shows trust-tier + verify result', async ({ page }) => {
  await page.goto('/app/upload');
  await page.fill('#sessionToken', 'image-upload-token');
  await page.click('#saveSessionButton');

  await page.setInputFiles('#imageInput', imageFixture);
  await page.click('#uploadButton');

  await expect(page.locator('#uploadStatus')).toContainText('Upload completed.');
  await expect(page.locator('#resultCard')).toHaveClass(/visible/);
  await expect(page.locator('#resultStatus')).toHaveText('PENDING');
  await expect(page.locator('#resultTrust')).toContainText('Browser Upload (Lower Trust Tier)');

  const verifyUrl = await page.locator('#resultVerifyLink').getAttribute('href');
  expect(verifyUrl).not.toBeNull();

  await page.goto(verifyUrl!);
  await expect(page.locator('#verify-status')).toHaveText('PENDING');
  await expect(page.locator('#verify-trust')).toContainText('Browser Upload (Lower Trust Tier)');
});

test('uploads a video and preserves lower-trust labeling', async ({ page }) => {
  await page.goto('/app/upload');
  await page.fill('#sessionToken', 'video-upload-token');
  await page.click('#saveSessionButton');

  await page.setInputFiles('#videoInput', videoFixture);
  await page.click('#uploadButton');

  await expect(page.locator('#uploadStatus')).toContainText('Upload completed.');
  await expect(page.locator('#resultStatus')).toHaveText('PENDING');
  await expect(page.locator('#resultTrust')).toContainText('Browser Upload (Lower Trust Tier)');
});
