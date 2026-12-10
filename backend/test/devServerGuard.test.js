import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectExistingEventHubServer } from '../src/lib/devServerGuard.js';

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    async json() {
      return body;
    },
  };
}

test('dev server guard identifies an already healthy EventHub backend', async () => {
  const calls = [];
  const result = await inspectExistingEventHubServer({
    port: 4000,
    async fetchImpl(url) {
      calls.push(url);
      return url.endsWith('/api/health')
        ? response({ status: 'ok', service: 'EventHub API', database: true, databaseMode: 'neon-test' })
        : response({ service: 'event-organizing-and-vendor-booking-api' });
    },
  });

  assert.deepEqual(result, { state: 'running' });
  assert.deepEqual(calls, ['http://127.0.0.1:4000/', 'http://127.0.0.1:4000/api/health']);
});

test('dev server guard refuses to reuse a healthy EventHub backend with an unverified database mode', async () => {
  const result = await inspectExistingEventHubServer({
    port: 4000,
    async fetchImpl(url) {
      return url.endsWith('/api/health')
        ? response({ status: 'ok', database: 'connected', databaseMode: 'production' })
        : response({ service: 'event-organizing-and-vendor-booking-api' });
    },
  });

  assert.deepEqual(result, { state: 'unverified' });
});

test('dev server guard distinguishes an unrelated listener without stopping it', async () => {
  let calls = 0;
  const result = await inspectExistingEventHubServer({
    port: 4000,
    async fetchImpl() {
      calls += 1;
      return response({ service: 'another-service' });
    },
  });

  assert.deepEqual(result, { state: 'occupied' });
  assert.equal(calls, 1);
});

test('dev server guard refuses to duplicate an EventHub instance with failed database readiness', async () => {
  const result = await inspectExistingEventHubServer({
    port: 4000,
    async fetchImpl(url) {
      return url.endsWith('/api/health')
        ? response({ status: 'ok', db: false }, 503)
        : response({ service: 'event-organizing-and-vendor-booking-api' });
    },
  });

  assert.deepEqual(result, { state: 'unhealthy' });
});

test('dev server guard treats connection refusal as an available port', async () => {
  const result = await inspectExistingEventHubServer({
    port: 4000,
    async fetchImpl() {
      throw Object.assign(new TypeError('fetch failed'), {
        cause: Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' }),
      });
    },
  });

  assert.deepEqual(result, { state: 'available' });
});

test('dev server guard fails closed on an unverifiable listener', async () => {
  const result = await inspectExistingEventHubServer({
    port: 4000,
    async fetchImpl() {
      throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    },
  });

  assert.deepEqual(result, { state: 'unknown' });
});
