import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const componentSource = await readFile(
  new URL('../src/components/dashboard/provider/ProviderDashboardOverview.jsx', import.meta.url),
  'utf8',
);
const styleSource = await readFile(
  new URL('../src/components/dashboard/provider/ProviderDashboardOverview.css', import.meta.url),
  'utf8',
);

test('provider dashboard overview requests real range-based data and renders requested sections', () => {
  assert.doesNotMatch(componentSource, /Add Service|Create Event|provider-overview-actions/);
  assert.match(componentSource, /apiClient\.get\('\/provider\/dashboard\/overview'/);
  assert.match(componentSource, /params:\s*\{\s*range\s*\}/);
  assert.match(componentSource, /ComposedChart/);
  assert.match(componentSource, /PieChart/);
  for (const section of [
    'Welcome back,',
    'Total Bookings',
    'Pending Requests',
    'Revenue This Month',
    'Average Rating',
    'Revenue Overview',
    'Bookings by Status',
    'Pending Booking Requests',
    'Upcoming Events',
    'Recent Reviews',
    'Recent Activity',
  ]) {
    assert.ok(componentSource.includes(section));
  }
  assert.match(componentSource, /apiClient\.patch\(`\/platform\/bookings\/\$\{bookingId\}\/status`/);
  assert.match(componentSource, /status === 'rejected'/);
});

test('provider dashboard overview includes loading, retry, empty, and responsive states', () => {
  assert.match(componentSource, /DashboardSkeleton/);
  assert.match(componentSource, />Retry<\/button>/);
  assert.match(componentSource, /No pending booking requests/);
  assert.match(componentSource, /No reviews have been published yet/);
  assert.match(componentSource, /aria-pressed=\{range === option\}/);
  assert.match(styleSource, /grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/);
  assert.match(styleSource, /@media \(max-width: 1050px\)/);
  assert.match(styleSource, /@media \(max-width: 560px\)/);
});
