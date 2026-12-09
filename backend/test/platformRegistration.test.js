import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { after, before, test } from 'node:test';
import { once } from 'node:events';
import { createApp } from '../src/app.js';
import { signOAuthRegistrationToken } from '../src/lib/jwt.js';

function createDatabase() {
  const usersByEmail = new Map();
  const usersByPhone = new Map();
  const roleAssignments = [];
  const audits = [];
  const oauthIdentities = [];
  const roleIds = { customer: 3, provider: 4 };
  const roleNames = { 3: 'customer', 4: 'provider' };
  let nextUserId = 10;

  async function query(sql, values = []) {
    if (sql.includes('FROM system_settings') && sql.includes('setting_key = ANY')) {
      return {
        rows: values[0].includes('public_registration_enabled')
          ? [{ setting_key: 'public_registration_enabled', setting_value: 'true' }]
          : [],
      };
    }
    if (sql.includes("setting_key = 'notify_admin_user_registrations'")) {
      return { rows: [{ setting_value: 'false' }] };
    }
    if (sql.includes('AS email_exists') && sql.includes('AS phone_exists')) {
      return {
        rows: [{
          email_exists: usersByEmail.has(String(values[0]).toLowerCase()),
          phone_exists: usersByPhone.has(values[1]),
        }],
      };
    }
    if (sql.includes('SELECT id FROM roles')) {
      return { rows: [{ id: roleIds[values[0]] }] };
    }
    if (sql.startsWith('INSERT INTO users')) {
      const [fullName, email, phone, passwordHash, emailVerified, preferredLanguage] = values;
      const user = {
        id: nextUserId++,
        full_name: fullName,
        email,
        phone,
        password_hash: passwordHash,
        preferred_language: preferredLanguage,
        status: 'pending',
        email_verified: emailVerified,
        registration_review_status: 'pending',
      };
      usersByEmail.set(email.toLowerCase(), user);
      usersByPhone.set(phone, user);
      return { rows: [{ id: user.id }] };
    }
    if (sql.startsWith('INSERT INTO user_roles')) {
      roleAssignments.push({ userId: values[0], roleId: values[1] });
      return { rows: [] };
    }
    if (sql.startsWith('INSERT INTO oauth_identities')) {
      oauthIdentities.push(values);
      return { rows: [] };
    }
    if (sql.startsWith('INSERT INTO audit_logs')) {
      audits.push(values);
      return { rows: [] };
    }
    if (sql.includes('WHERE LOWER(u.email) = $1 OR LOWER(u.username) = $1')) {
      const user = usersByEmail.get(String(values[0]).toLowerCase());
      const assignment = user && roleAssignments.find((item) => item.userId === user.id);
      return {
        rows: user ? [{
          ...user,
          role: roleNames[assignment?.roleId],
          is_admin: false,
          role_is_active: true,
          permission_keys: [],
        }] : [],
      };
    }
    return { rows: [] };
  }

  return {
    dialect: 'postgres',
    usersByEmail,
    usersByPhone,
    roleAssignments,
    audits,
    oauthIdentities,
    query,
    async inTransaction(work) {
      return work(this);
    },
  };
}

const previousJwtSecret = process.env.JWT_SECRET;
const jwtSecret = 'platform-registration-test-secret-32-characters';
process.env.JWT_SECRET = jwtSecret;
const database = createDatabase();
let emailSenderCalls = 0;
let otpGeneratorCalls = 0;
const app = createApp({
  database,
  databaseDialect: 'postgres',
  accountVerificationEmailConfiguration: {},
  accountVerificationEmailSender: async () => { emailSenderCalls += 1; },
  verificationOtpGenerator: () => { otpGeneratorCalls += 1; return '123456'; },
  verificationOtpHmacSecret: 'registration-test-secret',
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
  if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = previousJwtSecret;
});

