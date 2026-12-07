import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createAuthSessionLoader,
  getAuthSessionMode,
  getRetryAfterMilliseconds,
  isPublicAuthRoute,
  isSessionRequiredPath,
  shouldProbeAuthSession,
} from '../src/authSession.js';
import { getAdministratorRouteRedirect } from '../src/adminAuthentication.js';

function httpError(status, properties = {}) {
  return Object.assign(new Error(`Request failed (${status}).`), { status, ...properties });
}

test('StrictMode effect replay shares one in-flight administrator session request', async () => {
  let adminCalls = 0;
  let platformCalls = 0;
  let resolveAdminSession;
  const adminSession = new Promise((resolve) => { resolveAdminSession = resolve; });
  const loader = createAuthSessionLoader({
    getAdminSession() {
      adminCalls += 1;
      return adminSession;
    },
    async getPlatformSession() {
      platformCalls += 1;
      return { data: { user: null } };
    },
  });

  const firstLoad = loader.load();
  const replayedLoad = loader.load();
  assert.strictEqual(replayedLoad, firstLoad);
  assert.equal(adminCalls, 1);

  resolveAdminSession({ user: { id: 8, role: 'admin', isAdministrator: true } });
  const [firstResult, replayedResult] = await Promise.all([firstLoad, replayedLoad]);

  assert.equal(firstResult.status, 'authenticated');
  assert.strictEqual(replayedResult, firstResult);
  assert.equal(platformCalls, 1);
  assert.equal(loader.getSnapshot().user.id, 8);
});

test('a refreshed verified administrator session keeps the protected dashboard open', async () => {
  const loader = createAuthSessionLoader({
    async getAdminSession() {
      return { user: { id: 8, email: 'admin@example.test', roles: 'Admin', isAdministrator: true } };
    },
    async getPlatformSession() {
      return { data: { user: null } };
    },
  });

  const result = await loader.load();

  assert.equal(result.status, 'authenticated');
  assert.equal(result.role, 'admin');
  assert.equal(getAdministratorRouteRedirect('/admin', result.user, result.role), null);
});

test('administrator session checks skip the platform authentication endpoint', async () => {
  let platformCalls = 0;
  const loader = createAuthSessionLoader({
    async getAdminSession() {
      return { user: { id: 8, role: 'admin', isAdministrator: true } };
    },
    async getPlatformSession() {
      platformCalls += 1;
      throw new Error('The unrelated platform session endpoint must not be called.');
    },
  });

  const result = await loader.load({ mode: 'admin' });

  assert.equal(result.status, 'authenticated');
  assert.equal(result.role, 'admin');
  assert.equal(platformCalls, 0);
});

test('platform session checks skip the administrator authentication endpoint', async () => {
  let adminCalls = 0;
  const loader = createAuthSessionLoader({
    async getAdminSession() {
      adminCalls += 1;
      throw new Error('The unrelated administrator session endpoint must not be called.');
    },
    async getPlatformSession() {
      return { data: { user: { id: 22, role: 'customer' } } };
    },
  });

  const result = await loader.load({ mode: 'platform' });

  assert.equal(result.status, 'authenticated');
  assert.equal(result.role, 'customer');
  assert.equal(adminCalls, 0);
});

test('an unauthenticated administrator 401 resolves to signed-out when no platform cookie exists', async () => {
  let adminCalls = 0;
  let platformCalls = 0;
  const loader = createAuthSessionLoader({
    async getAdminSession() {
      adminCalls += 1;
      throw httpError(401);
    },
    async getPlatformSession() {
      platformCalls += 1;
      return { data: { user: null } };
    },
  });

  const result = await loader.load();

  assert.deepEqual(result, { status: 'unauthenticated', user: null, role: null });
  assert.equal(adminCalls, 1);
  assert.equal(platformCalls, 1);
});

