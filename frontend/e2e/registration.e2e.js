import { expect, test } from '@playwright/test';

const viewports = [
  { width: 1440, height: 900, name: 'desktop' },
  { width: 1280, height: 800, name: 'laptop' },
  { width: 768, height: 900, name: 'tablet' },
  { width: 390, height: 844, name: 'mobile' },
  { width: 360, height: 780, name: 'small mobile' },
];

test('registration is responsive and completes the email verification workflow', async ({ page }) => {
  const consoleErrors = [];
  const pageErrors = [];
  const registrationRequests = [];
  let activeRole = null;

  await page.addInitScript(() => localStorage.setItem('eventhub-language', 'en'));
  await page.route('http://127.0.0.1:5173/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me' || url.pathname === '/api/platform/me') {
      return route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Authentication required.' }),
      });
    }
    if (url.pathname === '/api/platform/availability') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          platformName: 'EventHub',
          platformLocale: 'en',
          publicRegistrationEnabled: true,
        }),
      });
    }
    if (url.pathname === '/api/platform/register') {
      registrationRequests.push(await route.request().postDataJSON());
      activeRole = registrationRequests.at(-1).accountType;
      return route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ data: { verificationRequired: true, email: 'new-user@example.test' } }),
      });
    }
    if (url.pathname === '/api/platform/account/verification/verify') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            user: {
              id: 64,
              name: 'New User',
              full_name: 'New User',
              email: 'new-user@example.test',
              role: activeRole,
            },
          },
        }),
      });
    }
    if (url.pathname === '/api/platform/account/verification/resend') {
      return route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'If this account requires verification, a code has been sent.' }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [], unreadCount: 0 }),
    });
  });
  page.on('console', (message) => {
    if (message.type() === 'error' && !/401 \(Unauthorized\)/.test(message.text())) {
      consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/register', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.registration-card')).toBeVisible();
  for (const viewport of viewports) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const bounds = await page.evaluate(() => {
      const card = document.querySelector('.registration-card').getBoundingClientRect();
      return {
        viewportWidth: document.documentElement.clientWidth,
        documentWidth: document.documentElement.scrollWidth,
        cardLeft: card.left,
        cardRight: card.right,
      };
    });
    expect(bounds.documentWidth, `${viewport.name} horizontal overflow`).toBeLessThanOrEqual(bounds.viewportWidth);
    expect(bounds.cardLeft, `${viewport.name} card left edge`).toBeGreaterThanOrEqual(0);
    expect(bounds.cardRight, `${viewport.name} card right edge`).toBeLessThanOrEqual(bounds.viewportWidth);
  }

  const languageSelector = page.locator('.auth-layout-language select');
  await languageSelector.selectOption('am');
  await expect(page.locator('.registration-heading .registration-eyebrow')).not.toHaveText('JOIN EVENTHUB');
  await expect(page.locator('label[for="registration-terms"]')).toHaveText('በውሎች እና ሁኔታዎች እስማማለሁ።');
  await languageSelector.selectOption('en');

  const password = page.getByRole('textbox', { name: 'Password', exact: true });
  const passwordStrengthRule = page.locator('[data-testid="password-strength-indicator"]');
  const passwordRequirements = page.locator('[data-testid="password-requirements"]');
  await password.fill('a');
  await expect(passwordRequirements).toHaveClass(/text-gray-600/);
  await password.fill('Abcd1234');
  await expect(passwordRequirements).toHaveClass(/text-emerald-700/);
  await page.getByRole('button', { name: 'Show password' }).first().click();
  await expect(password).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Hide password' }).first().click();
  await expect(password).toHaveAttribute('type', 'password');

  await page.locator('label[for="registration-role-provider"]').click();
  await page.getByLabel('Email Address').fill('new-user@example.test');
  await page.getByLabel('Phone Number').fill('0986481999');
  await password.fill('StrongPass123!');
  const confirmPassword = page.getByRole('textbox', { name: 'Confirm password', exact: true });
  await confirmPassword.fill('StrongPass123');
  await confirmPassword.blur();
  await expect(page.getByText('Passwords do not match.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Register Now' })).toBeDisabled();
  await expect(page.locator('.email-verification-panel')).toHaveCount(0);
  await confirmPassword.fill('StrongPass123!');
  await page.getByLabel('I agree to the Terms and Conditions.').check();
  await page.getByRole('button', { name: 'Register Now' }).click();

  await expect(page.locator('.email-verification-panel')).toBeVisible();
  await expect(page.getByRole('status')).toContainText('A verification code was sent');
  expect(registrationRequests).toHaveLength(1);
  expect(registrationRequests[0].accountType).toBe('provider');
  expect(registrationRequests[0].acceptedTerms).toBe(true);
  expect(registrationRequests[0]).not.toHaveProperty('confirmPassword');
  await expect(page.getByRole('button', { name: /Resend in 60s/ })).toBeDisabled();
  await page.getByLabel('Verification code').fill('123456');
  await page.getByRole('button', { name: 'Verify and continue' }).click();
  await expect(page).toHaveURL(/\/provider\/dashboard/);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