function register(body, headers = {}) {
  const { omitConfirmation, ...fields } = body;
  const payload = {
    phone: '0986481821',
    acceptedTerms: true,
    ...fields,
    ...(omitConfirmation ? {} : { confirmPassword: fields.confirmPassword ?? fields.password }),
  };
  return fetch(`${baseUrl}/api/platform/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(payload),
  });
}

test('Customer registration persists pending accounts without confirmation, SMTP, or OTP', async () => {
  const email = 'customer@example.test';
  const password = 'StrongPass123!';
  const response = await register({
    fullName: 'Customer Signup',
    email,
    phone: '0986481821',
    password,
    accountType: 'customer',
    omitConfirmation: true,
  }, { 'X-Forwarded-For': '198.51.100.10' });
  const body = await response.json();

  assert.equal(response.status, 202, JSON.stringify(body));
  assert.deepEqual(body.data, {
    registrationPending: true,
    status: 'pending',
    registrationReviewStatus: 'pending',
    role: 'customer',
  });
  assert.equal(response.headers.get('set-cookie'), null);
  const user = database.usersByEmail.get(email);
  assert.equal(user.status, 'pending');
  assert.equal(user.email_verified, false);
  assert.equal(user.registration_review_status, 'pending');
  assert.equal(await bcrypt.compare(password, user.password_hash), true);
  assert.equal(database.roleAssignments.at(-1).roleId, 3);

  assert.equal(emailSenderCalls, 0);
  assert.equal(otpGeneratorCalls, 0);
  assert.equal(database.audits.length, 1);
});

test('OAuth registration binds the verified email and identity to a pending customer transaction', async () => {
  const email = 'oauth-customer@example.test';
  const ticket = await signOAuthRegistrationToken({
    provider: 'google',
    subject: 'verified-google-subject',
    email,
    emailVerified: true,
    name: 'OAuth Customer',
  }, { environment: { JWT_SECRET: jwtSecret } });

  const mismatch = await register({
    fullName: 'OAuth Customer',
    email: 'different@example.test',
    phone: '0986481832',
    password: 'StrongPass123!',
  }, {
    'X-Forwarded-For': '198.51.100.41',
    Cookie: `oauth_registration=${ticket}`,
  });
  assert.equal(mismatch.status, 400);
  assert.equal((await mismatch.json()).field, 'email');
  assert.equal(database.usersByEmail.has('different@example.test'), false);

  const response = await register({
    fullName: 'OAuth Customer',
    email,
    phone: '0986481833',
    password: 'StrongPass123!',
  }, {
    'X-Forwarded-For': '198.51.100.42',
    Cookie: `oauth_registration=${ticket}`,
  });
  const body = await response.json();
  assert.equal(response.status, 202, JSON.stringify(body));
  assert.equal(body.data.registrationPending, true);
  assert.match(response.headers.get('set-cookie'), /oauth_registration=;/);
  assert.match(response.headers.get('set-cookie'), /HttpOnly/i);
  const user = database.usersByEmail.get(email);
  assert.equal(user.status, 'pending');
  assert.equal(user.email_verified, true);
  assert.equal(user.registration_review_status, 'pending');
  assert.deepEqual(database.oauthIdentities.at(-1), [
    user.id,
    'google',
    'verified-google-subject',
    email,
  ]);
  assert.equal(database.roleAssignments.at(-1).roleId, 3);

  const replay = await register({
    fullName: 'OAuth Customer',
    email,
    phone: '0986481834',
    password: 'StrongPass123!',
  }, {
    'X-Forwarded-For': '198.51.100.43',
    Cookie: `oauth_registration=${ticket}`,
  });
  assert.equal(replay.status, 409);
  assert.equal(database.oauthIdentities.length, 1);
});

test('expired or invalid OAuth registration tickets cannot fall back to another identity', async () => {
  const response = await register({
    fullName: 'Invalid OAuth Customer',
    email: 'invalid-oauth@example.test',
    phone: '0986481835',
    password: 'StrongPass123!',
  }, {
    'X-Forwarded-For': '198.51.100.44',
    Cookie: 'oauth_registration=invalid-ticket',
  });
  assert.equal(response.status, 401);
  assert.equal(database.usersByEmail.has('invalid-oauth@example.test'), false);
  assert.match(response.headers.get('set-cookie'), /oauth_registration=;/);
});

test('public availability exposes only whether email verification is configured', async () => {
  const response = await fetch(`${baseUrl}/api/platform/availability`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.data.emailVerificationConfigured, false);
  assert.doesNotMatch(JSON.stringify(body), /SMTP_PASSWORD|OTP_EMAIL_SECRET/);
});

test('Customer registration requires a full name', async () => {
  const response = await register({
    fullName: '',
    email: 'customer-without-name@example.test',
    phone: '0986481831',
    password: 'StrongPass123!',
    accountType: 'customer',
  }, { 'X-Forwarded-For': '198.51.100.40' });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).field, 'fullName');
  assert.equal(database.usersByEmail.has('customer-without-name@example.test'), false);
});

test('pending registrations cannot sign in before administrator approval', async () => {
  const email = 'pending-login@example.test';
  const password = 'StrongPass123!';
  const response = await register({
    fullName: 'Pending Login',
    email,
    phone: '0986481823',
    password,
  }, { 'X-Forwarded-For': '198.51.100.12' });
  assert.equal(response.status, 202);

  const login = await fetch(`${baseUrl}/api/platform/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.13' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(login.status, 403);
  assert.match((await login.json()).message, /pending administrator approval/i);
  assert.equal(login.headers.get('set-cookie'), null);
});

test('registration rejects duplicate email and phone values', async () => {
  const emailResponse = await register({
    fullName: 'Duplicate Email',
    email: 'customer@example.test',
    phone: '0986481824',
    password: 'StrongPass123!',
  }, { 'X-Forwarded-For': '198.51.100.14' });
  assert.equal(emailResponse.status, 409);
  assert.equal((await emailResponse.json()).field, 'email');

  const phoneResponse = await register({
    fullName: 'Duplicate Phone',
    email: 'another@example.test',
    phone: '0986481821',
    password: 'StrongPass123!',
  }, { 'X-Forwarded-For': '198.51.100.15' });
  assert.equal(phoneResponse.status, 409);
  assert.equal((await phoneResponse.json()).field, 'phone');
});

test('registration rejects provider roles, mismatched confirmation, weak credentials, and invalid input', async () => {
  const base = {
    fullName: 'Invalid Registration',
    email: 'invalid@example.test',
    phone: '0986481830',
    accountType: 'customer',
    password: 'StrongPass123!',
    acceptedTerms: true,
  };
  const cases = [
    { ...base, confirmPassword: 'DifferentPass123!' },
    { ...base, password: 'NoNumber', confirmPassword: 'NoNumber' },
    { ...base, email: 'not-an-email' },
    { ...base, phone: '12345' },
    { ...base, acceptedTerms: false },
    { ...base, accountType: 'admin' },
    { ...base, accountType: 'provider' },
    { ...base, role: 'admin' },
    { ...base, unexpected_field: true },
  ];

  for (const [index, body] of cases.entries()) {
    const response = await register(body, { 'X-Forwarded-For': `198.51.100.${30 + index}` });
    assert.equal(response.status, 400, JSON.stringify(await response.json()));
  }
  assert.equal(database.usersByEmail.has('invalid@example.test'), false);
});
