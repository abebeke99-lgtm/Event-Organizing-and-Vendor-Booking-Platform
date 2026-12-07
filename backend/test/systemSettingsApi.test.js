import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { once } from 'node:events';
import { createApp } from '../src/app.js';
import { hashToken } from '../src/lib/security.js';
import { ADMIN_TEST_PERMISSION_KEYS } from './adminPermissionFixture.js';

const adminToken = 'system-settings-test-session';
const readOnlyToken = 'system-settings-read-only-session';
const readOnlyPermissions = ADMIN_TEST_PERMISSION_KEYS.filter((permission) => permission !== 'system.settings.manage');
const storedSettings = [
  { setting_key: 'platform_name', setting_value: 'Test EventHub' },
  { setting_key: 'support_email', setting_value: 'support@example.com' },
  { setting_key: 'platform_status', setting_value: 'open' },
  { setting_key: 'maintenance_mode', setting_value: 'false' },
  { setting_key: 'public_registration_enabled', setting_value: 'true' },
];
const auditRecords = [];

const database = {
  async execute(statement, values = []) {
    if (statement.includes('FROM admin_sessions s')) {
      const permissions = values[0] === hashToken(adminToken)
        ? ADMIN_TEST_PERMISSION_KEYS
        : values[0] === hashToken(readOnlyToken) ? readOnlyPermissions : null;
      return [permissions ? [{
        id: 1,
        full_name: 'Settings Admin',
        email: 'admin@example.test',
        phone: null,
        status: 'active',
        roles: 'Admin',
        permission_keys: permissions,
      }] : [], []];
    }
    if (statement.includes('FROM services') && statement.includes('UNION SELECT currency')) {
      return [[{ currency: 'ETB' }], []];
    }
    if (statement.startsWith('SELECT setting_key, setting_value, updated_at FROM system_settings')) {
      return [storedSettings.filter((row) => values.includes(row.setting_key)), []];
    }
    if (statement.startsWith('SELECT setting_key, setting_value FROM system_settings')) {
      return [storedSettings.filter((row) => values.includes(row.setting_key)), []];
    }
    if (statement.startsWith('INSERT INTO system_settings')) {
      const [settingKey, settingValue] = values;
      const existing = storedSettings.find((row) => row.setting_key === settingKey);
      if (existing) existing.setting_value = settingValue;
      else storedSettings.push({ setting_key: settingKey, setting_value: settingValue });
      return [{ affectedRows: 1 }, []];
    }
    if (statement.startsWith('INSERT INTO audit_logs')) {
      auditRecords.push({ statement, values });
      return [{ insertId: auditRecords.length }, []];
    }
    return [[], []];
  },
  async query(statement, values = []) {
    if (statement.includes('SELECT s.public_id, s.user_id')) {
      return {
        rows: [{
          public_id: 17,
          user_id: 1,
          full_name: 'Settings Admin',
          email: 'admin@example.test',
          token_hash: hashToken(adminToken),
          ip_address: '127.0.0.1',
          user_agent: 'System Settings API Test',
          created_at: '2026-01-01T10:00:00.000Z',
          last_active_at: '2026-01-01T10:05:00.000Z',
          expires_at: '2026-01-01T18:00:00.000Z',
        }],
      };
    }
    if (statement.includes('admin_sessions s')) {
      const permissions = values[0] === hashToken(adminToken)
        ? ADMIN_TEST_PERMISSION_KEYS
        : values[0] === hashToken(readOnlyToken) ? readOnlyPermissions : null;
      return {
        rows: permissions ? [{
          id: 1,
          full_name: 'Settings Admin',
          email: 'admin@example.test',
          phone: null,
          status: 'active',
          roles: 'Admin',
          permission_keys: permissions,
        }] : [],
      };
    }
    if (statement.startsWith('SELECT setting_key, setting_value FROM system_settings')) {
      return {
        rows: values.length
          ? storedSettings.filter((row) => values.includes(row.setting_key))
          : storedSettings,
      };
    }
    return { rows: [] };
  },
  async getConnection() {
    return {
      execute: (...args) => database.execute(...args),
      async beginTransaction() {},
      async commit() {},
      async rollback() {},
      release() {},
    };
  },
};

const app = createApp({
  database,
  accountVerificationEmailConfiguration: {
    host: '',
    port: '',
    user: '',
    password: '',
    from: '',
    secure: false,
  },
});
const server = app.listen(0, '127.0.0.1');
let baseUrl;

before(async () => {
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
});

test('public availability returns only non-sensitive system settings', async () => {
  const response = await fetch(`${baseUrl}/api/platform/availability`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    data: {
      platformName: 'Test EventHub',
      platformDescription: 'Event organizing and vendor booking platform.',
      maintenanceMode: false,
      maintenanceMessage: 'We are performing scheduled maintenance. Please check back soon.',
      maintenanceEstimatedReturn: null,
      publicRegistrationEnabled: true,
      defaultRegistrationRole: 'customer',
      emailVerificationConfigured: false,
      supportEmail: 'support@example.com',
      supportPhone: '+251986481821',
      brandingLogoUrl: '',
      platformLocale: 'am',
      platformCurrency: 'ETB',
      reportTimezone: 'Africa/Addis_Ababa',
    },
    maintenance: false,
  });
});

