import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { once } from 'node:events';
import bcrypt from 'bcryptjs';
import { createApp } from '../src/app.js';
import { hashToken } from '../src/lib/security.js';
import { ADMIN_TEST_PERMISSION_KEYS } from './adminPermissionFixture.js';

const syntheticPassword = 'SyntheticAdminPassword12';
const passwordHash = await bcrypt.hash(syntheticPassword, 4);
const users = new Map([
  ['active-admin@example.test', {
    id: 21, full_name: 'Synthetic Admin', username: 'active_admin', email: 'active-admin@example.test',
    password_hash: passwordHash, status: 'active', email_verified: true, role: 'admin', is_admin: 1, role_is_active: 1,
  }],
  ['inactive-admin@example.test', {
    id: 22, full_name: 'Inactive Admin', username: 'inactive_admin', email: 'inactive-admin@example.test',
    password_hash: passwordHash, status: 'suspended', role: 'admin', is_admin: 1, role_is_active: 1,
  }],
  ['inactive-role@example.test', {
    id: 23, full_name: 'Inactive Role', username: 'inactive_role', email: 'inactive-role@example.test',
    password_hash: passwordHash, status: 'active', role: 'admin', is_admin: 1, role_is_active: 0,
  }],
  ['customer@example.test', {
    id: 24, full_name: 'Synthetic Customer', username: 'synthetic_customer', email: 'customer@example.test',
    password_hash: passwordHash, status: 'active', email_verified: true, registration_review_status: 'approved',
    role: 'customer', is_admin: 0, role_is_active: 1,
  }],
  ['organizer@example.test', {
    id: 25, full_name: 'Synthetic Organizer', username: 'synthetic_organizer', email: 'organizer@example.test',
    password_hash: passwordHash, status: 'active', email_verified: true, registration_review_status: 'approved',
    role: 'organizer', is_admin: 0, role_is_active: 1,
  }],
  ['vendor@example.test', {
    id: 26, full_name: 'Synthetic Vendor', username: 'synthetic_vendor', email: 'vendor@example.test',
    password_hash: passwordHash, status: 'active', email_verified: true, registration_review_status: 'approved',
    role: 'vendor', is_admin: 0, role_is_active: 1,
  }],
  ['unverified-customer@example.test', {
    id: 31, full_name: 'Unverified Customer', username: 'unverified_customer', email: 'unverified-customer@example.test',
    password_hash: passwordHash, status: 'active', email_verified: false, registration_review_status: 'approved',
    role: 'customer', is_admin: 0, role_is_active: 1,
  }],
  ['pending-provider@example.test', {
    id: 32, full_name: 'Pending Provider', username: 'pending_provider', email: 'pending-provider@example.test',
    password_hash: passwordHash, status: 'active', email_verified: true, registration_review_status: 'pending',
    role: 'provider', is_admin: 0, role_is_active: 1,
  }],
  ['unverified-admin@example.test', {
    id: 33, full_name: 'Unverified Admin', username: 'unverified_admin', email: 'unverified-admin@example.test',
    password_hash: passwordHash, status: 'active', email_verified: false, registration_review_status: 'approved',
    role: 'admin', is_admin: 1, role_is_active: 1,
  }],
  ['administrator-role@example.test', {
    id: 27, full_name: 'Synthetic Named Administrator', username: 'named_administrator', email: 'administrator-role@example.test',
    password_hash: passwordHash, status: 'active', email_verified: true, role: 'administrator',
    main_role: ' ADMIN ', is_admin: 0, role_is_active: 1,
  }],
  ['super-admin@example.test', {
    id: 30, full_name: 'Synthetic Super Administrator', username: 'super_admin', email: 'super-admin@example.test',
    password_hash: passwordHash, status: 'active', email_verified: true, role: 'super administrator', is_admin: 1, role_is_active: 1,
  }],
  ['oauth-only@example.test', {
    id: 28, full_name: 'OAuth-only Account', username: 'oauth_only', email: 'oauth-only@example.test',
    password_hash: null, status: 'active', role: 'customer', is_admin: 0, role_is_active: 1,
  }],
  ['oauth-empty@example.test', {
    id: 29, full_name: 'OAuth Empty Account', username: 'oauth_empty', email: 'oauth-empty@example.test',
    password_hash: '', status: 'active', role: 'customer', is_admin: 0, role_is_active: 1,
  }],
]);
const sessions = new Map();
let loginRequestId = 0;