test('both expected session probe 401s resolve to a signed-out user without throwing', async () => {
  const loader = createAuthSessionLoader({
    async getAdminSession() {
      throw httpError(401);
    },
    async getPlatformSession() {
      throw httpError(401);
    },
  });

  assert.deepEqual(await loader.load(), { status: 'unauthenticated', user: null, role: null });
});

test('session probe 500 responses remain recoverable and do not clear the session hint', async () => {
  let clearedSessions = 0;
  const loader = createAuthSessionLoader({
    async getAdminSession() {
      throw httpError(500);
    },
    async getPlatformSession() {
      throw httpError(500);
    },
    clearPlatformSession() {
      clearedSessions += 1;
    },
  });

  const result = await loader.load();

  assert.equal(result.status, 'error');
  assert.equal(result.message, 'Request failed (500).');
  assert.equal(clearedSessions, 0);
});

test('login and registration routes can skip initial session probes', () => {
  assert.equal(isPublicAuthRoute('/register'), true);
  assert.equal(isPublicAuthRoute('/login?next=%2Fregister'), true);
  assert.equal(isPublicAuthRoute('/register/'), true);
  assert.equal(isPublicAuthRoute('/'), false);
  assert.equal(isPublicAuthRoute('/admin/login'), true);
});

test('guest visits only probe sessions on protected routes', () => {
  assert.equal(shouldProbeAuthSession('/', false), false);
  assert.equal(shouldProbeAuthSession('/register', false), false);
  assert.equal(shouldProbeAuthSession('/register', true), false);
  assert.equal(shouldProbeAuthSession('/login', true), false);
  assert.equal(shouldProbeAuthSession('/about', false), false);
  assert.equal(shouldProbeAuthSession('/customer/dashboard', false), true);
  assert.equal(shouldProbeAuthSession('/admin/login', false), false);
  assert.equal(shouldProbeAuthSession('/', true), true);
  assert.equal(isSessionRequiredPath('/my-bookings'), true);
  assert.equal(isSessionRequiredPath('/admin/login'), false);
  assert.equal(isSessionRequiredPath('/terms'), false);
  assert.equal(getAuthSessionMode('/admin/dashboard'), 'admin');
  assert.equal(getAuthSessionMode('/admin/login'), 'admin');
  assert.equal(getAuthSessionMode('/customer/dashboard'), 'platform');
});

test('guest bootstrap confirms there is no platform session when no local hint exists', async () => {
  let platformCalls = 0;
  const loader = createAuthSessionLoader({
    async getAdminSession() {
      return { user: null };
    },
    async getPlatformSession() {
      platformCalls += 1;
      return { data: { user: null } };
    },
  });

  const result = await loader.load();

  assert.deepEqual(result, { status: 'unauthenticated', user: null, role: null });
  assert.equal(platformCalls, 1);
});

test('a valid platform cookie restores the session when the local hint is missing', async () => {
  const loader = createAuthSessionLoader({
    async getAdminSession() {
      throw httpError(401);
    },
    async getPlatformSession() {
      return { data: { user: { id: 22, role: 'vendor' } } };
    },
  });

  const result = await loader.load();

  assert.equal(result.status, 'authenticated');
  assert.equal(result.role, 'vendor');
  assert.equal(result.user.id, 22);
});

test('a valid platform session is loaded after the expected administrator 401', async () => {
  const loader = createAuthSessionLoader({
    async getAdminSession() {
      return { user: null };
    },
    async getPlatformSession() {
      return { data: { user: { id: 12, role: 'vendor' } } };
    },
  });

  const result = await loader.load();

  assert.equal(result.status, 'authenticated');
  assert.equal(result.role, 'vendor');
  assert.equal(result.user.id, 12);
});

test('an invalid session cookie returns to the unauthenticated state', async () => {
  let clearedSessions = 0;
  const loader = createAuthSessionLoader({
    async getAdminSession() {
      return { user: null };
    },
    async getPlatformSession() {
      throw httpError(401);
    },
    hasPlatformSession: () => true,
    clearPlatformSession() {
      clearedSessions += 1;
    },
  });

  const result = await loader.load();

  assert.deepEqual(result, { status: 'unauthenticated', user: null, role: null });
  assert.equal(clearedSessions, 1);
});

