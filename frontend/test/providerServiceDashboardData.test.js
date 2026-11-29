import test from 'node:test';
import assert from 'node:assert/strict';

import { getProviderServiceDashboardEndpoints } from '../src/providerServiceDashboardData.js';

test('provider service dashboard loads only the active section data', () => {
  assert.deepEqual(getProviderServiceDashboardEndpoints('overview'), [
    'overview', 'booking-requests', 'services', 'notifications',
  ]);
  assert.deepEqual(getProviderServiceDashboardEndpoints('availability'), ['availability', 'bookings']);
  assert.deepEqual(getProviderServiceDashboardEndpoints('messages'), [
    'messages', 'booking-requests', 'bookings',
  ]);
  assert.deepEqual(getProviderServiceDashboardEndpoints('reviews'), ['overview', 'reviews']);
  assert.deepEqual(getProviderServiceDashboardEndpoints('unknown'), []);
});