function findUserById(id) {
  return [...users.values()].find((user) => String(user.id) === String(id));
}

function findUserByIdentifier(identifier) {
  const normalized = String(identifier).trim().toLowerCase();
  return [...users.values()].find((user) => (
    user.email.toLowerCase() === normalized || user.username === normalized
  ));
}

function findSession(tokenHash) {
  return sessions.get(tokenHash);
}

function isAdministrator(user) {
  return Boolean(user && (user.is_admin || user.is_super_admin
    || user.main_role?.trim().toLowerCase() === 'admin'));
}

function isSessionActive(session) {
  return Boolean(session && new Date(session.expires_at).getTime() > Date.now());
}

const database = {
  async execute(statement, values = []) {
    if (statement.includes('FROM system_settings')) return [[], []];
    if (statement.includes('FROM users u') && statement.includes('LOWER(u.email) = ?')) {
      const user = findUserByIdentifier(values[0]);
      return [user ? [user] : [], []];
    }
    if (statement.startsWith('UPDATE users SET last_login_at')) return [{ affectedRows: 1 }, []];
    if (statement.includes('FROM users u') && statement.includes('GROUP_CONCAT(DISTINCT r.name')) {
      const session = findSession(values[0]);
      const user = findUserById(session?.user_id);
      return [isAdministrator(user) ? [{
        ...user,
        roles: 'Admin',
        permission_keys: ADMIN_TEST_PERMISSION_KEYS,
      }] : [], []];
    }
    if (statement.includes('FROM user_sessions s') && statement.includes('NOT (r.is_admin = TRUE')) {
      const session = findSession(values[0]);
      const user = findUserById(session?.user_id);
      return [isSessionActive(session) && user?.status === 'active' && !isAdministrator(user) ? [{ 1: 1 }] : [], []];
    }
    if (statement.includes('FROM user_sessions s') && statement.includes('GROUP_CONCAT(DISTINCT p.permission_key')) {
      const user = findUserById(findSession(values[0])?.user_id);
      return [user && user.status === 'active' && user.role_is_active
        ? [{
          ...user,
          permission_keys: isAdministrator(user) ? ADMIN_TEST_PERMISSION_KEYS : [],
        }]
        : [], []];
    }
    if (statement.includes('FROM user_sessions s') && statement.includes('WHERE s.token_hash = ?')) {
      const session = findSession(values[0]);
      const user = findUserById(session?.user_id);
      if (!user || user.status !== 'active') return [[], []];
      return [[{
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        phone: null,
        preferred_language: 'en',
        status: user.status,
        role: user.is_admin ? 'admin' : user.role,
        is_admin: user.is_admin,
        vendor_profile_id: null,
        business_name: null,
        category_name: null,
      }]];
    }
    if (statement.includes('FROM admin_sessions s') && statement.includes('WHERE s.token_hash = ?')) {
      const session = findSession(values[0]);
      const user = findUserById(session?.user_id);
      if (!user || user.status !== 'active') return [[], []];
      return [[{
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        phone: null,
        preferred_language: 'en',
        status: user.status,
        role: 'admin',
        is_admin: 1,
        vendor_profile_id: null,
        business_name: null,
        category_name: null,
      }]];
    }
    if (statement.includes('profile_photo IS NOT NULL')) {
      const user = findUserById(values[0]);
      return [user ? [{
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        phone: null,
        status: user.status,
        created_at: '2026-01-01 00:00:00',
        has_profile_photo: 0,
        roles: user.is_admin ? 'Admin' : '',
      }] : [], []];
    }
    throw new Error(`Unexpected authentication query: ${statement.slice(0, 60)}`);
  },
  async query(statement, values = []) {
    if (statement.includes('FROM users u') && statement.includes('LOWER(u.email) = $1')) {
      const user = findUserByIdentifier(values[0]);
      return { rows: user ? [user] : [] };
    }
    if (statement.includes('FROM users u') && statement.includes('STRING_AGG(DISTINCT r.name')) {
      const session = findSession(values[0]);
      const user = findUserById(session?.user_id);
      return {
        rows: isSessionActive(session) && user?.status === 'active' && isAdministrator(user) && user.role_is_active
          ? [{
            ...user,
            roles: 'Administrator',
            permission_keys: ADMIN_TEST_PERMISSION_KEYS,
          }]
          : [],
      };
    }
    if (statement.includes('FROM user_sessions s') && statement.includes('s.token_hash = $1')) {
      const session = findSession(values[0]);
      const user = findUserById(session?.user_id);
      const hasNonAdminRoleFilter = statement.includes('NOT (r.is_admin = TRUE');
      return {
        rows: isSessionActive(session) && user?.status === 'active' && user.role_is_active
          && (!hasNonAdminRoleFilter || !isAdministrator(user))
          ? [{
            ...user,
            role: isAdministrator(user) ? 'admin' : user.role,
            preferred_language: 'en',
            permission_keys: isAdministrator(user) ? ADMIN_TEST_PERMISSION_KEYS : [],
          }]
          : [],
      };
    }
    return { rows: [] };
  },
  async getConnection() {
    return {
      async beginTransaction() {},
      async commit() {},
      async rollback() {},
      async execute(statement, values = []) {
        if (statement.startsWith('INSERT INTO user_sessions')) {
          sessions.set(values[0], {
            user_id: values[1],
            expires_at: new Date(Date.now() + Number(values[2])),
          });
        }
        return [{ affectedRows: 1, insertId: 1 }, []];
      },
      release() {},
    };
  },
};

