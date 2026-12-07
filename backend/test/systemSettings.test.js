import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_SYSTEM_SETTINGS,
  mergeSystemSettings,
  parseStoredSystemSetting,
  serializeSystemSettingValue,
  systemSettingsPatchSchema,
  loadSystemSettings,
} from '../src/lib/systemSettings.js';
import { requirePlatformAvailable } from '../src/middleware/rbac.js';

function createMiddlewareResponse() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test('system settings accept typed, supported settings and preserve false values', () => {
  const parsed = systemSettingsPatchSchema.safeParse({
    support_email: 'events@example.com',
    maintenance_mode: false,
    public_registration_enabled: false,
    default_registration_role: 'customer',
  });

  assert.equal(parsed.success, true);
  assert.deepEqual(parsed.data, {
    support_email: 'events@example.com',
    maintenance_mode: false,
    public_registration_enabled: false,
    default_registration_role: 'customer',
  });
  assert.equal(serializeSystemSettingValue(false), 'false');
});

test('system settings reject unsupported fields, privileged public roles, and invalid values', () => {
  for (const settings of [
    { secret_key: 'do-not-store-here' },
    { default_registration_role: 'admin' },
    { default_registration_role: 'provider' },
    { platform_status: 'paused' },
    { support_email: 'not-an-email' },
    { maintenance_message: '' },
    { support_phone: 'phone<script>' },
  ]) {
    assert.equal(systemSettingsPatchSchema.safeParse(settings).success, false);
  }
});

test('social link settings require a bounded array of HTTPS links', () => {
  assert.equal(systemSettingsPatchSchema.safeParse({
    social_links: JSON.stringify([{ label: 'Site', url: 'https://example.com' }]),
  }).success, true);
  assert.equal(systemSettingsPatchSchema.safeParse({
    social_links: JSON.stringify([{ label: 'Unsafe', url: 'javascript:alert(1)' }]),
  }).success, false);
  assert.equal(systemSettingsPatchSchema.safeParse({ social_links: '{}' }).success, false);
});

test('Ethiopian phone settings normalize to E.164', () => {
  assert.equal(systemSettingsPatchSchema.parse({ support_phone: '0912345678' }).support_phone, '+251912345678');
  assert.equal(systemSettingsPatchSchema.parse({ support_phone: '0712345678' }).support_phone, '+251712345678');
  assert.equal(systemSettingsPatchSchema.parse({ support_phone: '251912345678' }).support_phone, '+251912345678');
});

test('currencies in use must include the platform currency', () => {
  assert.equal(systemSettingsPatchSchema.safeParse({
    platform_currency: 'ETB',
    currencies_in_use: '["ETB","USD"]',
  }).success, true);
  assert.equal(systemSettingsPatchSchema.safeParse({
    platform_currency: 'ETB',
    currencies_in_use: '["USD"]',
  }).success, false);
});

test('office location settings require a numeric coordinate pair within geographic bounds', () => {
  assert.equal(DEFAULT_SYSTEM_SETTINGS.office_name, '');
  assert.equal(DEFAULT_SYSTEM_SETTINGS.office_latitude, '');
  assert.equal(DEFAULT_SYSTEM_SETTINGS.office_longitude, '');
  assert.equal(DEFAULT_SYSTEM_SETTINGS.office_directions_url, '');

  for (const coordinates of [
    { office_latitude: -90, office_longitude: -180 },
    { office_latitude: 90, office_longitude: 180 },
    { office_latitude: 9.03, office_longitude: 38.74 },
    { office_latitude: '', office_longitude: '' },
  ]) {
    assert.equal(systemSettingsPatchSchema.safeParse(coordinates).success, true);
  }
  for (const coordinates of [
    { office_latitude: 90.01, office_longitude: 0 },
    { office_latitude: 0, office_longitude: -180.01 },
    { office_latitude: '9.03', office_longitude: 38.74 },
    { office_latitude: 'north', office_longitude: 38.74 },
    { office_latitude: 9.03 },
    { office_longitude: 38.74 },
    { office_latitude: '', office_longitude: 38.74 },
  ]) {
    assert.equal(systemSettingsPatchSchema.safeParse(coordinates).success, false);
  }
});

