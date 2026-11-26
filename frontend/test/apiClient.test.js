import assert from 'node:assert/strict';
import test from 'node:test';
import apiClient from '../src/api/axios.js';

function successAdapter(config) {
  return Promise.resolve({
    config,
    data: {},
    headers: {},
    status: 200,
    statusText: 'OK',
  });
}

function unauthorizedAdapter(config) {
  const error = new Error('Unauthorized');
  error.isAxiosError = true;
  error.config = config;
  error.response = {
    config,
    data: { error: 'Authentication required.' },
    headers: {},
    status: 401,
    statusText: 'Unauthorized',
  };
  return Promise.reject(error);
}

function rejectedRequestAdapter(config, properties) {
  const error = Object.assign(new Error(properties.message), {
    isAxiosError: true,
    config,
    ...properties,
  });
  return Promise.reject(error);
}

test('API requests include cookies and dispatch one invalidation for repeated admin 401s', async () => {
  const previousWindow = globalThis.window;
  const events = [];
  globalThis.window = {
    dispatchEvent(event) {
      events.push(event.type);
      return true;
    },
  };

  try {
    const success = await apiClient.get('/admin/notifications', { adapter: successAdapter });
    assert.equal(success.config.withCredentials, true);

    await assert.rejects(apiClient.get('/admin/users', { adapter: unauthorizedAdapter }), { status: 401 });
    await assert.rejects(apiClient.get('/admin/roles', { adapter: unauthorizedAdapter }), { status: 401 });
    assert.deepEqual(events, ['eventhub:auth-invalidated']);

    await apiClient.post('/auth/login', {}, { adapter: successAdapter });
    await assert.rejects(apiClient.get('/admin/categories', { adapter: unauthorizedAdapter }), { status: 401 });
    assert.deepEqual(events, ['eventhub:auth-invalidated', 'eventhub:auth-invalidated']);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('API requests time out after 15 seconds', async () => {
  const response = await apiClient.get('/health', { adapter: successAdapter });
  assert.equal(response.config.timeout, 15_000);
});

test('API errors preserve server messages, field information, and validation details', async () => {
  const serverErrorAdapter = (config) => rejectedRequestAdapter(config, {
    response: {
      config,
      data: {
        error: 'Please review the highlighted fields and try again.',
        field: 'email',
        details: [{ field: 'email', message: 'Enter a valid address.' }],
      },
      headers: {},
      status: 400,
      statusText: 'Bad Request',
    },
  });

  await assert.rejects(apiClient.post('/auth/register', {}, { adapter: serverErrorAdapter }), (error) => {
    assert.equal(error.message, 'Please review the highlighted fields and try again.');
    assert.equal(error.status, 400);
    assert.equal(error.field, 'email');
    assert.deepEqual(error.details, [{ field: 'email', message: 'Enter a valid address.' }]);
    return true;
  });
});

test('API shows a timeout message only for timed-out requests', async () => {
  const timeoutAdapter = (config) => rejectedRequestAdapter(config, { code: 'ECONNABORTED' });
  const networkAdapter = (config) => rejectedRequestAdapter(config, { code: 'ERR_NETWORK' });

  await assert.rejects(apiClient.post('/auth/register', {}, { adapter: timeoutAdapter }), {
    message: 'The server took too long to respond. Please try again.',
    code: 'ECONNABORTED',
  });
  await assert.rejects(apiClient.post('/auth/register', {}, { adapter: networkAdapter }), {
    message: 'Unable to reach the server. Check your connection and try again.',
    code: 'ERR_NETWORK',
  });
});
