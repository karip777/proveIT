import path from 'path';
import { test, expect } from '@playwright/test';

const imageFixture = path.resolve(process.cwd(), 'e2e/fixtures/test-image.jpg');
const videoFixture = path.resolve(process.cwd(), 'e2e/fixtures/test-video.mp4');

async function gotoUpload(page: import('@playwright/test').Page, withApiOverride = false) {
  const params = new URLSearchParams({
    supabase_auth_base_override: 'http://127.0.0.1:4217',
  });
  if (withApiOverride) {
    params.set('api_base_url_override', 'https://staging.example.com');
  }
  await page.goto('/app/upload?' + params.toString());
}

async function signIn(page: import('@playwright/test').Page, email: string) {
  await page.fill('#emailInput', email);
  await page.fill('#passwordInput', 'test-password-123');
  await page.click('#signInButton');
  await expect(page.locator('#authStatus')).toContainText('Signed in as');
}

test('supports auth/session persistence and API base override', async ({ page }) => {
  await gotoUpload(page, true);

  await expect(page.locator('#apiBaseUrl')).toHaveValue('https://staging.example.com');

  await page.click('#useCurrentOriginButton');
  await expect(page.locator('#apiBaseUrl')).toHaveValue(/http:\/\/127\.0\.0\.1:4217/);

  await signIn(page, 'session-test@example.com');

  await gotoUpload(page);
  await expect(page.locator('#authStatus')).toContainText('Signed in as session-test@example.com');
});

test('uploads an image and shows trust-tier + verify result', async ({ page }) => {
  await gotoUpload(page);
  await signIn(page, 'image-upload@example.com');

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
  await gotoUpload(page);
  await signIn(page, 'video-upload@example.com');

  await page.setInputFiles('#videoInput', videoFixture);
  await page.click('#uploadButton');

  await expect(page.locator('#uploadStatus')).toContainText('Upload completed.');
  await expect(page.locator('#resultStatus')).toHaveText('PENDING');
  await expect(page.locator('#resultTrust')).toContainText('Browser Upload (Lower Trust Tier)');
});
