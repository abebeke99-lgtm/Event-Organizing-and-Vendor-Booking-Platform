import { expect, test } from '@playwright/test';

const providerEmail = process.env.EVENTHUB_BENCHMARK_PROVIDER_EMAIL?.trim();
const providerPassword = process.env.EVENTHUB_BENCHMARK_PROVIDER_PASSWORD;
const customerEmail = process.env.EVENTHUB_BENCHMARK_CUSTOMER_EMAIL?.trim();
const customerPassword = process.env.EVENTHUB_BENCHMARK_CUSTOMER_PASSWORD;
const adminEmail = process.env.EVENTHUB_BENCHMARK_ADMIN_EMAIL?.trim();
const adminPassword = process.env.EVENTHUB_BENCHMARK_ADMIN_PASSWORD;
const missingProviderVariables = [
  !providerEmail && 'EVENTHUB_BENCHMARK_PROVIDER_EMAIL',
  !providerPassword && 'EVENTHUB_BENCHMARK_PROVIDER_PASSWORD',
].filter(Boolean);
const missingCustomerVariables = [
  !customerEmail && 'EVENTHUB_BENCHMARK_CUSTOMER_EMAIL',
  !customerPassword && 'EVENTHUB_BENCHMARK_CUSTOMER_PASSWORD',
].filter(Boolean);
const missingAdminVariables = [
  !adminEmail && 'EVENTHUB_BENCHMARK_ADMIN_EMAIL',
  !adminPassword && 'EVENTHUB_BENCHMARK_ADMIN_PASSWORD',
].filter(Boolean);
const testSecrets = [
  providerEmail,
  providerPassword,
  customerEmail,
  customerPassword,
  adminEmail,
  adminPassword,
].filter(Boolean);

function collectDiagnostics(page) {
  const diagnostics = {
    consoleErrors: [],
    pageErrors: [],
    requestFailures: [],
    abortedRequests: [],
    serverErrors: [],
    apiResponses: [],
  };
  const redact = (value) => [providerEmail, providerPassword]
    .concat(testSecrets)
    .filter(Boolean)
    .reduce((text, secret) => text.split(secret).join('[redacted]'), String(value));

  page.on('console', (message) => {
    if (message.type() === 'error') diagnostics.consoleErrors.push(redact(message.text()));
  });
  page.on('pageerror', (error) => diagnostics.pageErrors.push(redact(error.message)));
  page.on('requestfailed', (request) => {
    const failure = request.failure()?.errorText || 'request failed';
    const entry = `${request.method()} ${new URL(request.url()).pathname}: ${failure}`;
    if (failure === 'net::ERR_ABORTED') diagnostics.abortedRequests.push(entry);
    else diagnostics.requestFailures.push(entry);
  });
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.pathname.startsWith('/api/')) {
      diagnostics.apiResponses.push(`${response.status()} ${url.pathname}`);
    }
    if (response.status() >= 500) {
      diagnostics.serverErrors.push(`${response.status()} ${url.pathname}`);
    }
  });

  return diagnostics;
}

async function attachDiagnostics(diagnostics) {
  console.log(`Browser diagnostics: ${JSON.stringify(diagnostics)}`);
  await test.info().attach('browser-diagnostics.json', {
    body: Buffer.from(JSON.stringify(diagnostics, null, 2)),
    contentType: 'application/json',
  });
}

function isApiResponse(response, path, method) {
  const url = new URL(response.url());
  return url.pathname === `/api${path}` && response.request().method() === method;
}

