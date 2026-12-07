import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const componentSource = await readFile(
  new URL('../src/components/dashboard/customer/CustomerDashboardOverview.jsx', import.meta.url),
  'utf8',
);
const styleSource = await readFile(
  new URL('../src/components/dashboard/customer/CustomerDashboardOverview.css', import.meta.url),
  'utf8',
);

test('customer dashboard overview renders the requested data-backed sections and empty actions', () => {
  for (const section of ['Upcoming Events', 'Recent Activity', 'Recommended for You', 'Latest Announcements']) {
    assert.ok(componentSource.includes(section));
  }
  assert.match(componentSource, /stats\.upcomingEvents/);
  assert.match(componentSource, /stats\.activeBookings/);
  assert.match(componentSource, /stats\.pendingPayments/);
  assert.match(componentSource, /stats\.savedItems/);
  assert.match(componentSource, /onNavigate\('browse-events'\)/);
  assert.match(componentSource, /No upcoming events yet/);
  assert.match(componentSource, /There are no announcements to show right now/);
});

test('customer dashboard overview has skeleton, retry, and responsive stat layouts', () => {
  assert.match(componentSource, /DashboardSkeleton/);
  assert.match(componentSource, />Retry<\/button>/);
  assert.match(styleSource, /grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/);
  assert.match(styleSource, /@media \(max-width: 1050px\)/);
  assert.match(styleSource, /@media \(max-width: 560px\)/);
});

test('customer dashboard announcement rendering exposes no content mutation controls', () => {
  assert.match(componentSource, /data\?\.announcements/);
  assert.doesNotMatch(componentSource, /method:\s*'(POST|PATCH|DELETE)'/);
  assert.doesNotMatch(componentSource, /\bon(?:Save|Edit|Delete)\b/i);
});
