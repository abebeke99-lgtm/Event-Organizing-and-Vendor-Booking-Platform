import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import express from 'express';
import { once } from 'node:events';
import { test } from 'node:test';
import { createPostgresAdminSettingsRouter } from '../src/routes/postgresAdminSettings.js';
import { DEFAULT_SYSTEM_SETTINGS } from '../src/lib/systemSettings.js';
import { ADMIN_TEST_PERMISSION_KEYS } from './adminPermissionFixture.js';

function createDatabase({
  failAudit = false,
  passwordHash = null,
  adminEmail = 'admin@example.test',
  notificationTableAvailable = true,
} = {}) {
  const settings = new Map([
    ['platform_name', { setting_value: 'Test EventHub', updated_at: null }],
    ['platform_description', { setting_value: 'Initial description', updated_at: null }],
    ['maintenance_mode', { setting_value: 'false', updated_at: null }],
    ['public_registration_enabled', { setting_value: 'true', updated_at: null }],
  ]);
  const auditRows = [];
  const integrationTestResults = new Map();

  function makeExecutor(settingRows, audits, testResults) {
    return {
      async query(sql, values = []) {
        if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
        if (sql === 'SELECT 1 FROM notifications LIMIT 1') {
          if (!notificationTableAvailable) {
            throw Object.assign(new Error('Notifications table is unavailable.'), { code: '42P01' });
          }
          return { rows: [] };
        }
        if (sql.includes('FROM integration_test_results')) return { rows: [...testResults.values()] };
        if (sql.startsWith('INSERT INTO integration_test_results')) {
          const [integration_key, status, tested_at, duration_ms, safe_message, tested_by] = values;
          testResults.set(integration_key, {
            integration_key, status, tested_at, duration_ms, safe_message, tested_by,
          });
          return { rows: [] };
        }
        if (sql.includes('FROM users') && sql.includes('password_hash')) {
          return { rows: passwordHash ? [{ password_hash: passwordHash }] : [] };
        }
        if (sql.includes('FROM users') && sql.includes('SELECT email')) {
          return { rows: [{ email: adminEmail }] };
        }
        if (sql.includes('FROM system_settings')) {
          return {
            rows: values
              .filter((key) => settingRows.has(key))
              .map((key) => ({ setting_key: key, ...settingRows.get(key) })),
          };
        }
        if (sql.includes('FROM services')) {
          return { rows: [{ currency: 'ETB' }, { currency: 'usd' }, { currency: 'bad-value' }] };
        }
        if (sql.startsWith('INSERT INTO system_settings')) {
          const [key, value] = values;
          settingRows.set(key, { setting_value: value, updated_at: new Date() });
          return { rows: [] };
        }
        if (sql.startsWith('INSERT INTO audit_logs')) {
          if (failAudit) throw new Error('test audit persistence failure');
          audits.push({ values });
          return { rows: [] };
        }
        throw new Error(`Unexpected PostgreSQL query: ${sql}`);
      },
    };
  }

  const database = {
    dialect: 'postgres',
    ...makeExecutor(settings, auditRows, integrationTestResults),
    async inTransaction(work) {
      const transactionalSettings = new Map(settings);
      const transactionalAudits = [...auditRows];
      const transactionalIntegrationTests = new Map(integrationTestResults);
      const result = await work(makeExecutor(
        transactionalSettings,
        transactionalAudits,
        transactionalIntegrationTests,
      ));
      settings.clear();
      for (const [key, value] of transactionalSettings) settings.set(key, value);
      auditRows.splice(0, auditRows.length, ...transactionalAudits);
      integrationTestResults.clear();
      for (const [key, value] of transactionalIntegrationTests) integrationTestResults.set(key, value);
      return result;
    },
  };
  return { database, settings, auditRows, integrationTestResults };
}

