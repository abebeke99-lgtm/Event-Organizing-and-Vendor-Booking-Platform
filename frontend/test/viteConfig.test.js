import assert from 'node:assert/strict';
import { test } from 'node:test';
import createViteConfig from '../vite.config.js';

test('development proxy uses the frontend env file instead of an inherited API URL', () => {
  const originalApiUrl = process.env.VITE_API_URL;
  process.env.VITE_API_URL = 'not a valid API URL';

  try {
    const config = createViteConfig({ mode: 'development' });
    const target = new URL(config.server.proxy['/api'].target);

    assert.equal(target.port, '4000');
    assert.ok(['localhost', '127.0.0.1', '::1'].includes(target.hostname.replace(/^\[|\]$/g, '')));
    assert.equal(config.server.proxy['/socket.io'].target, config.server.proxy['/api'].target);
    assert.equal(config.server.proxy['/socket.io'].ws, true);
  } finally {
    if (originalApiUrl === undefined) {
      delete process.env.VITE_API_URL;
    } else {
      process.env.VITE_API_URL = originalApiUrl;
    }
  }
});
