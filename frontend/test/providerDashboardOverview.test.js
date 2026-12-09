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

test('provider dashboard overview requests live data and renders the EventHub dashboard sections', () => {
  assert.doesNotMatch(componentSource, /Add Service|Create Event|provider-overview-actions/);
  assert.match(componentSource, /apiClient\.get\('\/provider\/dashboard\/overview'/);
  assert.match(componentSource, /params:\s*\{\s*range\s*\}/);
  assert.match(componentSource, /apiClient\.get\('\/public\/posts'/);
  assert.match(componentSource, /ComposedChart/);
  assert.match(componentSource, /PieChart/);
  for (const section of [
    'Welcome back,',
    'Total Events',
    'Published Events',
    'Total Services',
    'Active Services',
    'Total Bookings',
    'Pending Bookings',
    'Confirmed Bookings',
    'Completed Bookings',
    'Event Performance',
    'Bookings by Status',
    'Pending Booking Requests',
    'Upcoming Events',
    'Recent Services',
    'Recent Bookings',
    'Recent Announcements',
    'Quick Actions',
    'Recent Reviews',
    'Recent Activity',
  ]) {
    assert.ok(componentSource.includes(section));
  }
  assert.match(componentSource, /apiClient\.patch\(`\/platform\/bookings\/\$\{bookingId\}\/status`/);
  assert.match(componentSource, /status === 'rejected'/);
  assert.match(componentSource, /stats\.totalEvents/);
  assert.match(componentSource, /stats\.publishedEvents/);
  assert.match(componentSource, /stats\.totalServices/);
  assert.match(componentSource, /stats\.activeServices/);
  assert.match(componentSource, /stats\.totalBookings/);
  assert.match(componentSource, /stats\.confirmedBookings/);
  assert.match(componentSource, /stats\.completedBookings/);
  assert.match(componentSource, /data\?\.recentServices/);
  assert.match(componentSource, /authorizedKeys\.has\(action\.key\)/);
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
