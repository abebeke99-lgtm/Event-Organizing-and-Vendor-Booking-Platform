import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { DEFAULT_SYSTEM_SETTINGS } from '../../backend/src/lib/systemSettings.js';

const evidenceDirectory = join(tmpdir(), 'eventhub-contact-page-evidence');
const viewports = [
  { width: 1440, height: 900, name: 'wide-desktop' },
  { width: 1280, height: 900, name: 'desktop' },
  { width: 768, height: 900, name: 'tablet' },
  { width: 390, height: 844, name: 'mobile' },
  { width: 360, height: 800, name: 'small-mobile' },
];
const roles = [
  { name: 'visitor', role: null, permissions: [] },
];

const configuredContact = {
  address: '10 Test Avenue, Addis Ababa',
  email: 'bekelea906@gmail.com',
  hours: 'Monday to Friday, 9:00–17:00',
  officeLatitude: 9.03,
  officeLongitude: 38.74,
  officeName: 'EventHub Test Office',
  phone: '+251986481821',
  socials: [{ label: 'Instagram', url: 'https://example.test/eventhub' }],
};

function contactSettings(configured) {
  return {
    address: configured ? configuredContact.address : '',
    email: configuredContact.email,
    hours: configured ? configuredContact.hours : '',
    officeLatitude: configured ? configuredContact.officeLatitude : null,
    officeLongitude: configured ? configuredContact.officeLongitude : null,
    officeName: configured ? configuredContact.officeName : '',
    phone: configuredContact.phone,
    socials: configured ? configuredContact.socials : [],
  };
}