test('429 responses honor Retry-After and do not retry before the cooldown expires', async () => {
  let currentTime = 1000;
  let adminCalls = 0;
  const loader = createAuthSessionLoader({
    now: () => currentTime,
    async getAdminSession() {
      adminCalls += 1;
      if (adminCalls === 1) throw httpError(429, { retryAfterMs: 5000 });
      return { user: { id: 9, isAdministrator: true } };
    },
    async getPlatformSession() {
      return { data: { user: null } };
    },
  });

  const limited = await loader.load();
  const stillLimited = await loader.load({ force: true });
  assert.equal(limited.status, 'rate-limited');
  assert.equal(limited.retryAt, 6000);
  assert.strictEqual(stillLimited, limited);
  assert.equal(adminCalls, 1);

  currentTime = 6001;
  const retried = await loader.load();
  assert.equal(retried.status, 'authenticated');
  assert.equal(adminCalls, 2);
});

test('network failures remain recoverable and do not cause automatic retries', async (context) => {
  let adminCalls = 0;
  const loader = createAuthSessionLoader({
    async getAdminSession() {
      adminCalls += 1;
      throw new Error('Network unavailable.');
    },
    async getPlatformSession() {
      return { data: { user: null } };
    },
  });

  await context.test('initial auth probes retry 503 responses with backoff and eventually authenticate', async () => {
    let adminCalls = 0;
    const delays = [];
    const loader = createAuthSessionLoader({
      async getAdminSession() {
        adminCalls += 1;
        if (adminCalls < 3) throw httpError(503);
        return { user: { id: 21, role: 'admin', isAdministrator: true } };
      },
      async getPlatformSession() {
        return { data: { user: null } };
      },
      sleep: async (milliseconds) => delays.push(milliseconds),
    });

    const result = await loader.load();

    assert.equal(result.status, 'authenticated');
    assert.equal(adminCalls, 3);
    assert.deepEqual(delays, [500, 1000]);
  });

  await context.test('persistent 503 shows waking state and does not clear a platform session hint', async () => {
    let clearedSessions = 0;
    let adminCalls = 0;
    const delays = [];
    const loader = createAuthSessionLoader({
      async getAdminSession() {
        adminCalls += 1;
        throw httpError(503);
      },
      async getPlatformSession() {
        throw httpError(401);
      },
      hasPlatformSession: () => true,
      clearPlatformSession() {
        clearedSessions += 1;
      },
      sleep: async (milliseconds) => delays.push(milliseconds),
    });

    const result = await loader.load();

    assert.equal(result.status, 'waking');
    assert.match(result.message, /Server is waking up/);
    assert.equal(adminCalls, 3);
    assert.deepEqual(delays, [500, 1000]);
    assert.equal(clearedSessions, 0);
  });

  const failed = await loader.load();
  const unchanged = await loader.load();

  assert.equal(failed.status, 'error');
  assert.strictEqual(unchanged, failed);
  assert.equal(adminCalls, 1);
});

test('logout invalidates an authenticated session snapshot', () => {
  const loader = createAuthSessionLoader({
    async getAdminSession() { throw httpError(401); },
    async getPlatformSession() { throw httpError(401); },
  });
  loader.setAuthenticated({ id: 10, role: 'vendor' }, 'vendor');

  loader.setUnauthenticated();

  assert.deepEqual(loader.getSnapshot(), { status: 'unauthenticated', user: null, role: null });
});

test('Retry-After accepts seconds and HTTP dates', () => {
  assert.equal(getRetryAfterMilliseconds('7', 1000), 7000);
  assert.equal(getRetryAfterMilliseconds(new Date(8000).toUTCString(), 1000), 7000);
  assert.equal(getRetryAfterMilliseconds('invalid', 1000), undefined);
});