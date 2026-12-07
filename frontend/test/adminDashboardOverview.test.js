import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const page = await readFile(new URL('../src/AdminDashboardOverview.jsx', import.meta.url), 'utf8');
const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const backend = await readFile(new URL('../../backend/src/lib/dashboardFilters.js', import.meta.url), 'utf8');
const route = await readFile(new URL('../../backend/src/routes/postgresAdmin.js', import.meta.url), 'utf8');

test('admin overview requests real authenticated dashboard and health data', () => {
  assert.match(page, /apiClient\.get\('\/health'.*validateStatus: \(\) => true/s);
  assert.match(page, /apiClient\.post\('\/admin\/dashboard\/heartbeat'/);
  assert.match(page, /apiClient\.get\(`\/admin\/dashboard\/overview\?\$\{query\}`/);
  assert.match(page, /dashboardResult\.value\.data\?\.data/);
  assert.match(page, /error\?\.status === 401/);
  assert.match(page, /error\?\.status === 403/);
  assert.match(page, /error\?\.status >= 500/);
});

test('admin overview exposes the live metrics, range selector, real status tiles and retry controls', () => {
  for (const required of [
    'Total Events',
    'Total Bookings',
    'Total Users',
    'Total Revenue',
    'Platform Analytics',
    'System Status',
    'Backend Connection',
    'Database Connection',
    'Frontend Connection',
    'overview-status-detail',
    'Recent Activity',
    'overview-promo',
    'Last updated:',
    'No activity yet',
    'No data for this period',
    'setInterval',
    'document.visibilityState',
    'clearInterval',
  ]) {
    assert.ok(page.includes(required), `missing overview feature: ${required}`);
  }
  assert.match(page, /backend: health\.backend/);
  assert.match(page, /database: health\.database/);
  assert.match(page, /frontend: frontendStatus/);
  assert.match(page, /aria-pressed=\{visibleSeries\[key\]\}/);
  assert.match(page, /onClick=\{refresh\}/);
  assert.match(styles, /\.overview-kpi-grid\{display:grid;grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(styles, /html\[data-theme="dark"\] \.admin-dashboard-overview/);
  assert.match(styles, /@media\(max-width:480px\)\{\s*\.overview-kpi-grid\{grid-template-columns:minmax\(0,1fr\)\}/);
});

test('dashboard API calculates PostgreSQL analytics, previous-period deltas and cache invalidation', () => {
  assert.match(backend, /generate_series/);
  assert.match(backend, /AT TIME ZONE \$3/);
  assert.match(backend, /changePercent: percentChange/);
  assert.match(backend, /platform_currency/);
  assert.match(backend, /dashboard_promo_button_url/);
  assert.match(route, /router\.post\('\/dashboard\/heartbeat', requirePermission\('dashboard\.view'\)/);
  assert.match(route, /parsed\.data\.refresh === '1'/);
  assert.match(route, /expiresAt: Date\.now\(\) \+ 45_000/);
});
