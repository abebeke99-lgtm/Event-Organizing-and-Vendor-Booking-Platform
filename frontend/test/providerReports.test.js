import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const page = await readFile(new URL('../src/ProviderReports.jsx', import.meta.url), 'utf8');
const styles = await readFile(new URL('../src/providerReports.css', import.meta.url), 'utf8');
const app = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const api = await readFile(new URL('../../backend/src/routes/postgresProviderDashboard.js', import.meta.url), 'utf8');

test('provider reports exposes the requested sections, date ranges, filters, and exports', () => {
  for (const label of [
    'Event Reports',
    'Service Reports',
    'Booking Reports',
    'Customer Reports',
    'Financial Reports',
    'Product & Business Reports',
    'Event performance',
    'Monthly booking trend',
    'Customer growth',
    'Revenue analytics',
    'Booking status distribution',
    'Recent business activity',
  ]) {
    assert.ok(page.includes(label), `Expected report page to contain ${label}`);
  }
  for (const preset of ['Today', 'Yesterday', 'Last 7 Days', 'Last 30 Days', 'This Month', 'Last Month', 'This Year', 'Custom Date Range']) {
    assert.ok(page.includes(preset), `Expected date range preset ${preset}`);
  }
  assert.match(page, /eventCategory/);
  assert.match(page, /eventStatus/);
  assert.match(page, /serviceCategoryId/);
  assert.match(page, /bookingStatus/);
  assert.match(page, /paymentStatus/);
  assert.match(page, /customerId/);
  assert.match(page, /productId/);
  assert.match(page, /vendorId/);
  assert.match(page, /Export CSV/);
  assert.match(page, /Export Excel/);
  assert.match(page, /Export PDF/);
  assert.match(page, /Print Report/);
  assert.match(page, /import\('exceljs'\)/);
});

test('provider reports uses authorized server aggregates and privacy-safe exports', () => {
  assert.match(page, /\/provider\/dashboard\/reports/);
  assert.match(page, /Customer names and contact details are excluded/);
  assert.match(page, /customer contact or payment-reference data/);
  assert.match(page, /commissionsConfigured/);
  assert.match(page, /payoutsConfigured/);
  assert.match(page, /async function loadExportReport/);
  assert.match(page, /rows\.push\(\.\.\.\(response\.data\.details\?\.rows \|\| \[\]\)\)/);
  assert.match(page, /Customer', 'Bookings', 'Last booking'/);
  assert.match(api, /requirePermission\('dashboard\.reports'\)/);
  assert.match(api, /vp\.user_id = \$1/);
  assert.match(api, /e\.organizer_id = \$1/);
  assert.match(api, /r\.status = 'succeeded'/);
});

test('provider report links render one unified module with responsive and print layouts', () => {
  assert.match(app, /const ProviderReports = React\.lazy/);
  assert.match(app, /: view === 'reports'\s*\n\s*\? <ProviderReports/);
  assert.match(styles, /@media \(max-width: 760px\)/);
  assert.match(styles, /@media \(max-width: 560px\)/);
  assert.match(styles, /@media print/);
});
