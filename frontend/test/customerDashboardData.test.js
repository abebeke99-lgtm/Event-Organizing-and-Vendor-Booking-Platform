import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createCustomerDashboardOverviewRequests,
  getCustomerDashboardEndpoints,
} from '../src/customerDashboardData.js';

test('customer dashboard loads only the active section data', () => {
  assert.deepEqual(getCustomerDashboardEndpoints('overview'), ['dashboard/overview']);
  assert.deepEqual(getCustomerDashboardEndpoints('payments'), []);
  assert.deepEqual(getCustomerDashboardEndpoints('invoices'), []);
  assert.deepEqual(getCustomerDashboardEndpoints('refunds'), []);
  assert.deepEqual(getCustomerDashboardEndpoints('complaints'), []);
  assert.deepEqual(getCustomerDashboardEndpoints('tickets'), []);
  assert.deepEqual(getCustomerDashboardEndpoints('browse-events'), []);
  assert.deepEqual(getCustomerDashboardEndpoints('account-settings'), ['profile']);
  assert.deepEqual(getCustomerDashboardEndpoints('bookings'), []);
  assert.deepEqual(getCustomerDashboardEndpoints('support'), []);
  assert.deepEqual(getCustomerDashboardEndpoints('unknown'), []);
});

test('customer overview uses one aggregated dashboard request', async () => {
  const paths = [];
  const pending = new Map();
  const requestDashboardData = (api, owner, path, signal) => {
    paths.push(path);
    return new Promise((resolve, reject) => {
      pending.set(path, { resolve, reject, api, owner, signal });
    });
  };
  const signal = new AbortController().signal;
  const requests = createCustomerDashboardOverviewRequests('api', 'customer:42', signal, requestDashboardData);

  assert.deepEqual(paths, [
    '/customer/dashboard/overview',
  ]);
  assert.equal(pending.size, 1);
  assert.equal(pending.get('/customer/dashboard/overview').owner, 'customer:42');
  assert.equal(pending.get('/customer/dashboard/overview').signal, signal);

  pending.get('/customer/dashboard/overview').resolve({ data: { stats: { activeBookings: 1 } } });
  assert.deepEqual(await requests.overview, { data: { stats: { activeBookings: 1 } } });
  assert.deepEqual(await requests.secondary, []);
});

test('customer overview request errors remain critical', async () => {
  const requestDashboardData = () => Promise.reject(new Error('overview unavailable'));
  const requests = createCustomerDashboardOverviewRequests('api', 'customer:42', undefined, requestDashboardData);

  await assert.rejects(requests.overview, /overview unavailable/);
  assert.deepEqual(await requests.secondary, []);
});
