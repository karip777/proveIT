import path from 'path';
import { test, expect, devices } from '@playwright/test';

test.use({
  ...devices['Pixel 5'],
});

const imageFixture = path.resolve(process.cwd(), '.tmp/e2e-fixtures/test-image.jpg');
const videoFixture = path.resolve(process.cwd(), '.tmp/e2e-fixtures/test-video.mp4');

async function gotoUpload(page: import('@playwright/test').Page, apiOverride?: string) {
  const params = new URLSearchParams();
  if (apiOverride) {
    params.set('api_base_url_override', apiOverride);
  }
  await page.goto('/app/upload' + (params.toString() ? ('?' + params.toString()) : ''));
}

async function startAnonymous(page: import('@playwright/test').Page) {
  await page.click('#continueAnonButton');
  await expect(page.locator('#authStatus')).toContainText('Anonymous session ready.');
}

async function signIn(page: import('@playwright/test').Page, email: string) {
  await page.click('#toggleAuthButton');
  await page.fill('#emailInput', email);
  await page.fill('#passwordInput', 'test-password-123');
  await page.click('#signInButton');
  await expect(page.locator('#authStatus')).toContainText('Signed in as');
}

test('supports anonymous session persistence', async ({ page }) => {
  await gotoUpload(page, 'http://127.0.0.1:4217');
  await expect(page.locator('#apiBaseUrl')).toHaveCount(0);
  await startAnonymous(page);
  await gotoUpload(page);
  await expect(page.locator('#authStatus')).toContainText('Anonymous session ready.');
});

test('uploads an image anonymously and shows trust-tier + verify result', async ({ page }) => {
  await gotoUpload(page);
  await startAnonymous(page);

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

test('supports sign-in flow and video upload', async ({ page }) => {
  await gotoUpload(page);
  await signIn(page, 'video-upload@example.com');

  await page.setInputFiles('#videoInput', videoFixture);
  await page.click('#uploadButton');

  await expect(page.locator('#uploadStatus')).toContainText('Upload completed.');
  await expect(page.locator('#resultStatus')).toHaveText('PENDING');
  await expect(page.locator('#resultTrust')).toContainText('Browser Upload (Lower Trust Tier)');
});
