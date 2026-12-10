import { expect, test } from '@playwright/test';

const roles = [
  {
    name: 'admin',
    path: '/admin/dashboard',
    admin: true,
    session: {
      id: 'sidebar-test-admin',
      name: 'Sidebar Test Admin',
      role: 'admin',
      isAdministrator: true,
      permissions: ['*'],
    },
  },
  {
    name: 'provider',
    path: '/provider/dashboard?workspace=events&view=overview',
    admin: false,
    session: {
      id: 'sidebar-test-provider',
      name: 'Sidebar Test Provider',
      role: 'provider',
      permissions: ['*'],
      providerCapabilities: { events: true, services: true },
    },
  },
  {
    name: 'customer',
    path: '/customer/dashboard',
    admin: false,
    session: {
      id: 'sidebar-test-customer',
      name: 'Sidebar Test Customer',
      role: 'customer',
      permissions: ['*'],
    },
  },
];

const viewports = [
  { width: 1440, height: 900, name: 'desktop' },
  { width: 768, height: 800, name: 'tablet' },
  { width: 390, height: 844, name: 'mobile' },
];

test('all role dashboards use the blue sidebar theme responsively', async ({ page }) => {
  for (const role of roles) {
    const rolePage = await page.context().newPage();
    await rolePage.addInitScript(() => {
      localStorage.setItem('eventhub-language', 'en');
      localStorage.removeItem('eventhub-platform-session');
    });
    await rolePage.route('http://127.0.0.1:5173/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/auth/me') {
        return route.fulfill({
          status: role.admin ? 200 : 401,
          contentType: 'application/json',
          body: JSON.stringify(role.admin
            ? { user: role.session }
            : { error: 'Authentication required.' }),
        });
      }
      if (path === '/api/platform/me') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { user: role.admin ? null : role.session } }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], unreadCount: 0 }),
      });
    });

    for (const viewport of viewports) {
      await rolePage.setViewportSize({ width: viewport.width, height: viewport.height });
      await rolePage.goto(role.path, { waitUntil: 'domcontentloaded' });
      const sidebar = rolePage.locator('.sidebar');
      await expect(sidebar, `${role.name} ${viewport.name}`).toHaveCount(1);

      if (viewport.width <= (role.name === 'customer' ? 800 : 760)) {
        await rolePage.locator('.dashboard-sidebar-toggle').click();
        await expect(rolePage.locator('.sidebar.open')).toBeVisible();
      } else {
        await expect(sidebar).toBeVisible();
      }

      const style = await rolePage.evaluate(() => {
        const sidebarElement = document.querySelector('.sidebar');
        const activeItem = sidebarElement.querySelector('.nav-item.active');
        const activeIcon = activeItem.querySelector('svg');
        return {
          sidebarBackground: getComputedStyle(sidebarElement).backgroundImage,
          navText: getComputedStyle(sidebarElement.querySelector('.nav-item:not(.active)')).color,
          activeBackground: getComputedStyle(activeItem).backgroundColor,
          activeText: getComputedStyle(activeItem).color,
          activeIcon: getComputedStyle(activeIcon).color,
          pageBackground: getComputedStyle(document.querySelector('.main-area')).backgroundColor,
        };
      });

      expect(style.sidebarBackground).toContain('linear-gradient');
      expect(style.navText).toBe('rgb(255, 255, 255)');
      expect(style.activeBackground).toBe('rgb(255, 255, 255)');
      expect(style.activeText).toBe('rgb(11, 78, 117)');
      expect(style.activeIcon).toBe('rgb(11, 78, 117)');
      expect(style.pageBackground).toBe('rgb(247, 249, 252)');
    }
    await rolePage.close();
  }
});
