import { expect, test } from '@playwright/test';

test.use({ baseURL: 'http://127.0.0.1:5174' });

test('provider post editor renders responsively and completes preview, draft, and review submission', async ({ page }) => {
  const provider = {
    id: 'visual-provider',
    name: 'Visual Test Provider',
    full_name: 'Visual Test Provider',
    role: 'provider',
    permissions: ['*'],
    providerCapabilities: { events: true, services: true },
  };
  const savedPosts = [];
  const apiCalls = [];
  let nextId = 1;
  await page.addInitScript(() => localStorage.setItem('eventhub-language', 'en'));
  await page.route('http://127.0.0.1:5174/api/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    apiCalls.push({ method: request.method(), path });
    if (path === '/api/auth/me') {
      return route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Authentication required.' }),
      });
    }
    if (path === '/api/platform/me') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { user: provider } }),
      });
    }
    if (path === '/api/provider/posts' && request.method() === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: savedPosts, pagination: { page: 1, total: savedPosts.length } }),
      });
    }
    if (path === '/api/content-categories') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [{ id: 'decor', name: 'Decor' }, { id: 'catering', name: 'Catering' }] }),
      });
    }
    if (path === '/api/provider/posts' && request.method() === 'POST') {
      const post = {
        id: `test-post-${nextId++}`,
        title: 'Seasonal table arrangements',
        description: 'Handcrafted arrangements for special occasions.',
        category: 'Decor',
        postType: 'product',
        price: 250,
        currency: 'ETB',
        visibility: 'public',
        status: 'draft',
        approvalStatus: 'draft',
        promotionStatus: 'none',
        imageUrls: [],
        viewCount: 0,
      };
      savedPosts.unshift(post);
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ data: post }),
      });
    }
    if (/^\/api\/provider\/posts\/[^/]+\/submit$/.test(path) && request.method() === 'POST') {
      const post = savedPosts.find((entry) => path.includes(entry.id));
      post.status = 'draft';
      post.approvalStatus = 'pending';
      return route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ data: post }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [], unreadCount: 0, counts: { pending: 0 } }),
    });
  });

  await page.goto('/provider/new-post', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.provider-post-form')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Create New Post' })).toBeVisible();
  await expect(page.getByText('Unsaved draft')).toBeVisible();
  await expect(page.locator('select[name="category"] option')).toContainText(['Decor', 'Catering']);

  for (const viewport of [
    { width: 1440, height: 900, columns: 2 },
    { width: 768, height: 900, columns: 2 },
    { width: 390, height: 844, columns: 1 },
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    if (viewport.width === 390) await page.waitForTimeout(300);
    const layout = await page.locator('.provider-post-form-grid').evaluate((element) => ({
      columns: getComputedStyle(element).gridTemplateColumns.split(' ').length,
      pageWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      sidebarRight: document.querySelector('.sidebar')?.getBoundingClientRect().right ?? 0,
      mainX: document.querySelector('.main-area')?.getBoundingClientRect().x ?? -1,
    }));
    expect(layout.columns).toBe(viewport.columns);
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.pageWidth);
    if (viewport.width === 390) {
      expect(layout.sidebarRight).toBeLessThanOrEqual(0);
      expect(layout.mainX).toBe(0);
      await page.locator('.dashboard-sidebar-toggle').click();
      await expect(page.locator('.sidebar.open')).toBeVisible();
      await expect(page.locator('.mobile-scrim.visible')).toBeVisible();
      const scrim = page.locator('.mobile-scrim.visible');
      const bounds = await scrim.boundingBox();
      await scrim.click({ position: { x: bounds.width - 5, y: 5 } });
      await expect(page.locator('.sidebar.open')).toHaveCount(0);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.getByRole('button', { name: 'Save as Draft' }).click();
  await expect(page.getByText('Enter a title between 2 and 200 characters.')).toBeVisible();
  expect(apiCalls.some(({ method, path }) => method === 'POST' && path === '/api/provider/posts')).toBe(false);
  await page.locator('input[name="title"]').fill('Seasonal table arrangements');
  await page.locator('select[name="postType"]').selectOption('product');
  await page.locator('textarea[name="description"]').fill('Handcrafted arrangements for special occasions.');
  await page.locator('select[name="category"]').selectOption('Decor');
  await page.locator('input[name="price"]').fill('10000000000');
  await page.getByRole('button', { name: 'Save as Draft' }).click();
  await expect(page.getByText('Enter a valid non-negative price.')).toBeVisible();
  expect(apiCalls.some(({ method, path }) => method === 'POST' && path === '/api/provider/posts')).toBe(false);
  await page.locator('input[name="price"]').fill('250');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/r9sAAAAASUVORK5CYII=', 'base64');
  await page.locator('input[type="file"]').setInputFiles([
    { name: 'arrangement.png', mimeType: 'image/png', buffer: png },
    { name: 'arrangement-detail.png', mimeType: 'image/png', buffer: png },
  ]);
  await expect(page.locator('.provider-post-image-preview')).toHaveCount(2);
  await expect(page.locator('.provider-post-primary-image')).toHaveText('Primary image');
  await page.getByRole('button', { name: 'Move image later 1' }).click();
  await page.getByRole('button', { name: 'Make primary' }).click();
  await expect(page.locator('.provider-post-primary-image')).toHaveCount(1);
  await page.getByRole('button', { name: 'Preview Post' }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('Seasonal table arrangements');
  await expect(page.getByRole('dialog')).toContainText('Visual Test Provider');
  await expect(page.getByRole('dialog')).toContainText('Decor');
  await expect(page.getByRole('dialog')).toContainText('250 ETB');
  await expect(page.getByRole('dialog').locator('.provider-post-preview-images img')).toHaveCount(2);
  await page.getByRole('tab', { name: 'Discover' }).click();
  await expect(page.locator('.provider-post-preview-surface')).toHaveClass(/preview-discover/);
  await page.getByRole('button', { name: 'Return to Form' }).click();

  await page.getByRole('button', { name: 'Save as Draft' }).click();
  await expect(page.locator('.provider-posts-success')).toContainText('Your draft has been saved.');
  await expect(page.locator('.provider-post-card')).toContainText('Draft');
  await expect(page.locator('.provider-post-card')).toContainText('Seasonal table arrangements');
  expect(apiCalls.some(({ method, path }) => method === 'POST' && path === '/api/provider/posts')).toBe(true);

  await page.locator('.provider-posts-heading').getByRole('button', { name: 'New Post' }).click();
  await page.locator('input[name="title"]').fill('Catering service');
  await page.locator('textarea[name="description"]').fill('Custom menus for private events.');
  await page.locator('select[name="category"]').selectOption('Catering');
  await page.getByRole('button', { name: 'Publish Post' }).click();
  await expect(page.locator('.provider-posts-success')).toContainText('Submitted for review.');
  expect(apiCalls.some(({ method, path }) => method === 'POST' && /^\/api\/provider\/posts\/test-post-\d+\/submit$/.test(path))).toBe(true);
});