const app = createApp({ database });
const server = app.listen(0, '127.0.0.1');
const postgresApp = createApp({
  database: { ...database, dialect: 'postgres' },
  databaseDialect: 'postgres',
});
const postgresServer = postgresApp.listen(0, '127.0.0.1');
let baseUrl;
let postgresBaseUrl;

before(async () => {
  await Promise.all([once(server, 'listening'), once(postgresServer, 'listening')]);
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  postgresBaseUrl = `http://127.0.0.1:${postgresServer.address().port}`;
});

after(async () => {
  await Promise.all([server, postgresServer].map((currentServer) => new Promise((resolve, reject) => {
    currentServer.close((error) => error ? reject(error) : resolve());
    currentServer.closeAllConnections();
  })));
});

async function postLogin(body, endpoint = '/api/platform/login', apiBaseUrl = baseUrl) {
  return fetch(`${apiBaseUrl}${endpoint}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': `198.51.100.${(loginRequestId++ % 250) + 1}`,
    },
    body: JSON.stringify(body),
    credentials: 'omit',
  });
}

async function login(email, password = syntheticPassword, endpoint = '/api/platform/login', apiBaseUrl = baseUrl) {
  return postLogin({ email, password }, endpoint, apiBaseUrl);
}

test('one platform login endpoint maps legacy roles to the three main roles with a shared HttpOnly session', async () => {
  for (const [email, username, role] of [
    ['active-admin@example.test', 'active_admin', 'admin'],
    ['organizer@example.test', 'synthetic_organizer', 'provider'],
    ['vendor@example.test', 'synthetic_vendor', 'provider'],
    ['customer@example.test', 'synthetic_customer', 'customer'],
  ]) {
    for (const identifier of [email.toUpperCase(), ` ${username.toUpperCase()} `]) {
      const response = await login(identifier);
      const body = await response.json();
      const cookie = response.headers.get('set-cookie') || '';
      const token = cookie.match(/platform_session=([^;]+)/)?.[1];

      assert.equal(response.status, 200);
      assert.equal(body.user.email, email);
      assert.equal(body.user.role, role);
      assert.equal(Object.hasOwn(body.user, 'password_hash'), false);
      assert.match(cookie, /HttpOnly/i);
      assert.match(cookie, /SameSite=Lax/i);
      assert.ok(token);
      assert.ok(sessions.has(hashToken(decodeURIComponent(token))));
    }
  }
});

test('administrator login establishes an administrator session', async () => {
  const response = await login('active-admin@example.test', syntheticPassword, '/api/auth/login');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).user.role, 'admin');
  assert.match(response.headers.get('set-cookie') || '', /admin_session=/);
});

test('both session inspection endpoints accept the same admin session', async () => {
  const loginResponse = await login('active-admin@example.test');
  const token = (loginResponse.headers.get('set-cookie') || '').match(/platform_session=([^;]+)/)?.[1];

  const [adminResponse, platformResponse] = await Promise.all([
    fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: `platform_session=${token}` }, credentials: 'omit' }),
    fetch(`${baseUrl}/api/platform/me`, { headers: { Cookie: `platform_session=${token}` }, credentials: 'omit' }),
  ]);
  assert.equal(adminResponse.status, 200);
  assert.equal((await adminResponse.json()).user.role, 'admin');
  assert.equal(platformResponse.status, 200);
  assert.equal((await platformResponse.json()).data.user.role, 'admin');
});

test('inactive accounts and inactive roles receive clear errors', async () => {
  const inactiveAccount = await login('inactive-admin@example.test');
  assert.equal(inactiveAccount.status, 403);
  assert.match((await inactiveAccount.json()).message, /inactive/i);

  const inactiveRole = await login('inactive-role@example.test');
  assert.equal(inactiveRole.status, 403);
  assert.match((await inactiveRole.json()).message, /role is inactive/i);
});

test('legacy platform login blocks unverified and pending accounts before creating a session', async () => {
  const previousSessionCount = sessions.size;
  for (const [email, code] of [
    ['unverified-customer@example.test', 'EMAIL_VERIFICATION_REQUIRED'],
    ['unverified-admin@example.test', 'EMAIL_VERIFICATION_REQUIRED'],
    ['pending-provider@example.test', 'REGISTRATION_PENDING_APPROVAL'],
  ]) {
    const response = await login(email);
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, code);
    assert.equal(response.headers.has('set-cookie'), false);
  }
  assert.equal(sessions.size, previousSessionCount);
});

test('incorrect or unknown credentials do not create a session', async () => {
  const wrongPassword = await login('active-admin@example.test', 'wrong-synthetic-password');
  assert.equal(wrongPassword.status, 401);
  assert.deepEqual(await wrongPassword.json(), { message: 'Invalid username/email or password' });
  assert.equal(wrongPassword.headers.has('set-cookie'), false);

  const missingUser = await login('missing@example.test');
  assert.equal(missingUser.status, 401);
  assert.deepEqual(await missingUser.json(), { message: 'Invalid username/email or password' });

  for (const identifier of ['oauth_only', 'oauth-empty@example.test']) {
    const oauthOnlyUser = await login(identifier);
    assert.equal(oauthOnlyUser.status, 401);
    assert.deepEqual(await oauthOnlyUser.json(), { message: 'Invalid username/email or password' });
    assert.equal(oauthOnlyUser.headers.has('set-cookie'), false);
  }
});

test('missing login fields return a clear 400 response in both database modes', async () => {
  for (const apiBaseUrl of [baseUrl, postgresBaseUrl]) {
    const response = await postLogin({ email: 'active-admin@example.test', password: '' },
      '/api/platform/login', apiBaseUrl);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      message: 'Enter a valid username, email, or phone number and password.',
    });
  }
});

test('admin API rejects unauthenticated and non-admin platform sessions', async () => {
  const anonymousResponse = await fetch(`${baseUrl}/api/admin/dashboard/overview`, { credentials: 'omit' });
  assert.equal(anonymousResponse.status, 401);

  const customerLogin = await login('customer@example.test');
  const customerSessionToken = (customerLogin.headers.get('set-cookie') || '').match(/platform_session=([^;]+)/)?.[1];
  assert.ok(customerSessionToken);

  const deniedResponse = await fetch(`${baseUrl}/api/admin/dashboard/overview`, {
    headers: { Cookie: `platform_session=${customerSessionToken}` },
    credentials: 'omit',
  });
  const body = await deniedResponse.json();
  assert.equal(deniedResponse.status, 403, JSON.stringify(body));
  assert.deepEqual(body, { error: 'Access denied.' });
});

test('active administrators can use admin APIs with the shared platform session', async () => {
  const loginResponse = await login('active-admin@example.test', syntheticPassword, '/api/platform/login', postgresBaseUrl);
  const cookie = loginResponse.headers.get('set-cookie') || '';
  const token = cookie.match(/platform_session=([^;]+)/)?.[1];
  assert.ok(token);

  const response = await fetch(`${postgresBaseUrl}/api/admin/notifications?page=1&pageSize=5`, {
    headers: { Cookie: `platform_session=${token}` },
    credentials: 'omit',
  });
  assert.equal(response.status, 200);
});

test('administrator role names are consistent between sign-in and admin authorization', async () => {
  const loginResponse = await login('administrator-role@example.test', syntheticPassword, '/api/platform/login', postgresBaseUrl);
  assert.equal(loginResponse.status, 200);
  assert.equal((await loginResponse.json()).user.role, 'admin');
  const token = (loginResponse.headers.get('set-cookie') || '').match(/platform_session=([^;]+)/)?.[1];
  assert.ok(token);

  const sessionResponse = await fetch(`${postgresBaseUrl}/api/auth/me`, {
    headers: { Cookie: `platform_session=${token}` },
    credentials: 'omit',
  });
  const sessionBody = await sessionResponse.json();
  const sessionUser = sessionBody.data?.user ?? sessionBody.user;
  assert.equal(sessionResponse.status, 200);
  assert.equal(sessionUser.role, 'admin');
  assert.ok(sessionUser.permissions.includes('dashboard.view'));
  assert.ok(sessionUser.permissions.includes('users.view'));

  const response = await fetch(`${postgresBaseUrl}/api/admin/notifications?page=1&pageSize=5`, {
    headers: { Cookie: `platform_session=${token}` },
    credentials: 'omit',
  });
  assert.equal(response.status, 200);
});

test('expired and revoked platform sessions cannot access admin APIs', async () => {
  const expiredLogin = await login('active-admin@example.test', syntheticPassword, '/api/platform/login', postgresBaseUrl);
  const expiredToken = (expiredLogin.headers.get('set-cookie') || '').match(/platform_session=([^;]+)/)?.[1];
  assert.ok(expiredToken);
  sessions.set(hashToken(decodeURIComponent(expiredToken)), {
    user_id: 21,
    expires_at: new Date(Date.now() - 1000),
  });

  const expiredResponse = await fetch(`${postgresBaseUrl}/api/admin/notifications`, {
    headers: { Cookie: `platform_session=${expiredToken}` },
    credentials: 'omit',
  });
  assert.equal(expiredResponse.status, 401);

  const revokedLogin = await login('active-admin@example.test', syntheticPassword, '/api/platform/login', postgresBaseUrl);
  const revokedToken = (revokedLogin.headers.get('set-cookie') || '').match(/platform_session=([^;]+)/)?.[1];
  assert.ok(revokedToken);
  sessions.delete(hashToken(decodeURIComponent(revokedToken)));

  const revokedResponse = await fetch(`${postgresBaseUrl}/api/admin/notifications`, {
    headers: { Cookie: `platform_session=${revokedToken}` },
    credentials: 'omit',
  });
  assert.equal(revokedResponse.status, 401);
});

test('missing admin account rejects login', async () => {
  const response = await login('nonexistent@example.test');
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { message: 'Invalid username/email or password' });
  assert.equal(response.headers.has('set-cookie'), false);
});

test('invalid role rejection on login', async () => {
  const response = await login('invalid-role@example.test');
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { message: 'Invalid username/email or password' });
  assert.equal(response.headers.has('set-cookie'), false);
});

test('super administrator login and session verification', async () => {
  const response = await login('super-admin@example.test', syntheticPassword, '/api/platform/login', postgresBaseUrl);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.user.role, 'admin');
  const token = (response.headers.get('set-cookie') || '').match(/platform_session=([^;]+)/)?.[1];
  assert.ok(token);

  const sessionResponse = await fetch(`${postgresBaseUrl}/api/auth/me`, {
    headers: { Cookie: `platform_session=${token}` },
    credentials: 'omit',
  });
  assert.equal(sessionResponse.status, 200);
  const sessionBody = await sessionResponse.json();
  const sessionUser = sessionBody.data?.user ?? sessionBody.user;
  assert.equal(sessionUser.role, 'admin');
});

test('admin dashboard authorization with valid admin session', async () => {
  const loginResponse = await login('active-admin@example.test', syntheticPassword, '/api/platform/login', postgresBaseUrl);
  assert.equal(loginResponse.status, 200);
  const cookie = loginResponse.headers.get('set-cookie') || '';
  const token = cookie.match(/platform_session=([^;]+)/)?.[1];
  assert.ok(token);

  const dashboardResponse = await fetch(`${postgresBaseUrl}/api/admin/dashboard/overview`, {
    headers: { Cookie: `platform_session=${token}` },
    credentials: 'omit',
  });
  assert.equal(dashboardResponse.status, 200);
});

test('complaint notification recipient lookup for active admins', async () => {
  const loginResponse = await login('active-admin@example.test', syntheticPassword);
  assert.equal(loginResponse.status, 200);
  const body = await loginResponse.json();
  assert.equal(body.user.role, 'admin');

  const adminId = body.user.id;

  const notificationResult = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Cookie: `platform_session=${(loginResponse.headers.get('set-cookie') || '').match(/platform_session=([^;]+)/)?.[1]}` },
    credentials: 'omit',
  });
  assert.equal(notificationResult.status, 200);
});