test('Amharic is the default platform locale', () => {
  assert.equal(DEFAULT_SYSTEM_SETTINGS.platform_locale, 'am');
  assert.equal(mergeSystemSettings([]).platform_locale, 'am');
  assert.equal(mergeSystemSettings([{ setting_key: 'platform_locale', setting_value: 'en' }]).platform_locale, 'en');
});

test('support contact defaults are present in Admin System Settings', () => {
  assert.equal(DEFAULT_SYSTEM_SETTINGS.support_phone, '+251986481821');
  assert.equal(DEFAULT_SYSTEM_SETTINGS.support_email, 'bekelea906@gmail.com');
  assert.equal(systemSettingsPatchSchema.safeParse({
    support_phone: DEFAULT_SYSTEM_SETTINGS.support_phone,
    support_email: DEFAULT_SYSTEM_SETTINGS.support_email,
  }).success, true);
});

test('public contact setting strings are sanitized before persistence', () => {
  const parsed = systemSettingsPatchSchema.parse({
    office_name: '  EventHub\u0000 Office  ',
    support_address: ' Main\u0000 Street ',
    office_directions_url: '  https://maps.example.test/eventhub\u0000 ',
    social_links: JSON.stringify([{ label: '  Profile\u0000 ', url: 'https://example.com/\u0000profile' }]),
  });

  assert.equal(parsed.office_name, 'EventHub Office');
  assert.equal(parsed.support_address, 'Main Street');
  assert.equal(parsed.office_directions_url, 'https://maps.example.test/eventhub');
  assert.deepEqual(JSON.parse(parsed.social_links), [
    { label: 'Profile', url: 'https://example.com/profile' },
  ]);
});

test('office directions URL accepts HTTPS only and enforces a length limit', () => {
  for (const url of [
    'javascript:alert(1)',
    'data:text/html,unsafe',
    'http://maps.example.test/office',
    'https://user:password@maps.example.test/office',
    `https://maps.example.test/${'x'.repeat(500)}`,
  ]) {
    assert.equal(systemSettingsPatchSchema.safeParse({ office_directions_url: url }).success, false);
  }
  assert.equal(systemSettingsPatchSchema.safeParse({
    office_directions_url: 'https://maps.example.test/office',
  }).success, true);
});

test('dashboard promo settings are configurable and restrict unsafe URLs', () => {
  const parsed = systemSettingsPatchSchema.safeParse({
    dashboard_promo_image_url: 'https://cdn.example.test/banner.jpg',
    dashboard_promo_title: 'Platform update',
    dashboard_promo_description: 'Configured platform information.',
    dashboard_promo_button_label: 'Learn more',
    dashboard_promo_button_url: '/admin/homepage-content',
  });
  assert.equal(parsed.success, true);
  assert.equal(DEFAULT_SYSTEM_SETTINGS.dashboard_promo_image_url, '');
  assert.equal(DEFAULT_SYSTEM_SETTINGS.dashboard_promo_button_url, '');
  for (const url of ['javascript:alert(1)', '//outside.example.test', 'http://example.test']) {
    assert.equal(systemSettingsPatchSchema.safeParse({
      dashboard_promo_button_url: url,
    }).success, false);
  }
});

test('stored settings merge with safe defaults and parse boolean values strictly', () => {
  const settings = mergeSystemSettings([
    { setting_key: 'maintenance_mode', setting_value: 'true' },
    { setting_key: 'public_registration_enabled', setting_value: 'false' },
    { setting_key: 'unrecognized_secret', setting_value: 'hidden' },
  ]);

  assert.equal(settings.maintenance_mode, true);
  assert.equal(settings.public_registration_enabled, false);
  assert.equal(settings.platform_name, DEFAULT_SYSTEM_SETTINGS.platform_name);
  assert.equal(settings.office_latitude, '');
  assert.equal('unrecognized_secret' in settings, false);
  assert.throws(() => parseStoredSystemSetting('maintenance_mode', 'enabled'), /is invalid/);
  assert.equal(parseStoredSystemSetting('office_latitude', '9.03'), 9.03);
  assert.throws(() => mergeSystemSettings([
    { setting_key: 'office_latitude', setting_value: '9.03' },
  ]), /both be configured/);
});

