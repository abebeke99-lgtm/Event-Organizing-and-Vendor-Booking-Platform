import { expect, test } from '@playwright/test';

const roles = [
  {
    name: 'admin',
    path: '/admin/dashboard',
    admin: true,
    session: {
      id: 'layout-admin',
      name: 'Layout Test Admin',
      role: 'admin',
      permissions: ['*'],
    },
  },
  {
    name: 'customer',
    path: '/customer/dashboard',
    admin: false,
    session: {
      id: 'layout-customer',
      name: 'Layout Test Customer',
      full_name: 'Layout Test Customer',
      role: 'customer',
      permissions: ['*'],
    },
  },
  {
    name: 'provider',
    path: '/provider/dashboard?workspace=events&view=overview',
    admin: false,
    session: {
      id: 'layout-provider',
      name: 'Layout Test Provider',
      full_name: 'Layout Test Provider',
      role: 'provider',
      permissions: ['*'],
      providerCapabilities: { events: true, services: true },
    },
  },
];

const viewports = [
  { width: 1440, height: 900, name: 'desktop' },
  { width: 1280, height: 800, name: 'laptop' },
  { width: 768, height: 640, name: 'tablet' },
  { width: 390, height: 844, name: 'mobile' },
  { width: 360, height: 780, name: 'small mobile' },
];