test('Contact page responsive role and office-state matrix', async ({ page }) => {
  test.setTimeout(180_000);
  const diagnostics = { consoleErrors: [], pageErrors: [], serverErrors: [], httpErrors: [] };
  const searchRequests = [];
  const routeRequests = [];
  await page.route('http://127.0.0.1:5173/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (['/api/auth/me', '/api/platform/me', '/api/contact', '/api/platform/notifications', '/api/admin/notifications', '/api/platform/availability'].includes(path)) {
      return route.fallback();
    }
    const data = path.endsWith('/overview') ? { unreadNotifications: 0 } : [];
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(path.endsWith('/overview')
        ? { data }
        : { data, unreadCount: 0 }),
    });
  });
  let socketConnected = false;
  await page.route('**/socket.io/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'POST') {
      return route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' });
    }
    if (!url.searchParams.has('sid')) {
      return route.fulfill({
        status: 200,
        contentType: 'text/plain',
        body: '0{"sid":"contact-e2e","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}',
      });
    }
    if (!socketConnected) {
      socketConnected = true;
      return route.fulfill({ status: 200, contentType: 'text/plain', body: '40{"sid":"contact-e2e"}' });
    }
    return route.fulfill({ status: 200, contentType: 'text/plain', body: '6' });
  });
  page.on('console', (message) => {
    if (message.type() === 'error' && !/401 \(Unauthorized\)/.test(message.text())) {
      diagnostics.consoleErrors.push({ text: message.text(), url: message.location().url });
    }
  });
  page.on('pageerror', (error) => diagnostics.pageErrors.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400) {
      diagnostics.httpErrors.push(`${response.status()} ${new URL(response.url()).pathname}`);
    }
    if (response.status() >= 500) diagnostics.serverErrors.push(`${response.status()} ${new URL(response.url()).pathname}`);
  });

  let activeRole = roles[0];
  let officeConfigured = false;
  let submittedContact = null;
  await mkdir(evidenceDirectory, { recursive: true });
  await page.route('**/api/auth/me', async (route) => {
    if (activeRole.role === 'admin') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            id: `e2e-${activeRole.name}`,
            name: 'Contact E2E Admin',
            role: 'admin',
            permissions: activeRole.permissions,
          },
        }),
      });
    }
    return route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Authentication required.' }),
    });
  });
  await page.route('**/api/platform/me', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      data: {
        user: activeRole.role && activeRole.role !== 'admin'
          ? { id: `e2e-${activeRole.name}`, name: 'Contact E2E User', role: activeRole.role }
          : null,
      },
    }),
  }));
  await page.route('**/api/contact/locations/search**', async (route) => {
    const query = new URL(route.request().url()).searchParams.get('q') || '';
    searchRequests.push(query);
    const results = query === 'Gondar'
      ? [{
        name: 'Gondar',
        address: 'Gondar, Amhara, Ethiopia',
        latitude: 12.6,
        longitude: 37.47,
        zoom: 11,
        type: 'city',
      }]
      : query === 'Bole Road'
        ? [{
          name: 'Bole Road',
          address: 'Bole Road, Addis Ababa, Ethiopia',
          latitude: 8.99,
          longitude: 38.78,
          zoom: 15,
          type: 'road',
        }]
        : [];
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: { results } }),
    });
  });
  await page.route('**/api/contact/directions/route', async (route) => {
    const request = route.request().postDataJSON();
    routeRequests.push(request);
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: {
          route: {
            distanceMeters: 12_500,
            durationSeconds: 1_800,
            coordinates: [
              [request.origin.latitude, request.origin.longitude],
              [configuredContact.officeLatitude, configuredContact.officeLongitude],
            ],
          },
        },
      }),
    });
  });
  await page.route('**/api/contact', async (route) => {
    if (route.request().method() === 'POST') {
      submittedContact = route.request().postDataJSON();
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            reference: 'EH-CONTACT-E2E',
            status: 'new',
            email: { administrator: 'sent', customer: 'sent' },
          },
        }),
      });
    }

    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: { contact: contactSettings(officeConfigured), faq: [] },
      }),
    });
  });
  await page.route('**/api/platform/notifications', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ data: [], unreadCount: 0 }),
  }));
  await page.route('**/api/admin/notifications**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ data: [], unreadCount: 0 }),
  }));
  await page.route('**/api/platform/availability', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ data: { platformName: 'EventHub', platformLocale: 'en' } }),
  }));
  await page.route('**/api/contact/location', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      success: true,
      data: officeConfigured ? {
        office_name: configuredContact.officeName,
        office_latitude: configuredContact.officeLatitude,
        office_longitude: configuredContact.officeLongitude,
        support_address: configuredContact.address,
      } : null,
    }),
  }));

  for (const role of roles) {
    activeRole = role;
    const roleViewports = role.name === 'visitor' ? viewports : [viewports[0]];
    for (const viewport of roleViewports) {
      for (const configured of [false, true]) {
        officeConfigured = configured;
        socketConnected = false;
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.goto(`/contact?e2e=${role.name}-${configured}-${viewport.width}`);
        await expect(page.locator('.contact-page')).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Contact Details', exact: true })).toBeVisible();

        const configureLink = page.getByRole('link', { name: 'Configure office location' });
        if (!configured && role.name === 'admin-with-settings') {
          await expect(configureLink).toBeVisible();
        } else {
          await expect(configureLink).toHaveCount(0);
        }

        const mapCanvas = page.locator('.google-office-map-canvas').first();
        await expect(mapCanvas).toBeVisible();
        await expect(mapCanvas).toHaveClass(/leaflet-container/);
        if (role.name === 'visitor' && viewport.width === 1440) {
          await expect(mapCanvas.locator('.leaflet-tile-loaded').first()).toBeVisible({ timeout: 15_000 });
        }
        await expect(mapCanvas.locator('.leaflet-control-attribution a[href="https://www.openstreetmap.org/copyright"]')).toHaveAttribute(
          'href',
          'https://www.openstreetmap.org/copyright',
        );
        const attribution = mapCanvas.locator('.leaflet-control-attribution');
        await expect(attribution).toContainText('Leaflet');
        await expect(attribution).toContainText('OpenStreetMap contributors');
        const mapBounds = await page.locator('.google-office-map').first().boundingBox();
        const attributionBounds = await attribution.boundingBox();
        const zoomBounds = await mapCanvas.locator('.leaflet-control-zoom').boundingBox();
        const searchBounds = await page.locator('.google-office-map-search').first().boundingBox();
        const mapRight = mapBounds.x + mapBounds.width;
        const mapBottom = mapBounds.y + mapBounds.height;
        const attributionRight = attributionBounds.x + attributionBounds.width;
        const attributionBottom = attributionBounds.y + attributionBounds.height;
        const zoomRight = zoomBounds.x + zoomBounds.width;
        const searchBottom = searchBounds.y + searchBounds.height;
        expect(attributionBounds.x).toBeGreaterThanOrEqual(mapBounds.x);
        expect(mapRight - attributionRight).toBeGreaterThanOrEqual(0);
        expect(mapRight - attributionRight).toBeLessThanOrEqual(12);
        expect(mapBottom - attributionBottom).toBeGreaterThanOrEqual(0);
        expect(mapBottom - attributionBottom).toBeLessThanOrEqual(12);
        expect(attributionBounds.x).toBeGreaterThanOrEqual(zoomRight);
        expect(attributionBounds.y).toBeGreaterThanOrEqual(searchBottom);
        await expect(mapCanvas.locator('.leaflet-control-zoom-in')).toBeVisible();
        await expect(mapCanvas.locator('.leaflet-control-zoom-out')).toBeVisible();
        await mapCanvas.locator('.leaflet-control-zoom-in').click();
        await mapCanvas.locator('.leaflet-control-zoom-out').click();
        if (configured) {
          const officeMarker = mapCanvas.locator('.leaflet-marker-icon').first();
          await expect(officeMarker).toHaveCount(1);
          await expect(officeMarker).toHaveAttribute('title', /.+/);
          await expect(page.getByRole('button', { name: 'View Full Map' })).toBeEnabled();
          const fullscreenBounds = await page.getByRole('button', { name: 'View Full Map' }).boundingBox();
          expect(attributionBounds.y).toBeGreaterThanOrEqual(fullscreenBounds.y + fullscreenBounds.height);
          const directions = page.getByRole('link', { name: 'Get Directions' });
          await expect(directions).toHaveAttribute('target', '_blank');
          await expect(directions).toHaveAttribute('rel', 'noopener noreferrer');
          await expect(directions).toHaveAttribute('href', /destination=9\.03%2C38\.74/);
          await expect(page.locator('.contact-location-office-bar')).toContainText(configuredContact.officeName);
          await expect(page.locator('.contact-location-office-bar')).toContainText(configuredContact.address);
          await expect(page.locator('.contact-location-status-chip')).toHaveCount(0);
          if (role.name === 'visitor' && viewport.width === 1280) {
            await page.getByRole('button', { name: 'View Full Map' }).click();
            await expect(page.getByRole('dialog', { name: 'View Full Map' })).toBeVisible();
            const closeMapButton = page.getByRole('button', { name: 'Close Map', exact: true });
            await expect(closeMapButton).toBeVisible();
            await closeMapButton.click();
            await expect(page.getByRole('dialog', { name: 'View Full Map' })).toHaveCount(0);
          }
          if (role.name === 'visitor' && viewport.width === 1280) {
            await page.getByRole('searchbox', { name: 'Search the map' }).fill('Bole Road');
            await page.getByRole('button', { name: 'Search', exact: true }).click();
            await page.getByRole('list', { name: 'Location search results' }).getByRole('button', { name: /Bole Road/ }).click();
            await expect(mapCanvas.locator('.eventhub-search-marker')).toHaveCount(1);
            await expect(mapCanvas.locator('.leaflet-marker-icon')).toHaveCount(2);
            await expect(page.getByRole('link', { name: 'Get Directions' })).toHaveAttribute('href', /destination=9\.03%2C38\.74/);
          }
          if (role.name === 'visitor' && viewport.width === 1280) {
            const originSearch = page.getByRole('searchbox', { name: 'Starting location' });
            const searchCountBeforeEmpty = searchRequests.length;
            await page.getByRole('button', { name: 'Search start' }).click();
            await expect(page.locator('.contact-directions-panel'))
              .toContainText('Enter at least two characters to search.');
            expect(searchRequests).toHaveLength(searchCountBeforeEmpty);

            await originSearch.fill('Nonexistent start 9843');
            await page.getByRole('button', { name: 'Search start' }).click();
            await expect(page.locator('.contact-directions-panel'))
              .toContainText('No matching starting location was found.');

            await originSearch.fill('Bole Road');
            await originSearch.press('Enter');
            await page.locator('.contact-directions-origin-results')
              .getByRole('button', { name: /Bole Road/ }).click();

            const modeSelect = page.getByRole('combobox', { name: 'Travel mode' });
            for (const mode of ['driving', 'walking', 'cycling']) {
              await modeSelect.selectOption(mode);
              await page.getByRole('button', { name: 'Calculate route' }).click();
              await expect(page.locator('.eventhub-route-line')).toBeVisible();
              await expect(page.locator('.contact-route-summary')).toContainText('12.5 km');
              await expect(page.locator('.contact-route-summary')).toContainText('30 min');
              expect(routeRequests.at(-1)).toMatchObject({
                origin: { latitude: 8.99, longitude: 38.78 },
                mode,
              });
            }
            const externalDirections = page.getByRole('link', { name: 'Open directions in Google Maps' });
            const externalUrl = new URL(await externalDirections.getAttribute('href'));
            expect(externalUrl.searchParams.get('origin')).toBe('8.99,38.78');
            expect(externalUrl.searchParams.get('destination')).toBe('9.03,38.74');
            expect(externalUrl.searchParams.get('travelmode')).toBe('bicycling');
          }
          const contactDetails = page.locator('.contact-details-panel');
          await expect(contactDetails.getByText(configuredContact.address)).toBeVisible();
          await expect(contactDetails.getByText(configuredContact.email)).toBeVisible();
          await expect(contactDetails.getByText(configuredContact.phone)).toBeVisible();
          await expect(contactDetails.getByRole('link', { name: configuredContact.email }))
            .toHaveAttribute('href', 'mailto:bekelea906@gmail.com');
          await expect(contactDetails.getByRole('link', { name: configuredContact.phone }))
            .toHaveAttribute('href', 'tel:+251986481821');
          await expect(contactDetails.getByText(configuredContact.hours)).toBeVisible();
          await expect(contactDetails.getByRole('link', { name: 'Instagram' })).toBeVisible();
          await expect(contactDetails.locator('.contact-detail-item')).toHaveCount(4);
        } else {
          await expect(mapCanvas.locator('.leaflet-marker-icon')).toHaveCount(0);
          await expect(page.locator('.contact-location-office-bar')).toHaveCount(0);
          await expect(page.getByText('EventHub Office', { exact: true })).toHaveCount(0);
          await expect(page.getByText('Location not set', { exact: true })).toHaveCount(0);
          await expect(page.getByText('Office location is not configured yet.', { exact: true })).toHaveCount(0);
          await expect(page.getByText('The office location has not been configured yet.', { exact: true })).toHaveCount(0);
          await expect(page.getByRole('button', { name: 'View Full Map' })).toHaveCount(0);
          await expect(page.getByRole('link', { name: 'Get Directions' })).toHaveCount(0);
          await expect(page.locator('.contact-directions-panel')).toHaveCount(0);
          const contactDetails = page.locator('.contact-details-panel');
          await expect(contactDetails.getByRole('link', { name: configuredContact.email }))
            .toHaveAttribute('href', 'mailto:bekelea906@gmail.com');
          await expect(contactDetails.getByRole('link', { name: configuredContact.phone }))
            .toHaveAttribute('href', 'tel:+251986481821');
          await expect(contactDetails.getByText('No contact details yet')).toHaveCount(0);
          const mapBox = await page.locator('.google-office-map').first().boundingBox();
          expect(mapBox.height).toBeGreaterThanOrEqual(160);
        }

        const formFieldNames = await page.locator('.contact-form input, .contact-form textarea, .contact-form select')
          .evaluateAll((fields) => fields.map((field) => field.name));
        expect(formFieldNames).toEqual(['full_name', 'email', 'phone', 'message']);
        await expect(page.locator('.contact-form [name="subject"]')).toHaveCount(0);
        const nameBox = await page.locator('.contact-form [name="full_name"]').boundingBox();
        const emailBox = await page.locator('.contact-form [name="email"]').boundingBox();
        const phoneBox = await page.locator('.contact-form [name="phone"]').boundingBox();
        if (viewport.width > 560) {
          expect(Math.abs(nameBox.y - emailBox.y)).toBeLessThanOrEqual(1);
          expect(phoneBox.y).toBeGreaterThan(nameBox.y);
        } else {
          expect(emailBox.y).toBeGreaterThan(nameBox.y);
          expect(phoneBox.y).toBeGreaterThan(emailBox.y);
        }

        const horizontalOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        );
        expect(horizontalOverflow, `${role.name}, configured=${configured}, width=${viewport.width}`).toBe(false);
        if (viewport.width <= 560) {
          const details = await page.locator('.contact-details-panel').boundingBox();
          const form = await page.locator('.contact-form-panel').boundingBox();
          expect(form.y).toBeGreaterThanOrEqual(details.y + details.height);
        } else {
          const details = await page.locator('.contact-details-panel').boundingBox();
          const form = await page.locator('.contact-form-panel').boundingBox();
          expect(Math.abs(details.height - form.height)).toBeLessThanOrEqual(1);
        }

        if (role.name === 'visitor' && !configured && viewport.width === 390) {
          searchRequests.length = 0;
          await page.getByRole('button', { name: 'Search', exact: true }).click();
          await expect(page.getByRole('alert')).toContainText('Enter a location to search.');
          expect(searchRequests).toEqual([]);
          await page.getByRole('searchbox', { name: 'Search the map' }).fill('Gondar');
          await page.getByRole('button', { name: 'Search', exact: true }).click();
          await page.getByRole('list', { name: 'Location search results' }).getByRole('button', { name: /Gondar/ }).click();
          await expect(page.locator('.eventhub-search-marker')).toHaveCount(1);
          await page.getByRole('searchbox', { name: 'Search the map' }).fill('Nonexistent place 9843');
          await page.getByRole('button', { name: 'Search', exact: true }).click();
          await expect(page.locator('#contact-map-search-message')).toContainText('No matching location was found.');
          expect(searchRequests).toEqual(['Gondar', 'Nonexistent place 9843']);

          await page.locator('[name="full_name"]').fill('Ada Lovelace');
          await page.locator('[name="email"]').fill('ada@example.test');
          await page.locator('[name="phone"]').fill('+251 911 000 000');
          await page.locator('[name="message"]').fill('Please help me with my event booking.');
          await page.getByRole('button', { name: 'Send Message' }).click();
          await expect(page.getByText(/successfully/i)).toBeVisible();
          expect(Object.keys(submittedContact).sort()).toEqual(['email', 'full_name', 'message', 'phone']);
          expect(submittedContact.email).toBe('ada@example.test');
        }

        if (role.name === 'visitor' && [1440, 1280, 768, 390, 360].includes(viewport.width)) {
          const screenshotName = `contact-${configured ? 'configured' : 'unconfigured'}-${viewport.name}.png`;
          const screenshot = await page.screenshot({ fullPage: true });
          await writeFile(join(evidenceDirectory, screenshotName), screenshot);
          await test.info().attach(screenshotName, { body: screenshot, contentType: 'image/png' });
        }
      }
    }
  }

  activeRole = roles[0];
  officeConfigured = false;
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/contact?e2e=amharic');
  await expect(page.getByRole('combobox', { name: 'Change language' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Change language' }).selectOption('am');
  await expect(page.getByRole('searchbox', { name: 'በካርታው ላይ ይፈልጉ' })).toHaveAttribute('placeholder', 'ቦታ ይፈልጉ...');
  await expect(page.locator('.contact-location-office-bar')).toHaveCount(0);
  await expect(page.getByText('የቢሮ አድራሻ ገና አልተዋቀረም', { exact: true })).toHaveCount(0);
  const localizedContactDetails = page.locator('.contact-details-panel');
  await expect(localizedContactDetails.getByRole('link', { name: configuredContact.email }))
    .toHaveAttribute('href', 'mailto:bekelea906@gmail.com');
  await expect(localizedContactDetails.getByRole('link', { name: configuredContact.phone }))
    .toHaveAttribute('href', 'tel:+251986481821');
  await expect(page.locator('.contact-form')).toBeVisible();

  officeConfigured = true;
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/contact?e2e=amharic-configured');
  await expect(page.getByRole('combobox', { name: 'ቋንቋ ቀይር' })).toHaveValue('am');
  await expect(page.getByRole('searchbox', { name: 'የመነሻ ቦታ' }))
    .toHaveAttribute('placeholder', 'የመነሻ ቦታ ይፈልጉ...');
  await expect(page.getByRole('combobox', { name: 'የጉዞ ዘዴ' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'መንገድ አስላ' })).toBeVisible();

  expect(diagnostics.consoleErrors).toEqual([]);
  expect(diagnostics.pageErrors).toEqual([]);
  expect(diagnostics.serverErrors).toEqual([]);
  await test.info().attach('contact-browser-diagnostics.json', {
    body: Buffer.from(JSON.stringify(diagnostics, null, 2)),
    contentType: 'application/json',
  });
});

test('administrator can save validated office coordinates and Contact uses the saved destination', async ({ page }) => {
  let settings = { ...DEFAULT_SYSTEM_SETTINGS };
  let officeConfigured = false;
  await page.addInitScript(() => localStorage.setItem('eventhub-platform-session', '1'));
  await page.route('http://127.0.0.1:5173/api/**', async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());

    if (pathname === '/api/auth/me') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            id: 'e2e-office-admin',
            name: 'Office Settings Admin',
            email: 'office-admin@example.test',
            role: 'admin',
            status: 'active',
            roles: ['Admin'],
            permissions: ['dashboard.view', 'system.settings.manage'],
          },
        }),
      });
    }
    if (pathname === '/api/auth/login' && request.method() === 'POST') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            id: 'e2e-office-admin',
            name: 'Office Settings Admin',
            email: 'office-admin@example.test',
            role: 'admin',
          },
        }),
      });
    }
    if (pathname === '/api/platform/me') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { user: null } }),
      });
    }
    if (pathname === '/api/contact' && request.method() === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { contact: contactSettings(officeConfigured), faq: [] } }),
      });
    }
    if (pathname === '/api/contact/location') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: officeConfigured ? {
            office_name: 'EventHub Office',
            office_latitude: settings.office_latitude,
            office_longitude: settings.office_longitude,
            support_address: settings.support_address,
          } : null,
        }),
      });
    }
    if (pathname === '/api/admin/settings' && request.method() === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, settings, configuration: {} }),
      });
    }
    if (pathname === '/api/admin/settings' && request.method() === 'PATCH') {
      const patch = request.postDataJSON();
      settings = { ...settings, ...patch };
      delete settings.confirmConsequential;
      officeConfigured = Number.isFinite(settings.office_latitude) && Number.isFinite(settings.office_longitude);
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: settings }),
      });
    }
    if (pathname === '/api/platform/availability') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { platformName: 'EventHub', platformLocale: 'en' } }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: [], unreadCount: 0 }),
    });
  });

  await page.goto('/contact?e2e=admin-office-settings');
  const configureLink = page.getByRole('link', { name: 'Configure office location' });
  if (!(await configureLink.isVisible().catch(() => false))) {
    await page.goto('/admin/login');
    const loginEmail = page.locator('#login-email');
    if (await loginEmail.isVisible().catch(() => false)) {
      await loginEmail.fill('office-admin@example.test');
      await page.locator('#login-password').fill('StrongPass123!');
      await page.locator('.login-button').click();
    }
    await expect(page).toHaveURL(/\/admin\/dashboard(?:\/|$|\?)/);
    await page.evaluate(() => {
      window.history.pushState({}, '', '/contact?e2e=admin-office-settings');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
  }
  const resolvedConfigureLink = page.getByRole('link', { name: 'Configure office location' });
  await expect(resolvedConfigureLink).toBeVisible();
  await resolvedConfigureLink.click();
  await expect(page).toHaveURL(/\/admin\/settings#office-location/);
  await expect(page.locator('#office-location')).toBeVisible();
  await expect(page.locator('.office-location-saved-status')).toContainText('Office location not configured');

  await page.getByLabel('Office address').fill('10 Test Avenue, Addis Ababa');
  await page.getByRole('button', { name: 'Save office location' }).click();
  await expect(page.locator('#office-latitude-error')).toContainText('Enter both coordinates');

  await page.getByLabel('Latitude').fill('91');
  await page.getByLabel('Longitude').fill('38.74');
  await page.getByRole('button', { name: 'Save office location' }).click();
  await expect(page.locator('#office-latitude-error')).toContainText('between -90 and 90');
  expect(officeConfigured).toBe(false);

  await page.getByLabel('Latitude').fill(String(configuredContact.officeLatitude));
  await page.getByRole('button', { name: 'Save office location' }).click();
  await expect(page.locator('.office-location-saved-status')).toContainText('Office location configured');
  await expect(page.locator('.office-location-current-values dd').nth(0)).toHaveText('10 Test Avenue, Addis Ababa');
  await expect(page.locator('.office-location-current-values dd').nth(1)).toHaveText(String(configuredContact.officeLatitude));
  await expect(page.locator('.office-location-current-values dd').nth(2)).toHaveText(String(configuredContact.officeLongitude));
  expect(officeConfigured).toBe(true);

  await page.goto('/contact?e2e=admin-office-saved');
  await expect(page.locator('.contact-location-office-bar')).toContainText('10 Test Avenue, Addis Ababa');
  await expect(page.locator('.contact-location-office-bar')).not.toContainText('EventHub Office');
  await expect(page.locator('.google-office-map-canvas .leaflet-marker-icon')).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Get Directions' })).toHaveAttribute('href', /destination=9\.03%2C38\.74/);
  await expect(page.locator('.contact-directions-panel')).toBeVisible();
});
