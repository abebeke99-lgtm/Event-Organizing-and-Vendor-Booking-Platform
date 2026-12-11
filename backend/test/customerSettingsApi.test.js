import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import bcrypt from 'bcryptjs';
import cookieParser from 'cookie-parser';
import express from 'express';
import { hashToken } from '../src/lib/security.js';
import { createPostgresCustomerSettingsRouter } from '../src/routes/postgresCustomerSettings.js';

const userId = 83;
const sessionToken = 'customer-settings-session';
const currentSessionHash = hashToken(sessionToken);
const storedPassword = await bcrypt.hash('ValidCurrentPassword1!', 4);
const statements = [];
const appSource = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
const profile = {
  id: userId,
  full_name: 'Settings Customer',
  email: 'settings@example.test',
  email_verified: true,
  phone: '+251911123456',
  city: 'Addis Ababa',
  bio: 'Planning a celebration',
  status: 'active',
  created_at: '2026-01-01T10:00:00.000Z',
  profile_photo_url: null,
  profile_photo: null,
  profile_photo_object_key: null,
};
const defaultNotifications = {
  bookings: { email: true, inApp: true, sms: false },
  payments: { email: true, inApp: true, sms: false },
  messages: { email: true, inApp: true, sms: false },
  announcements: { email: true, inApp: true, sms: false },
};
let role = 'customer';
let savedNotifications = defaultNotifications;
let savedPreferences = {};
let revokedSessionIds = [];
let passwordHash = storedPassword;
let accountDisabled = false;

function result(rows = [], rowCount = rows.length) {
  return { rows, rowCount };
}

async function query(sql, values = []) {
  statements.push({ sql, values });
  if (sql.includes('FROM users WHERE id = $1') && sql.includes('profile_photo_url')) {
    return result([{ ...profile }]);
  }
  if (sql.includes('SELECT id FROM users WHERE phone = $1')) return result([]);
  if (sql.includes('UPDATE users SET full_name = $1')) return result([{ id: userId }]);
  if (sql.includes('SELECT notification_preferences FROM customer_settings')) {
    return result(savedNotifications ? [{ notification_preferences: savedNotifications }] : []);
  }
  if (sql.includes('SELECT default_currency, date_format, timezone')) {
    return result(Object.keys(savedPreferences).length ? [savedPreferences] : []);
  }
  if (sql.includes('SELECT id, token_hash, created_at, expires_at')) {
    return result([
      { id: 11, token_hash: currentSessionHash, created_at: '2026-01-01T10:00:00Z', expires_at: '2027-01-01T10:00:00Z' },
      { id: 12, token_hash: 'another-session-hash', created_at: '2026-01-02T10:00:00Z', expires_at: '2027-01-02T10:00:00Z' },
    ]);
  }
  if (sql.includes('DELETE FROM user_sessions WHERE user_id = $1 AND token_hash <> $2')) {
    revokedSessionIds.push('other-sessions');
    return result([{ id: 12 }]);
  }
  if (sql.includes('DELETE FROM user_sessions') && sql.includes('RETURNING id')) {
    revokedSessionIds.push(String(values[0]));
    return result([{ id: values[0] }]);
  }
  if (sql.includes('SELECT setting_key, setting_value FROM system_settings')) return result([]);
  if (sql.includes('SELECT password_hash FROM users WHERE id = $1 FOR UPDATE')) {
    return result([{ password_hash: passwordHash }]);
  }
  if (sql.includes('UPDATE users SET password_hash')) {
    passwordHash = values[0];
    return result([{ id: userId }]);
  }
  if (sql.includes('INSERT INTO customer_settings (user_id, notification_preferences)')) {
    savedNotifications = JSON.parse(values[1]);
    return result([{ user_id: userId }], 1);
  }
  if (sql.includes('INSERT INTO customer_settings (user_id, default_currency')) {
    savedPreferences = {
      default_currency: values[1],
      date_format: values[2],
      timezone: values[3],
    };
    return result([{ user_id: userId }], 1);
  }
  if (sql.includes('SELECT profile_photo_object_key FROM users')) return result([{ profile_photo_object_key: null }]);
  if (sql.includes('INSERT INTO audit_logs')) return result([], 1);
  if (sql.includes("UPDATE users SET status = 'suspended'")) {
    accountDisabled = true;
    return result([{ id: userId }]);
  }
  if (sql.includes('DELETE FROM user_sessions WHERE user_id = $1')) return result([], 2);
  return result([]);
}