test('role dashboards keep navigation, layout, and independent scrolling at every viewport', async ({ page }) => {
  test.setTimeout(180_000);
  const diagnostics = { consoleErrors: [], consoleWarnings: [], pageErrors: [], serverErrors: [] };
  const apiCalls = [];
  let activeRole = roles[0];

  await page.addInitScript(() => localStorage.setItem('eventhub-language', 'en'));
  await page.route('http://127.0.0.1:5173/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    apiCalls.push(path);
    if (path === '/api/auth/me') {
      return activeRole.admin
        ? route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ user: activeRole.session }),
        })
        : route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Authentication required.' }),
        });
    }
    if (path === '/api/platform/me') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { user: activeRole.admin ? null : activeRole.session } }),
      });
    }
    const body = path === '/api/admin/events/options'
      ? { data: { organizers: [], categories: [] } }
      : path === '/api/admin/audit-logs/options'
        ? { data: { actions: [], modules: [], canExport: false } }
      : path === '/api/admin/dashboard/overview'
      ? {
        data: {
          period: { from: '2026-01-01', to: '2026-11-29' },
          users: { total: 120, administrators: 2, customers: 80, providers: 38 },
          vendors: { total: 20, verified: 18, pending: 2 },
          events: { total: 24, published: 18, upcoming: 4 },
          bookings: { total: 48, pending: 8, confirmed: 20, completed: 18, cancelled: 2 },
          complaints: { total: 3, open: 1 },
          reviews: { total: 42 },
          revenue: [],
          charts: { registrations: [], bookings: [], revenue: [] },
          recentActivity: [],
          recentBookings: [],
          upcomingEvents: [],
          systemStatus: { database: 'operational' },
        },
        unreadCount: 0,
      }
      : path.endsWith('/overview')
      ? {
        data: {
          totalBookings: 4,
          confirmedBookings: 2,
          upcomingEvents: 1,
          outstandingPayments: 0,
          pendingQuotations: 1,
          unreadMessages: 2,
          unreadNotifications: 1,
          totalUsers: 120,
          totalEvents: 24,
          totalBookingsCount: 48,
          totalRevenue: 12000,
        },
        unreadCount: 0,
      }
      : { data: [], unreadCount: 0, counts: { pending: 0 }, pagination: { page: 1, pageSize: 20, total: 0 } };
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });

  page.on('console', (message) => {
    if (message.type() === 'error' && /Warning: validateDOMNesting/.test(message.text())) {
      diagnostics.consoleWarnings.push(message.text());
    } else if (message.type() === 'error' && !/401 \(Unauthorized\)/.test(message.text())) {
      diagnostics.consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => diagnostics.pageErrors.push(error.message));
  page.on('requestfailed', (request) => diagnostics.pageErrors.push(`${request.url()}: ${request.failure()?.errorText || 'request failed'}`));
  page.on('response', (response) => {
    if (response.status() >= 500) diagnostics.serverErrors.push(`${response.status()} ${response.url()}`);
  });

  for (const role of roles) {
    activeRole = role;
    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(role.path, { waitUntil: 'domcontentloaded' });
    await page.locator('.sidebar').waitFor({ state: 'attached', timeout: 15_000 });
      await expect(page.locator('.sidebar')).toBeVisible();
      await expect(page.locator('.sidebar')).toHaveCount(1);
      await expect(page.locator('.sidebar-flyout')).toHaveCount(0);
      await expect(page.locator('.sidebar-brand')).toContainText('EventHub');
      await expect(page.locator('.sidebar-brand')).toContainText(/DASHBOARD/);
      await expect(page.locator('.sidebar nav .nav-item').first()).toBeVisible();

      const shell = page.locator(role.admin ? '.dashboard-admin-shell' : '.dashboard-role-shell');
      await expect(shell).toBeVisible();
      const accountArea = role.name === 'admin'
        ? page.locator('.admin-sidebar-account')
        : role.name === 'customer'
          ? page.locator('.customer-sidebar-logout')
          : page.locator('.provider-sidebar-account');
      await expect(accountArea).toBeVisible();
      const metrics = await page.evaluate(() => {
        const sidebar = document.querySelector('.sidebar');
        const nav = sidebar?.querySelector('nav');
        const content = document.querySelector('.content');
        const header = document.querySelector('.dashboard-header');
        return {
          viewportWidth: document.documentElement.clientWidth,
          documentWidth: document.documentElement.scrollWidth,
          sidebarWidth: sidebar?.getBoundingClientRect().width ?? 0,
          headerTop: header?.getBoundingClientRect().top ?? -1,
          headerBottom: header?.getBoundingClientRect().bottom ?? -1,
          contentTop: content?.getBoundingClientRect().top ?? -1,
          navOverflow: nav ? getComputedStyle(nav).overflowY : '',
          navClientHeight: nav?.clientHeight ?? 0,
          navScrollHeight: nav?.scrollHeight ?? 0,
          contentOverflow: content ? getComputedStyle(content).overflowY : '',
          contentClientHeight: content?.clientHeight ?? 0,
          contentScrollHeight: content?.scrollHeight ?? 0,
        };
      });
      expect(metrics.documentWidth, `${role.name} ${viewport.name} horizontal page overflow`).toBeLessThanOrEqual(metrics.viewportWidth);
      expect(metrics.navOverflow).toBe('auto');
      expect(metrics.contentOverflow).toBe('auto');
      expect(metrics.headerTop).toBe(0);
      expect(metrics.contentTop).toBeGreaterThanOrEqual(metrics.headerBottom);
      expect(metrics.sidebarWidth).toBeGreaterThan(0);
      if (viewport.width > 760) {
        expect(metrics.sidebarWidth).toBe(270);
        const collapse = page.locator('.sidebar-collapse-toggle').first();
        if (await collapse.count()) {
          const navLinkCount = await page.locator('.sidebar nav .nav-item').count();
          await collapse.click();
          await expect(page.locator('.sidebar nav .nav-item')).toHaveCount(navLinkCount);
          await expect(page.locator('.sidebar-flyout')).toHaveCount(0);
          await expect(page.locator('.sidebar-brand-symbol')).toBeVisible();
          await expect(page.locator('.sidebar-brand-copy')).toBeHidden();
          if (role.admin) {
            const collapsedLabels = page.locator('.sidebar nav .nav-item span:not(.nav-dot)');
            await expect(collapsedLabels).toHaveCount(navLinkCount);
            expect(await collapsedLabels.evaluateAll((labels) => labels.every((label) => getComputedStyle(label).display === 'none'))).toBe(true);
          }
          await collapse.click();
          await expect(page.locator('.sidebar-brand-copy')).toBeVisible();
        }
      } else {
        const toggle = page.locator('.dashboard-sidebar-toggle');
        await toggle.click();
        await expect(page.locator('.sidebar.open')).toBeVisible();
        await expect(page.locator('.mobile-scrim.visible')).toBeVisible();
        await expect(page.locator('.sidebar-brand-copy')).toBeVisible();
        const scrim = page.locator('.mobile-scrim.visible');
        const scrimBounds = await scrim.boundingBox();
        await scrim.click({ position: { x: scrimBounds.width - 5, y: 5 } });
        await expect(page.locator('.sidebar.open')).toHaveCount(0);
        await toggle.click();
        await expect(page.locator('.sidebar.open')).toBeVisible();
        await page.locator('.sidebar nav .nav-item').first().click();
        await expect(page.locator('.sidebar.open')).toHaveCount(0);
        await toggle.click();
        await expect(page.locator('.sidebar.open')).toBeVisible();
      }

      if (role.name === 'provider') {
        const groupToggles = page.locator('.sidebar .nav-group-toggle');
        for (let index = 0; index < await groupToggles.count(); index += 1) {
          const toggle = groupToggles.nth(index);
          if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
        }
      }
      if (viewport.width === 1440) {
        const expectedLinkCounts = { admin: 21, customer: 16, provider: 23 };
        await expect(page.locator('.sidebar nav .nav-item')).toHaveCount(expectedLinkCounts[role.name]);
        if (role.name === 'provider') {
          const providerLinks = [];
          const groups = page.locator('.sidebar .nav-group');
          for (let groupIndex = 0; groupIndex < await groups.count(); groupIndex += 1) {
            const group = groups.nth(groupIndex);
            const items = group.locator('.nav-item');
            for (let itemIndex = 0; itemIndex < await items.count(); itemIndex += 1) {
              providerLinks.push({
                groupIndex,
                itemIndex,
                label: await items.nth(itemIndex).getAttribute('aria-label'),
              });
            }
          }
          for (const target of providerLinks) {
            const group = groups.nth(target.groupIndex);
            const toggle = group.locator('.nav-group-toggle');
            if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
            const navLink = group.locator('.nav-item').nth(target.itemIndex);
            await expect(navLink).toHaveAttribute('aria-label', target.label);
            await navLink.click();
            await expect(navLink).toHaveAttribute('aria-current', 'page');
            await expect(page.locator('.sidebar')).toHaveCount(1);
          }
        } else {
          const navLinks = page.locator('.sidebar nav .nav-item');
          for (let index = 0; index < expectedLinkCounts[role.name]; index += 1) {
            const navLink = navLinks.nth(index);
            const linkLabel = await navLink.getAttribute('aria-label');
            await navLink.click();
            await expect(navLink).toHaveAttribute('aria-current', 'page');
            if (await page.locator('.sidebar').count() !== 1) {
              throw new Error(JSON.stringify({
                role: role.name,
                linkLabel,
                url: page.url(),
                body: (await page.locator('body').innerText()).slice(0, 1000),
                diagnostics,
                apiCalls,
              }));
            }
          }
        }
      }
      const nav = page.locator('.sidebar nav');
      const canScrollNav = await nav.evaluate((element) => element.scrollHeight > element.clientHeight);
      if (canScrollNav) {
        await nav.hover();
        await page.mouse.wheel(0, 500);
        await expect.poll(() => nav.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
      }
      if (viewport.width <= 760) {
        const scrim = page.locator('.mobile-scrim.visible');
        const scrimBounds = await scrim.boundingBox();
        await scrim.click({ position: { x: scrimBounds.width - 5, y: 5 } });
        await expect(page.locator('.sidebar.open')).toHaveCount(0);
      }
      const content = page.locator('.content');
      const canScrollContent = await content.evaluate((element) => element.scrollHeight > element.clientHeight);
      if (canScrollContent) {
        await content.hover();
        await page.mouse.wheel(0, 500);
        await expect.poll(() => content.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
      }
    }
  }

  expect(diagnostics.consoleErrors).toEqual([]);
  expect(diagnostics.pageErrors).toEqual([]);
  expect(diagnostics.serverErrors).toEqual([]);
});

test('customer dashboard fills the viewport, scrolls independently, and toggles its drawer', async ({ page }) => {
  test.setTimeout(60_000);
  const session = {
    id: 'layout-customer',
    name: 'Layout Test Customer',
    full_name: 'Layout Test Customer',
    role: 'customer',
    permissions: ['*'],
  };
  const pageErrors = [];

  await page.addInitScript(() => localStorage.setItem('eventhub-language', 'en'));
  await page.route('http://127.0.0.1:5173/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/me') {
      return route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Authentication required.' }),
      });
    }

    const data = path === '/api/platform/me'
      ? { user: session }
      : path.endsWith('/overview')
        ? {
          totalBookings: 4,
          confirmedBookings: 2,
          upcomingEvents: 1,
          outstandingPayments: 0,
          pendingQuotations: 1,
          unreadMessages: 2,
          unreadNotifications: 1,
        }
        : [];
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data, unreadCount: 0 }),
    });
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));

  const viewports = [
    { width: 1920, height: 1080 },
    { width: 1280, height: 800 },
    { width: 900, height: 800 },
    { width: 768, height: 800 },
    { width: 375, height: 640 },
    { width: 375, height: 420 },
  ];

  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await page.goto('/customer/dashboard', { waitUntil: 'domcontentloaded' });
    const shell = page.locator('.customer-dashboard-shell');
    const sidebar = page.locator('.customer-dashboard-shell .sidebar');
    const nav = sidebar.locator('nav');
    const main = page.locator('.customer-dashboard-shell .main-area');
    const header = page.locator('.customer-dashboard-shell .dashboard-header');
    const content = page.locator('.customer-dashboard-shell .content');

    await expect(shell).toBeVisible();
    await expect(sidebar).toHaveCount(1);
    await expect(nav.locator('.nav-item')).toHaveText([
      'Dashboard',
      'Discover',
      'My Events',
      'Bookings',
      'Payments',
      'My Products',
      'Engagement',
      'Support',
      'Settings',
    ]);
    await expect(nav.locator('.nav-item.active')).toHaveCount(1);
    await expect(nav.locator('.nav-item[aria-current="page"]')).toContainText('Dashboard');
    await expect(nav.locator('.nav-item').nth(5).locator('svg')).toHaveCount(1);
    await expect(header).toBeVisible();
    await expect(content).toBeVisible();
    await expect.poll(() => main.evaluate((element) => element.getBoundingClientRect().left))
      .toBe(viewport.width > 800 ? Math.max(240, Math.min(260, viewport.width * 0.25)) : 0);

    const layout = await page.evaluate(() => {
      const sidebarElement = document.querySelector('.customer-dashboard-shell .sidebar');
      const mainElement = document.querySelector('.customer-dashboard-shell .main-area');
      const headerElement = document.querySelector('.customer-dashboard-shell .dashboard-header');
      const contentElement = document.querySelector('.customer-dashboard-shell .content');
      const bounds = (element) => {
        const rect = element.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height };
      };
      return {
        viewportWidth: document.documentElement.clientWidth,
        viewportHeight: window.innerHeight,
        documentWidth: document.documentElement.scrollWidth,
        sidebar: bounds(sidebarElement),
        main: bounds(mainElement),
        header: bounds(headerElement),
        content: bounds(contentElement),
        navOverflow: getComputedStyle(sidebarElement.querySelector('nav')).overflowY,
        contentOverflow: getComputedStyle(contentElement).overflowY,
        navLabels: [...sidebarElement.querySelectorAll('.nav-item > span:first-of-type')].map((label) => ({
          text: label.textContent,
          whiteSpace: getComputedStyle(label).whiteSpace,
          scrollWidth: label.scrollWidth,
          clientWidth: label.clientWidth,
        })),
        activeColor: getComputedStyle(sidebarElement.querySelector('.nav-item.active')).backgroundImage,
        activeTextColor: getComputedStyle(sidebarElement.querySelector('.nav-item.active')).color,
        activeIconColor: getComputedStyle(sidebarElement.querySelector('.nav-item.active svg')).color,
      };
    });

    expect(layout.documentWidth, `horizontal overflow at ${viewport.width}px`).toBeLessThanOrEqual(layout.viewportWidth);
    expect(layout.sidebar.height).toBe(layout.viewportHeight);
    expect(layout.navOverflow).toBe('auto');
    expect(layout.contentOverflow).toBe('auto');
    expect(layout.main.height).toBe(layout.viewportHeight);
    expect(layout.header.top).toBe(0);
    expect(layout.content.top).toBeGreaterThanOrEqual(layout.header.bottom);
    expect(layout.navLabels).toHaveLength(9);
    expect(layout.navLabels.every(({ whiteSpace }) => whiteSpace === 'nowrap')).toBe(true);
    expect(layout.navLabels.every(({ scrollWidth, clientWidth }) => scrollWidth <= clientWidth)).toBe(true);
    expect(layout.activeColor).toContain('rgb(55, 106, 200)');
    expect(layout.activeTextColor).toBe('rgb(255, 255, 255)');
    expect(layout.activeIconColor).toBe('rgb(255, 255, 255)');

    if (viewport.width > 800) {
      expect(layout.sidebar.width).toBe(Math.max(240, Math.min(260, viewport.width * 0.25)));
      expect(layout.main.left).toBe(layout.sidebar.right);
      expect(layout.main.width).toBe(viewport.width - layout.sidebar.width);
    } else {
      expect(layout.main.left).toBe(0);
      expect(layout.main.width).toBe(viewport.width);
      expect(layout.sidebar.right).toBeLessThanOrEqual(layout.main.left + 1);
    }

    await content.evaluate((element) => {
      const filler = document.createElement('div');
      filler.setAttribute('aria-hidden', 'true');
      filler.style.height = '1500px';
      element.appendChild(filler);
      element.scrollTop = element.scrollHeight;
    });
    const contentScroll = await content.evaluate((element) => ({
      top: element.scrollTop,
      maximum: element.scrollHeight - element.clientHeight,
      headerTop: document.querySelector('.dashboard-header').getBoundingClientRect().top,
    }));
    expect(contentScroll.top).toBeGreaterThan(0);
    expect(contentScroll.top).toBeGreaterThanOrEqual(contentScroll.maximum - 1);
    expect(contentScroll.headerTop).toBe(0);

    if (viewport.width === 375 && viewport.height === 420) {
      const navScroll = await nav.evaluate((element) => {
        const contentElement = document.querySelector('.customer-dashboard-shell .content');
        const contentTop = contentElement.scrollTop;
        const maximum = element.scrollHeight - element.clientHeight;
        element.scrollTop = element.scrollHeight;
        return {
          top: element.scrollTop,
          maximum,
          contentTopBefore: contentTop,
          contentTopAfter: contentElement.scrollTop,
        };
      });
      expect(navScroll.maximum).toBeGreaterThan(0);
      expect(navScroll.top).toBeGreaterThanOrEqual(navScroll.maximum - 1);
      expect(navScroll.contentTopAfter).toBe(navScroll.contentTopBefore);
    }

    if (viewport.width <= 800) {
      const toggle = page.locator('.customer-dashboard-shell .dashboard-sidebar-toggle');
      await expect(toggle).toBeVisible();
      await toggle.click();
      await expect(sidebar).toHaveClass(/open/);
      await expect(page.locator('.mobile-scrim.visible')).toBeVisible();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      const scrim = page.locator('.mobile-scrim.visible');
      const scrimBounds = await scrim.boundingBox();
      await scrim.click({ position: { x: scrimBounds.width - 5, y: 5 } });
      await expect(sidebar).not.toHaveClass(/open/);
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await toggle.click();
      await expect(sidebar).toHaveClass(/open/);
      await page.keyboard.press('Escape');
      await expect(sidebar).not.toHaveClass(/open/);
    }
  }

  expect(pageErrors).toEqual([]);
});