async function assertResponsiveProfileDropdown(page) {
  for (const width of [1280, 900, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.locator('.dashboard-profile-trigger').click();
    const menu = page.locator('.dashboard-profile-popover');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Profile' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Settings' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Logout' })).toBeVisible();
    await expect(menu.locator('.dashboard-profile-menu-header small')).toBeVisible();

    const triggerBox = await page.locator('.dashboard-profile-trigger').boundingBox();
    const menuBox = await menu.boundingBox();
    const avatarBox = await menu.locator('.dashboard-profile-menu-avatar').boundingBox();
    expect(avatarBox.width).toBeLessThanOrEqual(44);
    expect(menuBox.width).toBeLessThanOrEqual(340);
    expect(menuBox.x).toBeGreaterThanOrEqual(0);
    expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(width);
    expect(menuBox.y).toBeGreaterThanOrEqual(triggerBox.y + triggerBox.height);
    expect(menuBox.y - (triggerBox.y + triggerBox.height)).toBeLessThanOrEqual(12);
    const overflow = await menu.evaluate((element) => element.scrollWidth > element.clientWidth);
    expect(overflow).toBeFalsy();

    await page.keyboard.press('Escape');
    await expect(menu).not.toBeVisible();
  }

  async function assertCleanDashboardHeader(page) {
    await expect(page.locator('.dashboard-header .language-picker')).toHaveCount(0);
    await expect(page.locator('.dashboard-header .theme-toggle')).toBeVisible();
    await expect(page.locator('.dashboard-header .notification-toggle')).toBeVisible();
    await expect(page.locator('.dashboard-header .dashboard-profile-trigger')).toBeVisible();
    await expect(page.locator('.dashboard-header .dashboard-profile-copy strong')).toBeVisible();
    await expect(page.locator('.dashboard-header .dashboard-profile-copy small')).toBeVisible();
  }
  await page.setViewportSize({ width: 1280, height: 844 });
}

test('Edge opens the login page and redirects unauthenticated dashboard access', async ({ page }) => {
  const diagnostics = collectDiagnostics(page);
  try {
    const health = await page.request.get('/api/health');
    expect(health.ok()).toBeTruthy();
    const adminSession = await page.request.get('/api/auth/me');
    const platformSession = await page.request.get('/api/platform/me');
    expect(adminSession.status()).toBe(200);
    expect(await adminSession.json()).toEqual({ user: null });
    expect(platformSession.status()).toBe(401);

    await page.goto('/admin/login');
    await expect(page.locator('#login-email')).toBeVisible();
    expect(diagnostics.apiResponses.some((entry) => entry.includes('/api/auth/me')
      || entry.includes('/api/platform/me'))).toBe(false);

    const beforeProviderRoute = diagnostics.apiResponses.length;
    await page.goto('/provider/dashboard');
    await expect(page.locator('#login-email')).toBeVisible();
    await expect(page).toHaveURL(/\/login(?:\?|$)/);
    await expect(page.locator('.login-form')).toBeVisible();
    const providerRouteResponses = diagnostics.apiResponses.slice(beforeProviderRoute);
    expect(providerRouteResponses.some((entry) => entry.includes('/api/platform/me'))).toBe(true);
    expect(providerRouteResponses.some((entry) => entry.includes('/api/auth/me'))).toBe(false);

    const beforeAdminRoute = diagnostics.apiResponses.length;
    for (const path of ['/api/vendor/services', '/api/platform/organizer/events', '/api/admin/users']) {
      const response = await page.request.get(path);
      diagnostics.apiResponses.push(`${response.status()} ${path}`);
      expect(response.status(), `Unauthenticated request to ${path}`).toBe(401);
    }

    await page.goto('/admin/dashboard');
    await expect(page).toHaveURL(/\/admin\/login(?:\?|$)/);
    await expect(page.locator('#login-email')).toBeVisible();
    const adminRouteResponses = diagnostics.apiResponses.slice(beforeAdminRoute);
    expect(adminRouteResponses.some((entry) => entry.includes('/api/auth/me'))).toBe(true);
    expect(adminRouteResponses.some((entry) => entry.includes('/api/platform/me'))).toBe(false);

    expect(diagnostics.pageErrors).toEqual([]);
    expect(diagnostics.serverErrors).toEqual([]);
  } finally {
    await attachDiagnostics(diagnostics);
  }
});

test('Provider authenticates, retains the session, and logs out', async ({ page, context }) => {
  test.skip(
    missingProviderVariables.length > 0,
    `Configure dedicated test-only variables: ${missingProviderVariables.join(', ')}`,
  );
  const diagnostics = collectDiagnostics(page);

  await page.goto('/login');
  const loginResponsePromise = page.waitForResponse(
    (response) => isApiResponse(response, '/platform/login', 'POST'),
  );

  await page.locator('#login-email').fill(providerEmail);
  await page.locator('#login-password').fill(providerPassword);
  await page.locator('.login-button').click();

  const loginResponse = await loginResponsePromise;
  expect(loginResponse.ok()).toBeTruthy();
  const loginBody = await loginResponse.json();
  const loginUser = loginBody?.user ?? loginBody?.data?.user;
  expect(loginUser?.role).toBe('provider');

  await expect(page).toHaveURL(/\/provider\/dashboard(?:\/|$|\?)/, { timeout: 15_000 });
  await expect(page.locator('.provider-dashboard-shell')).toBeVisible();
  await assertCleanDashboardHeader(page);
  await assertResponsiveProfileDropdown(page);

  const sessionResponse = await page.request.get('/api/platform/me');
  expect(sessionResponse.ok()).toBeTruthy();
  const sessionBody = await sessionResponse.json();
  const sessionUser = sessionBody?.data?.user ?? sessionBody?.user;
  expect(sessionUser?.id).toBeTruthy();
  expect(sessionUser?.role).toBe('provider');
  expect((await context.cookies()).some((cookie) => cookie.name === 'platform_session')).toBeTruthy();

  for (const [capability, path] of [
    ['services', '/api/vendor/services'],
    ['events', '/api/platform/events/mine'],
    ['events', '/api/platform/organizer/overview'],
  ]) {
    const response = await page.request.get(path);
    diagnostics.apiResponses.push(`${response.status()} ${path}`);
    expect(
      response.status(),
      `Provider ${capability} API should reflect the authenticated session capability`,
    ).toBe(sessionUser.providerCapabilities?.[capability] ? 200 : 403);
  }

  const refreshSessionPromise = page.waitForResponse(
    (response) => isApiResponse(response, '/platform/me', 'GET') && response.ok(),
  );
  await page.reload();
  const refreshSession = await refreshSessionPromise;
  expect(refreshSession.ok()).toBeTruthy();
  await expect(page.locator('.provider-dashboard-shell')).toBeVisible();

  const directSessionPromise = page.waitForResponse(
    (response) => isApiResponse(response, '/platform/me', 'GET') && response.ok(),
  );
  await page.goto('/provider/dashboard');
  expect((await directSessionPromise).ok()).toBeTruthy();
  await expect(page.locator('.provider-dashboard-shell')).toBeVisible();
  await expect(page.locator('.provider-dashboard-shell .sidebar .nav-item')).toHaveCount(7);
  await expect(page.locator('.provider-dashboard-shell .provider-sidebar-logout')).toHaveCount(0);
  await expect(page.locator('.provider-overview-stat')).toHaveCount(5);
  await expect(page.getByRole('heading', { name: 'Event Performance' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Recent Bookings' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Recent Announcements' })).toBeVisible();

  const moduleSearch = page.getByRole('searchbox', { name: 'Search provider modules' });
  await moduleSearch.fill('Overview');
  await moduleSearch.press('Enter');
  await expect(page).toHaveURL(/workspace=(events|services)&view=overview/);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(moduleSearch).toBeVisible();
  const sidebarToggle = page.locator('.provider-dashboard-shell .dashboard-sidebar-toggle');
  await sidebarToggle.click();
  await expect(page.locator('.provider-dashboard-shell .sidebar')).toHaveClass(/open/);
  await expect(sidebarToggle).toHaveAttribute('aria-expanded', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await sidebarToggle.click();
  await expect(page.locator('.provider-dashboard-shell .sidebar')).not.toHaveClass(/open/);
  await page.setViewportSize({ width: 1280, height: 900 });

  const adminApiResponse = await page.request.get('/api/admin/users');
  diagnostics.apiResponses.push(`${adminApiResponse.status()} /api/admin/users`);
  expect(adminApiResponse.status()).toBe(403);
  await page.goto('/admin/dashboard');
  await expect(page).toHaveURL(/\/admin\/login(?:\?|$)/);
  await page.goto('/provider/dashboard');
  await expect(page.locator('.provider-dashboard-shell')).toBeVisible();

  const logoutResponsePromise = page.waitForResponse(
    (response) => isApiResponse(response, '/platform/logout', 'POST'),
  );
  await page.locator('.dashboard-profile-trigger').click();
  await page.locator('.dashboard-profile-menu-logout').click();
  await expect(page.getByRole('dialog', { name: 'Confirm Logout' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog', { name: 'Confirm Logout' })).not.toBeVisible();
  await page.locator('.dashboard-profile-trigger').click();
  await page.locator('.dashboard-profile-menu-logout').click();
  await page.getByRole('button', { name: 'Yes, Logout' }).click();
  expect((await logoutResponsePromise).ok()).toBeTruthy();
  await expect(page.locator('#login-email')).toBeVisible();
  expect((await context.cookies()).some((cookie) => cookie.name === 'platform_session')).toBe(false);

  const unauthenticatedSessionPromise = page.waitForResponse(
    (response) => isApiResponse(response, '/platform/me', 'GET'),
  );
  await page.goto('/provider/dashboard');
  const unauthenticatedSession = await unauthenticatedSessionPromise;
  expect(unauthenticatedSession.status()).toBe(401);
  expect((await page.request.get('/api/vendor/services')).status()).toBe(401);
  await expect(page).toHaveURL(/\/login(?:\?|$)/);

  await attachDiagnostics(diagnostics);
  expect(diagnostics.pageErrors).toEqual([]);
  expect(diagnostics.serverErrors).toEqual([]);
});

test('Customer authenticates, retains the session, and cannot access Provider or Admin resources', async ({ page, context }) => {
  test.skip(
    missingCustomerVariables.length > 0,
    `Configure dedicated test-only variables: ${missingCustomerVariables.join(', ')}`,
  );
  const diagnostics = collectDiagnostics(page);

  await page.goto('/login');
  const loginResponsePromise = page.waitForResponse(
    (response) => isApiResponse(response, '/platform/login', 'POST'),
  );
  await page.locator('#login-email').fill(customerEmail);
  await page.locator('#login-password').fill(customerPassword);
  await page.locator('.login-button').click();

  const loginResponse = await loginResponsePromise;
  expect(loginResponse.ok()).toBeTruthy();
  const loginBody = await loginResponse.json();
  const loginUser = loginBody?.user ?? loginBody?.data?.user;
  expect(loginUser?.role).toBe('customer');
  await expect(page).toHaveURL(/\/customer\/dashboard(?:\/|$|\?)/, { timeout: 15_000 });
  await expect(page.locator('.customer-dashboard-shell')).toBeVisible();
  await assertCleanDashboardHeader(page);
  await assertResponsiveProfileDropdown(page);

  const sessionResponse = await page.request.get('/api/platform/me');
  expect(sessionResponse.ok()).toBeTruthy();
  const sessionBody = await sessionResponse.json();
  const sessionUser = sessionBody?.data?.user ?? sessionBody?.user;
  expect(String(sessionUser?.id)).toBe(String(loginUser.id));
  expect(sessionUser?.role).toBe('customer');
  expect((await context.cookies()).some((cookie) => cookie.name === 'platform_session')).toBeTruthy();

  const refreshSessionPromise = page.waitForResponse(
    (response) => isApiResponse(response, '/platform/me', 'GET') && response.ok(),
  );
  await page.reload();
  expect((await refreshSessionPromise).ok()).toBeTruthy();
  await expect(page.locator('.customer-dashboard-shell')).toBeVisible();

  const providerApi = await page.request.get('/api/vendor/services');
  const adminApi = await page.request.get('/api/admin/users');
  diagnostics.apiResponses.push(`${providerApi.status()} /api/vendor/services`);
  diagnostics.apiResponses.push(`${adminApi.status()} /api/admin/users`);
  expect(providerApi.status()).toBe(403);
  expect(adminApi.status()).toBe(403);

  await page.goto('/provider/dashboard');
  await expect(page.locator('.danger-card')).toBeVisible();
  await page.goto('/customer/dashboard');
  await expect(page.locator('.customer-dashboard-shell')).toBeVisible();

  const logoutResponsePromise = page.waitForResponse(
    (response) => isApiResponse(response, '/platform/logout', 'POST'),
  );
  await page.locator('.dashboard-profile-trigger').click();
  await page.locator('.dashboard-profile-menu-logout').click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Confirm Logout' })).not.toBeVisible();
  await page.locator('.dashboard-profile-trigger').click();
  await page.locator('.dashboard-profile-menu-logout').click();
  await page.getByRole('button', { name: 'Yes, Logout' }).click();
  expect((await logoutResponsePromise).ok()).toBeTruthy();
  await expect(page.locator('#login-email')).toBeVisible();
  expect((await context.cookies()).some((cookie) => cookie.name === 'platform_session')).toBe(false);
  expect((await page.request.get('/api/vendor/services')).status()).toBe(401);

  await attachDiagnostics(diagnostics);
  expect(diagnostics.pageErrors).toEqual([]);
  expect(diagnostics.serverErrors).toEqual([]);
});

test('Admin authenticates, retains the session, and logs out', async ({ page, context }) => {
  test.skip(
    missingAdminVariables.length > 0,
    `Configure dedicated test-only variables: ${missingAdminVariables.join(', ')}`,
  );
  const diagnostics = collectDiagnostics(page);

  await page.goto('/admin/login');
  const loginResponsePromise = page.waitForResponse(
    (response) => isApiResponse(response, '/auth/login', 'POST'),
  );
  await page.locator('#login-email').fill(adminEmail);
  await page.locator('#login-password').fill(adminPassword);
  await page.locator('.login-button').click();

  const loginResponse = await loginResponsePromise;
  expect(loginResponse.ok()).toBeTruthy();
  const loginBody = await loginResponse.json();
  expect(loginBody?.user?.role).toBe('admin');
  await expect(page).toHaveURL(/\/admin\/dashboard(?:\/|$|\?)/, { timeout: 15_000 });
  await expect(page.locator('.admin-dashboard-sidebar')).toBeVisible();
  await assertCleanDashboardHeader(page);
  await assertResponsiveProfileDropdown(page);

  const sessionResponse = await page.request.get('/api/auth/me');
  expect(sessionResponse.ok()).toBeTruthy();
  const sessionBody = await sessionResponse.json();
  expect(String(sessionBody?.user?.id)).toBe(String(loginBody.user.id));
  expect(sessionBody?.user?.role).toBe('admin');
  expect((await context.cookies()).some((cookie) => cookie.name === 'admin_session')).toBeTruthy();

  const refreshSessionPromise = page.waitForResponse(
    (response) => isApiResponse(response, '/auth/me', 'GET') && response.ok(),
  );
  await page.reload();
  expect((await refreshSessionPromise).ok()).toBeTruthy();
  await expect(page.locator('.admin-dashboard-sidebar')).toBeVisible();

  const logoutResponsePromise = page.waitForResponse(
    (response) => isApiResponse(response, '/auth/logout', 'POST'),
  );
  await page.locator('.dashboard-profile-trigger').click();
  await page.locator('.dashboard-profile-menu-logout').click();
  await page.locator('.logout-modal-backdrop').click({ position: { x: 5, y: 5 } });
  await expect(page.getByRole('dialog', { name: 'Confirm Logout' })).not.toBeVisible();
  await page.locator('.dashboard-profile-trigger').click();
  await page.locator('.dashboard-profile-menu-logout').click();
  await page.getByRole('button', { name: 'Yes, Logout' }).click();
  expect((await logoutResponsePromise).ok()).toBeTruthy();
  await expect(page.locator('#login-email')).toBeVisible();
  expect((await context.cookies()).some((cookie) => cookie.name === 'admin_session')).toBe(false);
  expect((await page.request.get('/api/admin/users')).status()).toBe(401);
  await page.goto('/admin/dashboard');
  await expect(page).toHaveURL(/\/admin\/login(?:\?|$)/);

  await attachDiagnostics(diagnostics);
  expect(diagnostics.pageErrors).toEqual([]);
  expect(diagnostics.serverErrors).toEqual([]);
});
