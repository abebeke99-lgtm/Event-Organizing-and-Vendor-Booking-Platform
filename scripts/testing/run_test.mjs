import { test, expect } from '@playwright/test';
import { chromium } from 'chromium';

// Test that the provider can authenticate and access the dashboard
test('Provider login and dashboard access', async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  
  // Navigate to login page
  await page.goto('/login');
  
  // Login with provider credentials
  await page.fill('#login-email', 'provider-test.eventhub.test');
  await page.fill('#login-password', 'ProviderPass12345678');
  await page.click('.login-button');
  
  // Wait for dashboard
  await expect(page).toHaveURL(/\\/provider\\/dashboard/);
  await expect(page.locator('.provider-dashboard-shell')).toBeVisible();
  
  // Check session
  const sessionResponse = await page.request.get('/api/platform/me');
  expect(sessionResponse.ok()).toBeTruthy();
  const sessionBody = await sessionResponse.json();
  expect(sessionBody.data.user.role).toBe('provider');
  
  await browser.close();
  
  console.log('Provider login test passed!');
});