test('system settings loader only queries recognized keys using SQL parameters', async () => {
  let query;
  const settings = await loadSystemSettings({
    async execute(statement, values) {
      query = { statement, values };
      return [[{ setting_key: 'platform_status', setting_value: 'maintenance' }], []];
    },
  }, ['platform_status', 'unknown_key']);

  assert.match(query.statement, /setting_key IN \(\?\)/);
  assert.deepEqual(query.values, ['platform_status']);
  assert.equal(settings.platform_status, 'maintenance');
  assert.equal(settings.maintenance_mode, false);
});

test('system settings loader uses PostgreSQL placeholders and result rows', async () => {
  let query;
  const settings = await loadSystemSettings({
    dialect: 'postgres',
    async query(statement, values) {
      query = { statement, values };
      return {
        rows: [
          { setting_key: 'platform_status', setting_value: 'maintenance' },
          { setting_key: 'maintenance_mode', setting_value: false },
        ],
      };
    },
  }, ['platform_status', 'maintenance_mode', 'unknown_key']);

  assert.match(query.statement, /setting_key IN \(\$1, \$2\)/);
  assert.deepEqual(query.values, ['platform_status', 'maintenance_mode']);
  assert.equal(settings.platform_status, 'maintenance');
  assert.equal(settings.maintenance_mode, false);
});

test('maintenance middleware blocks public operations with the configured message', async () => {
  const req = {
    path: '/events',
    app: {
      locals: {
        database: {
          async execute() {
            return [[
              { setting_key: 'platform_status', setting_value: 'open' },
              { setting_key: 'maintenance_mode', setting_value: 'true' },
              { setting_key: 'maintenance_message', setting_value: 'Back shortly.' },
            ], []];
          },
        },
      },
    },
  };
  const res = createMiddlewareResponse();
  let continued = false;

  await requirePlatformAvailable(req, res, () => { continued = true; });

  assert.equal(continued, false);
  assert.equal(res.statusCode, 503);
  assert.deepEqual(res.body, { error: 'Platform maintenance', message: 'Back shortly.' });
});

test('maintenance middleware shares concurrent platform settings reads', async () => {
  let queryCount = 0;
  const app = {
    locals: {
      database: {
        dialect: 'postgres',
        async query() {
          queryCount += 1;
          await new Promise((resolve) => setTimeout(resolve, 5));
          return { rows: [{ setting_key: 'platform_status', setting_value: 'open' }] };
        },
      },
    },
  };
  let continued = 0;

  await Promise.all(Array.from({ length: 5 }, () => requirePlatformAvailable(
    { path: '/events', app },
    createMiddlewareResponse(),
    () => { continued += 1; },
  )));

  assert.equal(queryCount, 1);
  assert.equal(continued, 5);
});

test('maintenance middleware allows logout and keeps API traffic available when settings cannot load', async () => {
  const logoutReq = { path: '/logout', app: { locals: {} } };
  let logoutContinued = false;
  await requirePlatformAvailable(logoutReq, createMiddlewareResponse(), () => { logoutContinued = true; });
  assert.equal(logoutContinued, true);

  const databaseError = new Error('Settings database unavailable.');
  let continued = false;
  await requirePlatformAvailable({
    path: '/events',
    app: { locals: { database: { async execute() { throw databaseError; } } } },
  }, createMiddlewareResponse(), () => { continued = true; });
  assert.equal(continued, true);
});

test('maintenance middleware leaves platform availability reachable', async () => {
  const req = { path: '/availability', app: { locals: {} } };
  let continued = false;
  await requirePlatformAvailable(req, createMiddlewareResponse(), () => { continued = true; });
  assert.equal(continued, true);
});

test('maintenance middleware allows mounted platform availability and logout routes', async () => {
  for (const [baseUrl, path] of [
    ['/api', '/platform/availability'],
    ['/api/platform', '/availability'],
    ['/api', '/platform/logout'],
  ]) {
    let continued = false;
    await requirePlatformAvailable(
      { baseUrl, path, app: { locals: {} } },
      createMiddlewareResponse(),
      () => { continued = true; },
    );
    assert.equal(continued, true, `${baseUrl}${path} should remain reachable`);
  }
});
