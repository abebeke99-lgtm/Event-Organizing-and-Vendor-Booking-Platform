import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { getProviderServiceDashboardEndpoints } from '../src/providerServiceDashboardData.js';

const workspaceSource = await readFile(
  new URL('../src/ProviderServiceWorkspace.jsx', import.meta.url),
  'utf8',
);
const appSource = await readFile(
  new URL('../src/App.jsx', import.meta.url),
  'utf8',
);

test('provider service dashboard loads only the active section data', () => {
  assert.deepEqual(getProviderServiceDashboardEndpoints('overview'), [
    'overview', 'booking-requests', 'services', 'notifications',
  ]);
  assert.deepEqual(getProviderServiceDashboardEndpoints('availability'), ['availability', 'bookings']);
  assert.deepEqual(getProviderServiceDashboardEndpoints('messages'), [
    'messages', 'booking-requests', 'bookings',
  ]);
  assert.deepEqual(getProviderServiceDashboardEndpoints('reviews'), ['overview', 'reviews']);
  assert.deepEqual(getProviderServiceDashboardEndpoints('notifications'), ['notifications']);
  assert.deepEqual(getProviderServiceDashboardEndpoints('unknown'), []);
});

test('provider notifications load from the vendor API and render read and empty states', () => {
  assert.match(appSource, /requestDashboardData\(api, owner, `\/vendor\/\$\{endpoint\}`/);
  assert.match(workspaceSource, /if \(view === 'notifications'\)/);
  assert.match(workspaceSource, /api\('\/vendor\/notifications\/read-all'/);
  assert.match(workspaceSource, /No notifications yet\./);
  assert.match(workspaceSource, /item\.createdAt/);
});

test('provider dashboard tabs open the existing actionable booking requests workflow', () => {
  assert.match(workspaceSource, /aria-label="Provider dashboard sections"/);
  assert.match(workspaceSource, />Booking requests<\/button>/);
  assert.match(workspaceSource, /className="vendor-request-table"/);
  assert.match(workspaceSource, />Approve<\/button>/);
  assert.match(workspaceSource, /onClick=\{\(\) => updateBooking\(booking, 'accepted'\)\}/);
});