const database = {
  dialect: 'postgres',
  query,
  async inTransaction(work) {
    return work({ query });
  },
};
const app = express();
app.locals.database = database;
app.locals.databaseDialect = 'postgres';
app.use(cookieParser());
app.use(express.json());
app.use((req, _res, next) => {
  req.cookies.platform_session = sessionToken;
  req.platformUser = {
    id: userId,
    role,
    email: profile.email,
    email_verified: true,
  };
  next();
});
app.use('/api/customer', createPostgresCustomerSettingsRouter({ database }));
app.use((error, _req, res, _next) => {
  res.status(error.status || 500).json({ error: error.expose ? error.message : 'Internal server error.' });
});
const server = app.listen(0, '127.0.0.1');
let baseUrl;

before(async () => {
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}/api/customer`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
});

async function request(path, options = {}) {
  return fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      ...(options.body instanceof Uint8Array ? { 'content-type': 'image/png' } : {}),
      ...(options.body && !(options.body instanceof Uint8Array) ? { 'content-type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
    body: options.body instanceof Uint8Array ? options.body : options.body,
  });
}

test('profile reads verified email and updates only the authenticated customer profile', async () => {
  const response = await request('/settings/profile');
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.data.emailVerified, true);
  assert.equal(payload.data.fullName, profile.full_name);

  const update = await request('/settings/profile', {
    method: 'PUT',
    body: JSON.stringify({
      fullName: 'Updated Customer',
      phone: '+251911123456',
      city: 'Bahir Dar',
      bio: 'Celebrating with family',
    }),
  });
  assert.equal(update.status, 200);
  const updateSql = statements.findLast((statement) => statement.sql.includes('UPDATE users SET full_name = $1'));
  assert.equal(updateSql.values[4], userId);
  assert.equal(updateSql.values[0], 'Updated Customer');

  const auditSql = statements.findLast((statement) => statement.sql.includes(
    'INSERT INTO audit_logs',
  ));
  assert.equal(auditSql.values[0], userId);
  assert.equal(auditSql.values[2], String(userId));
});

test('profile validation rejects arbitrary email changes and malformed fields', async () => {
  const response = await request('/settings/profile', {
    method: 'PUT',
    body: JSON.stringify({
      fullName: 'Customer Name',
      phone: '',
      city: '',
      bio: '',
      email: 'someone-else@example.test',
    }),
  });
  assert.equal(response.status, 400);
});

test('avatar upload validates image MIME and stores only for the signed-in customer', async () => {
  const response = await request('/settings/avatar', {
    method: 'POST',
    body: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  });
  assert.equal(response.status, 200);
  const update = statements.findLast((statement) => statement.sql.includes('SET profile_photo = $1'));
  assert.equal(update.values[4], userId);

  const invalid = await request('/settings/avatar', {
    method: 'POST',
    body: new Uint8Array([1, 2, 3]),
  });
  assert.equal(invalid.status, 400);
  const removed = await request('/settings/avatar', { method: 'DELETE' });
  assert.equal(removed.status, 204);
  assert.ok(statements.some((statement) => statement.sql.includes('profile_photo_url = NULL')));
});

test('notification and display preferences are saved with parameterized, customer-scoped SQL', async () => {
  const notifications = {
    bookings: { email: true, inApp: true, sms: false },
    payments: { email: false, inApp: true, sms: false },
    messages: { email: true, inApp: false, sms: false },
    announcements: { email: false, inApp: true, sms: false },
  };
  const saved = await request('/settings/notifications', {
    method: 'PUT',
    body: JSON.stringify({ preferences: notifications }),
  });
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).data.preferences, notifications);
  const unsupportedSms = await request('/settings/notifications', {
    method: 'PUT',
    body: JSON.stringify({
      preferences: {
        ...notifications,
        bookings: { ...notifications.bookings, sms: true },
      },
    }),
  });
  assert.equal(unsupportedSms.status, 400);
  const preferenceWrite = await request('/settings/preferences', {
    method: 'PUT',
    body: JSON.stringify({ currency: 'USD', dateFormat: 'yyyy-MM-dd', timezone: 'UTC' }),
  });
  assert.equal(preferenceWrite.status, 200);
  assert.deepEqual(savedPreferences, {
    default_currency: 'USD',
    date_format: 'yyyy-MM-dd',
    timezone: 'UTC',
  });
  const invalid = await request('/settings/preferences', {
    method: 'PUT',
    body: JSON.stringify({ currency: 'XYZ', dateFormat: 'bad', timezone: 'Not/A_Timezone' }),
  });
  assert.equal(invalid.status, 400);
});

test('session management preserves the current session and revokes only owned other sessions', async () => {
  revokedSessionIds = [];
  const listed = await request('/settings/sessions');
  const sessions = (await listed.json()).data;
  assert.equal(sessions.find((session) => session.current).id, '11');
  assert.equal(sessions.find((session) => session.current).device, 'Current browser');
  assert.equal(Object.hasOwn(sessions[0], 'token_hash'), false);

  const revoked = await request('/settings/sessions/12', { method: 'DELETE' });
  assert.equal(revoked.status, 200);
  assert.deepEqual(revokedSessionIds, ['12']);
  const sql = statements.findLast((statement) => statement.sql.includes('DELETE FROM user_sessions') && statement.sql.includes('RETURNING id'));
  assert.equal(sql.values[1], userId);
  assert.equal(sql.values[2], currentSessionHash);
});

test('password change uses bcrypt and invalidates all other sessions', async () => {
  const response = await request('/settings/password', {
    method: 'POST',
    body: JSON.stringify({
      currentPassword: 'ValidCurrentPassword1!',
      newPassword: 'A CompletelyNewPassword2!',
    }),
  });
  assert.equal(response.status, 200);
  assert.notEqual(passwordHash, storedPassword);
  assert.equal(await bcrypt.compare('A CompletelyNewPassword2!', passwordHash), true);
  assert.ok(revokedSessionIds.includes('other-sessions'));

  const invalid = await request('/settings/password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword: 'wrong', newPassword: 'AnotherNewPassword3!' }),
  });
  assert.equal(invalid.status, 400);
});

test('account deletion requires password, disables the account, revokes sessions, and writes an audit event', async () => {
  const invalid = await request('/account', {
    method: 'DELETE',
    body: JSON.stringify({ password: 'wrong-password' }),
  });
  assert.equal(invalid.status, 400);
  assert.equal(accountDisabled, false);

  const deleted = await request('/account', {
    method: 'DELETE',
    body: JSON.stringify({ password: 'A CompletelyNewPassword2!' }),
  });
  assert.equal(deleted.status, 200);
  assert.equal(accountDisabled, true);
  assert.ok(statements.some((statement) => statement.sql.includes("UPDATE users SET status = 'suspended'")));
  assert.ok(statements.some((statement) => statement.values.includes('customer.account_deletion_requested')));
  assert.match(deleted.headers.get('set-cookie') || '', /platform_session=/);
});

test('settings endpoints reject non-customer roles', async () => {
  role = 'provider';
  const response = await request('/settings/profile');
  role = 'customer';
  assert.equal(response.status, 403);
});

test('settings router is mounted before the legacy customer account router', () => {
  const settingsMount = appSource.indexOf('createPostgresCustomerSettingsRouter({ database: normalizedDatabase, storage })');
  const accountMount = appSource.indexOf('createPostgresCustomerAccountRouter({ database: normalizedDatabase })');
  assert.ok(settingsMount >= 0);
  assert.ok(accountMount > settingsMount);
});