test('public availability returns safe defaults when the optional settings table is missing', async () => {
  const missingTableError = Object.assign(
    new Error('relation "system_settings" does not exist'),
    { code: '42P01', table: 'system_settings' },
  );
  const fallbackApp = createApp({
    databaseDialect: 'postgres',
    database: {
      dialect: 'postgres',
      async query(statement) {
        if (statement.includes('FROM system_settings')) throw missingTableError;
        return { rows: [] };
      },
    },
  });
  const fallbackServer = fallbackApp.listen(0, '127.0.0.1');
  await once(fallbackServer, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${fallbackServer.address().port}/api/platform/availability`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.data.platformName, 'EventHub');
    assert.equal(body.data.publicRegistrationEnabled, true);
    assert.equal(body.data.maintenanceMode, false);
  } finally {
    await new Promise((resolve, reject) => {
      fallbackServer.close((error) => error ? reject(error) : resolve());
      fallbackServer.closeAllConnections();
    });
  }
});

test('settings reads and updates require administrator authentication', async () => {
  const requests = [
    fetch(`${baseUrl}/api/admin/settings`),
    fetch(`${baseUrl}/api/admin/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform_name: 'Unauthorized update' }),
    }),
    fetch(`${baseUrl}/api/admin/settings/reset`, { method: 'POST' }),
  ];

  for (const response of await Promise.all(requests)) {
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: 'Authentication required.' });
  }
});

test('settings reads and writes require system.settings.manage', async () => {
  const headers = { Cookie: `admin_session=${readOnlyToken}`, 'Content-Type': 'application/json' };
  const read = await fetch(`${baseUrl}/api/admin/settings`, { headers });
  const write = await fetch(`${baseUrl}/api/admin/settings`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ platform_name: 'Not allowed' }),
  });

  assert.equal(read.status, 403);
  assert.equal(write.status, 403);
});

test('security settings return active session metadata without exposing session tokens', async () => {
  const headers = { Cookie: `admin_session=${adminToken}` };
  const response = await fetch(`${baseUrl}/api/admin/settings/security`, { headers });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.twoFactorAvailable, false);
  assert.equal(result.sessions.length, 1);
  assert.deepEqual(result.sessions[0], {
    id: '17',
    userId: '1',
    administrator: 'Settings Admin',
    device: 'Unknown browser on unknown device',
    ip: '127.0.0.*',
    createdAt: '2026-01-01T10:00:00.000Z',
    lastActiveAt: '2026-01-01T10:05:00.000Z',
    expiresAt: '2026-01-01T18:00:00.000Z',
    current: true,
  });
  assert.equal(JSON.stringify(result).includes('token_hash'), false);
  assert.equal(JSON.stringify(result).includes(adminToken), false);
});

test('administrator settings updates validate, persist, reload, and write an audit entry', async () => {
  const headers = { Cookie: `admin_session=${adminToken}`, 'Content-Type': 'application/json' };
  const unconfirmed = await fetch(`${baseUrl}/api/admin/settings`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ booking_cancellation_cutoff_hours: 36 }),
  });
  assert.equal(unconfirmed.status, 409);

  const invalid = await fetch(`${baseUrl}/api/admin/settings`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ platform_locale: 'fr', confirmConsequential: true }),
  });
  assert.equal(invalid.status, 400);

  const saved = await fetch(`${baseUrl}/api/admin/settings`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({
      booking_cancellation_cutoff_hours: 36,
      support_email: 'contact@example.test',
      support_phone: '+1 555 0100',
      support_hours: 'Weekdays',
      social_links: JSON.stringify([{ label: 'Site', url: 'https://example.test' }]),
      office_name: 'EventHub HQ',
      office_latitude: 9.03,
      office_longitude: 38.74,
      confirmConsequential: true,
    }),
  });
  assert.equal(saved.status, 200);
  const savedSettings = (await saved.json()).data;
  assert.equal(savedSettings.booking_cancellation_cutoff_hours, 36);
  assert.equal(savedSettings.office_name, 'EventHub HQ');
  assert.equal(savedSettings.office_latitude, 9.03);
  assert.equal(savedSettings.office_longitude, 38.74);
  assert.equal(savedSettings.support_email, 'contact@example.test');
  assert.equal(savedSettings.support_phone, '+15550100');
  assert.equal(savedSettings.support_hours, 'Weekdays');
  assert.equal(JSON.parse(savedSettings.social_links)[0].label, 'Site');
  assert.equal(storedSettings.find((row) => row.setting_key === 'booking_cancellation_cutoff_hours').setting_value, '36');
  assert.equal(storedSettings.find((row) => row.setting_key === 'office_latitude').setting_value, '9.03');
  assert.equal(auditRecords.length, 1);
  assert.equal(auditRecords[0].values[1], 'settings.updated');
  assert.ok(JSON.parse(auditRecords[0].values[4]).changes.some(({ key }) => key === 'office_latitude'));

  const reloaded = await fetch(`${baseUrl}/api/admin/settings`, { headers });
  assert.equal(reloaded.status, 200);
  const result = await reloaded.json();
  assert.equal(result.settings.booking_cancellation_cutoff_hours, 36);
  assert.equal(result.configuration.payments.state, 'pending_integration');
  assert.equal(JSON.stringify(result).includes('secret'), false);
});

test('settings reset requires explicit confirmation and restores safe defaults', async () => {
  const headers = { Cookie: `admin_session=${adminToken}`, 'Content-Type': 'application/json' };
  const unconfirmed = await fetch(`${baseUrl}/api/admin/settings/reset`, {
    method: 'POST',
    headers,
    body: JSON.stringify({}),
  });
  assert.equal(unconfirmed.status, 400);

  const reset = await fetch(`${baseUrl}/api/admin/settings/reset`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ confirm: true }),
  });
  assert.equal(reset.status, 200);
  assert.equal((await reset.json()).data.platform_name, 'EventHub');
  assert.equal(auditRecords.length, 2);
});
