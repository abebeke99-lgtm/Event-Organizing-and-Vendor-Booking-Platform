import { randomBytes } from 'node:crypto';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { loadNeonTestEnvironment } from '../backend/src/lib/neonTestEnvironment.js';

const neon = await loadNeonTestEnvironment();
const port = '4100';
const baseUrl = `http://127.0.0.1:${port}`;
Object.assign(process.env, {
  DATABASE_URL: neon.DATABASE_URL,
  DIRECT_URL: neon.DIRECT_URL,
  DB_DIALECT: 'postgres',
  NODE_ENV: 'production',
  DB_SSL: 'true',
  COOKIE_SECURE: 'true',
  COOKIE_SAME_SITE: 'none',
  PORT: port,
  WEB_ORIGIN: 'https://infobekele.netlify.app',
  CLIENT_URL: 'https://infobekele.netlify.app',
  FRONTEND_URL: 'https://infobekele.netlify.app',
  JWT_SECRET: randomBytes(48).toString('base64url'),
});

const client = new pg.Client({
  connectionString: neon.DATABASE_URL,
  ssl: { rejectUnauthorized: true },
});
await client.connect();

const suffix = Date.now().toString().slice(-8);
const smokeEmail = `deploy-smoke-${suffix}@example.com`;
const smokePhone = `+2519${suffix}`;
const password = 'SmokeTest1234';
const registrationEmail = `deploy-register-${suffix}@example.com`;
const registrationPhone = `+2519${String(Number(suffix) + 1).padStart(8, '0')}`;
const createdUserIds = [];
let registrationEnabledChanged = false;

function log(step, status, extra = '') {
  console.log(`${step}: ${status}${extra ? ` (${extra})` : ''}`);
}

async function cleanup() {
  try {
    if (createdUserIds.length) {
      await client.query('DELETE FROM user_sessions WHERE user_id = ANY($1::bigint[])', [createdUserIds]);
      await client.query('DELETE FROM admin_sessions WHERE user_id = ANY($1::bigint[])', [createdUserIds]);
      await client.query('DELETE FROM user_roles WHERE user_id = ANY($1::bigint[])', [createdUserIds]);
      await client.query('DELETE FROM users WHERE id = ANY($1::bigint[])', [createdUserIds]);
    }
    if (registrationEnabledChanged) {
      await client.query(
        "UPDATE system_settings SET setting_value = 'false' WHERE setting_key = 'public_registration_enabled'",
      );
    }
    log('cleanup', 'complete');
  } catch (error) {
    log('cleanup', 'failed', error?.code || 'UNKNOWN');
  }
}

try {
  const setting = await client.query(
    "SELECT setting_value FROM system_settings WHERE setting_key = 'public_registration_enabled'",
  );
  const enabled = setting.rows[0]?.setting_value;
  if (enabled === undefined) {
    log('registration-setting', 'missing');
  } else if (enabled !== 'true') {
    await client.query(
      "UPDATE system_settings SET setting_value = 'true' WHERE setting_key = 'public_registration_enabled'",
    );
    registrationEnabledChanged = true;
    log('registration-setting', 'temporarily-enabled');
  } else {
    log('registration-setting', 'enabled');
  }

  const role = await client.query(
    "SELECT id FROM roles WHERE LOWER(name) = 'customer' AND is_active = TRUE AND is_admin = FALSE LIMIT 1",
  );
  if (!role.rows[0]) throw new Error('Customer role is missing.');
  const passwordHash = await bcrypt.hash(password, 12);
  const inserted = await client.query(
    `INSERT INTO users
       (full_name, email, phone, password_hash, status, email_verified,
        registration_review_status, preferred_language, terms_accepted_at)
     VALUES ('Deploy Smoke', $1, $2, $3, 'active', TRUE, 'approved', 'en', CURRENT_TIMESTAMP)
     RETURNING id`,
    [smokeEmail, smokePhone, passwordHash],
  );
  createdUserIds.push(inserted.rows[0].id);
  await client.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [
    inserted.rows[0].id,
    role.rows[0].id,
  ]);
  log('smoke-user', 'created');

  await import('../backend/src/server.js');

  const deadline = Date.now() + 60_000;
  let liveStatus = null;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/api/health/live`);
      liveStatus = response.status;
      if (response.ok) break;
    } catch {
      liveStatus = null;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  log('startup', liveStatus === 200 ? 'ok' : 'failed', `live=${liveStatus}`);

  const healthResponse = await fetch(`${baseUrl}/api/health`);
  const healthBody = await healthResponse.json().catch(() => null);
  log(
    'health',
    `${healthResponse.status}`,
    `database=${healthBody?.database || 'unknown'} schema=${healthBody?.schema || 'unknown'}`,
  );

  const registerResponse = await fetch(`${baseUrl}/api/platform/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Deploy Register',
      email: registrationEmail,
      phone: registrationPhone,
      password: 'RegisterTest1234',
      acceptedTerms: true,
      accountType: 'customer',
    }),
  });
  const registerBody = await registerResponse.json().catch(() => null);
  log('register', `${registerResponse.status}`,
    registerBody?.data?.status || registerBody?.error || registerBody?.message || '');
  if (registerResponse.status === 202) {
    const pending = await client.query('SELECT id FROM users WHERE LOWER(email) = LOWER($1)', [registrationEmail]);
    if (pending.rows[0]) createdUserIds.push(pending.rows[0].id);
  }

  const loginResponse = await fetch(`${baseUrl}/api/platform/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: smokeEmail, password }),
  });
  const loginBody = await loginResponse.json().catch(() => null);
  const setCookies = loginResponse.headers.getSetCookie?.() || [];
  const sessionCookie = setCookies
    .map((value) => value.split(';')[0])
    .find((value) => value.startsWith('platform_session='));
  log('login', `${loginResponse.status}`, sessionCookie ? 'session-cookie-set' : (loginBody?.message || ''));

  const meResponse = await fetch(`${baseUrl}/api/platform/me`, {
    headers: sessionCookie ? { cookie: sessionCookie } : {},
  });
  const meBody = await meResponse.json().catch(() => null);
  const meUser = meBody?.data?.user || meBody?.user || meBody?.data || null;
  log('platform-me', `${meResponse.status}`, meUser?.role || (meResponse.ok ? 'ok' : meBody?.message || ''));

  const authMeResponse = await fetch(`${baseUrl}/api/auth/me`);
  const authMeBody = await authMeResponse.json().catch(() => null);
  log('auth-me', `${authMeResponse.status}`, authMeBody?.user ? 'signed-in' : 'signed-out');
} catch (error) {
  log('smoke', 'failed', error?.name || error?.code || 'UNKNOWN');
  console.error(error?.message || 'Smoke test error.');
} finally {
  await cleanup().catch(() => {});
  await client.end().catch(() => {});
  process.exit(process.exitCode || 0);
}
