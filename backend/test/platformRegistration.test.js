import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { once } from 'node:events';
import { createApp } from '../src/app.js';

function createDatabase() {
  const usersByEmail = new Map();
  const sessionsByHash = new Map();
  const roleAssignments = [];
  const audits = [];
  const vendorProfiles = [];
  const roleIds = { customer: 3, provider: 4 };
  const roleNames = { 3: 'customer', 4: 'provider' };
  let nextUserId = 10;

  async function execute(sql, values = []) {
    if (sql.includes('FROM system_settings')) {
      const settings = values.flatMap((key) => {
        if (key === 'public_registration_enabled') {
          return [{ setting_key: key, setting_value: 'true' }];
        }
        if (key === 'notify_admin_user_registrations') {
          return [{ setting_key: key, setting_value: 'false' }];
        }
        return [];
      });
      return [settings, []];
    }
    if (sql.includes('SELECT id FROM users') && sql.includes('WHERE LOWER(email) = LOWER(')) {
      const user = usersByEmail.get(String(values[0]).toLowerCase());
      return [user ? [{ id: user.id }] : [], []];
    }
    if (sql.includes('SELECT id FROM roles') && sql.includes('WHERE LOWER(name) =')) {
      return [[{ id: roleIds[values[0]] }], []];
    }
    if (sql.startsWith('INSERT INTO users')) {
      const [fullName, email, phone, passwordHash, preferredLanguage] = values;
      const id = nextUserId++;
      const user = { id, full_name: fullName, email, phone, password_hash: passwordHash, preferred_language: preferredLanguage, status: 'active' };
      usersByEmail.set(email ? email.toLowerCase() : phone, user);
      return [[{ id }], []];
    }
    if (sql.startsWith('INSERT INTO user_roles')) {
      roleAssignments.push({ userId: values[0], roleId: values[1] });
      return [{ affectedRows: 1 }, []];
    }
    if (sql.startsWith('INSERT INTO vendor_profiles')) {
      vendorProfiles.push({ userId: values[0], businessName: values[1] });
      return [{ affectedRows: 1 }, []];
    }
    if (sql.startsWith('INSERT INTO user_sessions')) {
      sessionsByHash.set(values[0], values[1]);
      return [{ insertId: 1, affectedRows: 1 }, []];
    }
    if (sql.startsWith('INSERT INTO audit_logs')) {
      audits.push(values);
      return [{ insertId: audits.length, affectedRows: 1 }, []];
    }
    if (sql.includes('FROM user_sessions s')) {
      const userId = sessionsByHash.get(values[0]);
      const user = [...usersByEmail.values()].find((candidate) => candidate.id === userId);
      const assignment = user && roleAssignments.find((item) => item.userId === user.id);
      return [user ? [{
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        phone: user.phone,
        preferred_language: user.preferred_language,
        status: user.status,
        role: roleNames[assignment?.roleId] || 'customer',
        permission_keys: '',
      }] : [], []];
    }
    if (sql.startsWith('SELECT')) return [[], []];
    return [{ affectedRows: 1 }, []];
  }

  return {
    usersByEmail,
    roleAssignments,
    audits,
    vendorProfiles,
    roleIds,
    async execute(...args) { return execute(...args); },
    async query() { return [[], []]; },
    async getConnection() {
      return {
        execute,
        async beginTransaction() {},
        async commit() {},
        async rollback() {},
        release() {},
      };
    },
  };
}

const database = createDatabase();
const app = createApp({
  database,
  accountVerificationEmailConfiguration: {},
  verificationOtpHmacSecret: 'registration-test-secret',
  verificationOtpExpiryMinutes: 10,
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

function register(body, headers = {}) {
  return fetch(`${baseUrl}/api/platform/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({
      phone: '0986481821',
      acceptedTerms: true,
      ...body,
    }),
  });
}

for (const [accountType, email, phone, ip] of [
  ['Customer', 'customer@example.test', '0986481821', '198.51.100.10'],
  ['Provider', 'provider@example.test', '0986481822', '198.51.100.11'],
]) {
  test(`${accountType.toLowerCase()} registration fails closed when SMTP is not configured`, async () => {
    const response = await register({
      fullName: `${accountType} Signup`,
      email,
      phone,
      password: 'StrongPass123!',
      accountType,
    }, { 'X-Forwarded-For': ip });
    const body = await response.json();

    assert.equal(response.status, 503, JSON.stringify(body));
    assert.equal(body.code, 'EMAIL_VERIFICATION_UNAVAILABLE');
    assert.match(body.message, /administrator/i);
    assert.ok(body.missingConfiguration.includes('SMTP_HOST'));
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(database.usersByEmail.size, 0);
    assert.equal(database.roleAssignments.length, 0);
    assert.equal(database.audits.length, 0);
  });
}

test('public registration rejects missing terms, weak passwords, and unaccepted fields', async () => {
  const base = {
    fullName: 'Invalid Registration',
    email: 'invalid@example.test',
    phone: '0986481821',
    accountType: 'Customer',
    password: 'NoNumber',
    acceptedTerms: true,
  };
  const cases = [
    { ...base, password: 'StrongPass123!', acceptedTerms: false },
    { ...base, password: 'NoNumber' },
    { ...base, password: 'StrongPass123!', unexpected_field: 'should_not_be_accepted' },
  ];
  for (const [index, body] of cases.entries()) {
    const response = await register(body, { 'X-Forwarded-For': `198.51.100.${30 + index}` });
    assert.equal(response.status, 400);
    assert.equal(typeof (await response.json()).error, 'string');
  }
});

test('public registration rejects unsupported account roles', async () => {
  const response = await register({
    fullName: 'Self Registered Admin',
    email: 'admin@example.test',
    password: 'StrongPass123!',
    accountType: 'Admin',
  }, { 'X-Forwarded-For': '198.51.100.40' });

  assert.equal(response.status, 400);
  assert.equal(database.usersByEmail.size, 0);
});
