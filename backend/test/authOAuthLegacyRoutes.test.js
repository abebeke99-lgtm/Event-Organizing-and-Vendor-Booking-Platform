import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import { createAuthOAuthRouter } from '../src/routes/authOAuth.js';

test('legacy JWT OAuth endpoints are not exposed while the session validator remains', async (t) => {
  const app = express();
  app.use('/api/auth', createAuthOAuthRouter({
    database: { query: async () => ({ rows: [] }) },
  }));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.once('listening', resolve));

  const baseUrl = `http://127.0.0.1:${server.address().port}/api/auth`;
  for (const path of ['/providers', '/google', '/google/callback', '/microsoft']) {
    const response = await fetch(`${baseUrl}${path}`, { redirect: 'manual' });
    assert.equal(response.status, 404, `${path} should not expose the legacy OAuth flow`);
  }
  const sessionResponse = await fetch(`${baseUrl}/session`);
  assert.equal(sessionResponse.status, 401);
});