async function createServer(database, {
  permissions = ADMIN_TEST_PERMISSION_KEYS,
  authenticated = true,
  emailVerificationConfiguration,
  integrationCheck,
  environment = {},
} = {}) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (authenticated) {
      req.admin = { id: 41 };
      req.user = { permissions };
    }
    next();
  });
  app.use('/api/admin', createPostgresAdminSettingsRouter({
    database,
    emailVerificationConfiguration,
    integrationCheck,
    environment,
  }));
  app.use((error, _req, res, _next) => res.status(500).json({ error: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { app, server, baseUrl: `http://127.0.0.1:${server.address().port}/api/admin` };
}

test('email verification status is permission-protected and exposes only a safe status', async (context) => {
  const { database } = createDatabase();
  const allowed = await createServer(database, {
    emailVerificationConfiguration: () => ({
      configured: false,
      missingOrInvalidVariables: ['SMTP_PASSWORD'],
      smtpConfiguration: { password: 'must not be returned' },
    }),
  });
  const denied = await createServer(database, { permissions: [] });
  const unauthenticated = await createServer(database, { authenticated: false });
  context.after(async () => {
    await Promise.all([allowed.server, denied.server, unauthenticated.server].map(
      (server) => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
    ));
  });

  const response = await fetch(`${allowed.baseUrl}/settings/email-verification-status`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    emailVerificationConfigured: false,
    emailStatus: 'not_configured',
  });
  assert.equal((await fetch(`${denied.baseUrl}/settings/email-verification-status`)).status, 403);
  assert.equal((await fetch(`${unauthenticated.baseUrl}/settings/email-verification-status`)).status, 403);
  assert.equal((await fetch(`${allowed.baseUrl}/email-verification-status`)).status, 404);
});

test('notification channel status checks storage and email, and reports unsupported SMS without exposing values', async (context) => {
  const { database, integrationTestResults } = createDatabase();
  integrationTestResults.set('email', {
    integration_key: 'email',
    status: 'failed',
    tested_at: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
    duration_ms: 120,
    safe_message: 'SMTP connection failed.',
    tested_by: 41,
  });
  const smtpPassword = 'do-not-return-this-smtp-password';
  const server = await createServer(database, {
    environment: {
      SMTP_HOST: 'private-smtp.example.test',
      SMTP_PORT: '587',
      SMTP_USER: 'private-smtp-user',
      SMTP_PASSWORD: smtpPassword,
      SMTP_FROM: 'private-sender@example.test',
      OTP_EMAIL_SECRET: 'private-otp-secret',
      OTP_EXPIRY_MINUTES: '15',
    },
    emailVerificationConfiguration: () => ({
      configured: true,
      missingOrInvalidVariables: [],
      smtpConfiguration: { password: smtpPassword },
    }),
  });
  const denied = await createServer(database, { permissions: [] });
  context.after(async () => {
    await Promise.all([server.server, denied.server].map((instance) => new Promise((resolve, reject) => {
      instance.close((error) => error ? reject(error) : resolve());
    })));
  });

  const response = await fetch(`${server.baseUrl}/settings/notification-channel-status`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.channels.inApp.status, 'configured');
  assert.equal(body.channels.email.status, 'needs_attention');
  assert.equal(body.channels.email.configured, true);
  assert.equal(body.channels.sms.status, 'not_supported');
  assert.equal(body.channels.sms.reason, 'This deployment has no SMS provider.');
  const serialized = JSON.stringify(body);
  for (const secret of [smtpPassword, 'private-smtp.example.test', 'private-smtp-user', 'private-sender@example.test', 'private-otp-secret']) {
    assert.equal(serialized.includes(secret), false);
  }
  assert.equal(serialized.includes('SMTP_PASSWORD'), false);
  assert.equal((await fetch(`${denied.baseUrl}/settings/notification-channel-status`)).status, 403);

  const verificationResponse = await fetch(`${server.baseUrl}/settings/email-verification-status`);
  assert.deepEqual(await verificationResponse.json(), {
    emailVerificationConfigured: true,
    emailStatus: 'needs_attention',
  });
});

test('notification channel status explains unavailable storage and an unconfigured email provider', async (context) => {
  const { database } = createDatabase({ notificationTableAvailable: false });
  const server = await createServer(database);
  context.after(() => new Promise((resolve, reject) => {
    server.server.close((error) => error ? reject(error) : resolve());
  }));

  const response = await fetch(`${server.baseUrl}/settings/notification-channel-status`);
  assert.equal(response.status, 200);
  const { channels } = await response.json();
  assert.equal(channels.inApp.status, 'not_configured');
  assert.equal(channels.inApp.reason, 'The notifications table is unavailable.');
  assert.equal(channels.email.status, 'not_configured');
  assert.equal(channels.email.effect, 'Notifications are delivered in-app only until email is configured.');
  assert.equal(channels.sms.status, 'not_supported');
});

test('notification channel status reports configured email only when the registry validates it', async (context) => {
  const { database } = createDatabase();
  const server = await createServer(database, {
    environment: {
      SMTP_HOST: 'smtp.example.test',
      SMTP_PORT: '587',
      SMTP_USER: 'eventhub',
      SMTP_PASSWORD: 'smtp-password',
      SMTP_FROM: 'EventHub <mail@example.test>',
      OTP_EMAIL_SECRET: 'otp-secret',
      OTP_EXPIRY_MINUTES: '15',
    },
    emailVerificationConfiguration: () => ({
      configured: true,
      missingOrInvalidVariables: [],
    }),
  });
  context.after(() => new Promise((resolve, reject) => {
    server.server.close((error) => error ? reject(error) : resolve());
  }));

  const response = await fetch(`${server.baseUrl}/settings/notification-channel-status`);
  assert.equal(response.status, 200);
  const { channels } = await response.json();
  assert.equal(channels.email.status, 'configured');
  assert.equal(channels.email.configured, true);
});

test('integration status and database checks use the protected server endpoints', async (context) => {
  const { database } = createDatabase();
  const allowed = await createServer(database);
  const denied = await createServer(database, { permissions: [] });
  context.after(async () => {
    await Promise.all([allowed.server, denied.server].map(
      (server) => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
    ));
  });

  const response = await fetch(`${allowed.baseUrl}/integrations`);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.data.map(({ id }) => id), ['email', 'google', 'microsoft', 'payment', 'r2']);
  assert.deepEqual(result.data.find(({ id }) => id === 'r2').missingVariables, [
    'R2_ACCOUNT_ID',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_BUCKET_NAME',
  ]);
  assert.equal(JSON.stringify(result).includes('R2_SECRET_ACCESS_KEY='), false);
  assert.equal((await fetch(`${allowed.baseUrl}/system/database`)).status, 200);
  assert.equal((await fetch(`${denied.baseUrl}/system/database`)).status, 403);
  assert.equal((await fetch(`${allowed.baseUrl}/integrations/not-allowed/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentPassword: 'anything' }),
  })).status, 400);
});

test('test email can only be sent to the signed-in administrator and audit data stays safe', async (context) => {
  const passwordHash = await bcrypt.hash('current-admin-password', 4);
  const { database, auditRows, integrationTestResults } = createDatabase({ passwordHash });
  const server = await createServer(database, {
    emailVerificationConfiguration: () => ({
      configured: true,
      missingOrInvalidVariables: [],
      smtpConfiguration: { password: 'must-not-be-returned' },
    }),
  });
  const sentMessages = [];
  server.app.locals.notificationServices = {
    emailSender: async (message) => { sentMessages.push(message); },
  };
  context.after(() => new Promise((resolve, reject) => server.server.close((error) => error ? reject(error) : resolve())));

  const injectedRecipient = await fetch(`${server.baseUrl}/integrations/email/send-test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentPassword: 'current-admin-password', email: 'other@example.test' }),
  });
  assert.equal(injectedRecipient.status, 400);
  assert.equal(sentMessages.length, 0);

  const response = await fetch(`${server.baseUrl}/integrations/email/send-test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentPassword: 'current-admin-password' }),
  });
  assert.equal(response.status, 200);
  assert.equal(sentMessages.length, 1);
  assert.equal(sentMessages[0].email, 'admin@example.test');
  assert.equal(integrationTestResults.get('email').status, 'working');
  assert.equal(auditRows.at(-1).values[1], 'system.integration_tested');
  assert.equal(auditRows.at(-1).values[4].includes('admin@example.test'), false);
  assert.equal(auditRows.at(-1).values[4].includes('must-not-be-returned'), false);
});

test('PostgreSQL admin settings read defaults and configuration with filtered currencies', async (context) => {
  const { database } = createDatabase();
  const { server, baseUrl } = await createServer(database);
  context.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));

  const response = await fetch(`${baseUrl}/settings`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.settings.platform_name, 'Test EventHub');
  assert.equal(body.settings.support_email, DEFAULT_SYSTEM_SETTINGS.support_email);
  assert.deepEqual(body.configuration.payments.supportedCurrencies, ['ETB', 'USD']);
  assert.equal(body.configuration.payments.state, 'pending_integration');
  assert.ok(body.data.every((row) => Object.hasOwn(row, 'updated_at')));
});

test('PostgreSQL admin settings validate permissions and consequential confirmations', async (context) => {
  const { database } = createDatabase();
  const serverWithPermission = await createServer(database);
  const serverWithoutPermission = await createServer(database, { permissions: [] });
  context.after(async () => {
    await Promise.all([serverWithPermission.server, serverWithoutPermission.server].map(
      (server) => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
    ));
  });

  const denied = await fetch(`${serverWithoutPermission.baseUrl}/settings`);
  assert.equal(denied.status, 403);
  const deniedOfficeWrite = await fetch(`${serverWithoutPermission.baseUrl}/settings`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      office_name: 'Test Office',
      office_directions_url: 'https://maps.example.test/test-office',
    }),
  });
  assert.equal(deniedOfficeWrite.status, 403);
  const invalid = await fetch(`${serverWithPermission.baseUrl}/settings`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ unknown_setting: true }),
  });
  assert.equal(invalid.status, 400);
  const unconfirmed = await fetch(`${serverWithPermission.baseUrl}/settings`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ booking_cancellation_cutoff_hours: 36 }),
  });
  assert.equal(unconfirmed.status, 409);
  assert.deepEqual((await unconfirmed.json()).keys, ['booking_cancellation_cutoff_hours']);
});

test('PostgreSQL admin settings persist transactionally and reset only with explicit confirmation', async (context) => {
  const { database, settings, auditRows } = createDatabase();
  const { app, server, baseUrl } = await createServer(database);
  context.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));

  const patch = await fetch(`${baseUrl}/settings`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ platform_description: 'Updated description' }),
  });
  assert.equal(patch.status, 200);
  assert.equal((await patch.json()).data.platform_description, 'Updated description');
  assert.equal(settings.get('platform_description').setting_value, 'Updated description');
  assert.equal(auditRows.at(-1).values[1], 'settings.updated');
  assert.equal(app.locals.systemSettings.platform_description, 'Updated description');

  const officeUpdate = await fetch(`${baseUrl}/settings`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      office_name: 'Test Office',
      support_address: 'Test Address',
      office_latitude: 9.03,
      office_longitude: 38.74,
      office_directions_url: 'https://maps.example.test/test-office',
    }),
  });
  assert.equal(officeUpdate.status, 200);
  const officeSettings = (await officeUpdate.json()).data;
  assert.equal(officeSettings.office_name, 'Test Office');
  assert.equal(officeSettings.office_directions_url, 'https://maps.example.test/test-office');
  assert.equal(settings.get('office_latitude').setting_value, '9.03');
  assert.equal(auditRows.at(-1).values[1], 'settings.updated');

  const unconfirmedReset = await fetch(`${baseUrl}/settings/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: false }),
  });
  assert.equal(unconfirmedReset.status, 400);
  const reset = await fetch(`${baseUrl}/settings/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true }),
  });
  assert.equal(reset.status, 200);
  assert.equal(settings.get('platform_description').setting_value, DEFAULT_SYSTEM_SETTINGS.platform_description);
  assert.equal(auditRows.at(-1).values[1], 'settings.reset');
});

test('PostgreSQL admin settings roll back writes when audit persistence fails', async (context) => {
  const { database, settings, auditRows } = createDatabase({ failAudit: true });
  const { app, server, baseUrl } = await createServer(database);
  context.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));

  const response = await fetch(`${baseUrl}/settings`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ platform_description: 'Must roll back' }),
  });
  assert.equal(response.status, 500);
  assert.equal(settings.get('platform_description').setting_value, 'Initial description');
  assert.equal(auditRows.length, 0);
  assert.equal(app.locals.systemSettings, undefined);
});

test('PostgreSQL admin single-setting updates parse booleans and require confirmation for consequential values', async (context) => {
  const { database, settings } = createDatabase();
  const { server, baseUrl } = await createServer(database);
  context.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));

  const unconfirmed = await fetch(`${baseUrl}/settings/public_registration_enabled`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ value: 'false' }),
  });
  assert.equal(unconfirmed.status, 409);
  const saved = await fetch(`${baseUrl}/settings/public_registration_enabled`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ value: 'false', confirmConsequential: true }),
  });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).data.setting_value, false);
  assert.equal(settings.get('public_registration_enabled').setting_value, 'false');
});
