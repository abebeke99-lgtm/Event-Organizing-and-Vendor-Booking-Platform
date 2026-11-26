import assert from 'node:assert/strict';
import test from 'node:test';
import { getApiHealthUrl, waitForApi } from '../waitForApi.js';

test('builds the health URL from the configured API base', () => {
  assert.equal(
    getApiHealthUrl('http://127.0.0.1:4000/api'),
    'http://127.0.0.1:4000/api/health',
  );
});

test('waits through an unhealthy response until the API becomes ready', async () => {
  const responses = [
    { ok: false, status: 503 },
    { ok: true, status: 200 },
  ];

  await waitForApi('http://127.0.0.1:4000/api/health', {
    timeoutMs: 1_000,
    pollIntervalMs: 0,
    fetchImpl: async () => responses.shift(),
  });
  assert.equal(responses.length, 0);
});

test('reports the final health status when the API does not become ready', async () => {
  await assert.rejects(
    waitForApi('http://127.0.0.1:4000/api/health', {
      timeoutMs: 20,
      pollIntervalMs: 1,
      fetchImpl: async () => ({ ok: false, status: 503 }),
    }),
    /Backend health check failed \(HTTP 503\)/,
  );
});
