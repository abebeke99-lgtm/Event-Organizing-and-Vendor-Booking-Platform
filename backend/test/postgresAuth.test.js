import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { once } from 'node:events';
import bcrypt from 'bcryptjs';
import { createApp } from '../src/app.js';
import { hashToken } from '../src/lib/authFlow.js';
import { invalidateMaintenanceCache } from '../src/lib/maintenance.js';

function createDatabase() {
  const users = new Map();
  const sessions = new Map();
  const adminSessions = new Map();
  const passwordTokens = new Map();
  const verificationChallenges = new Map();
  const roleAssignments = [];
  const vendorProfiles = [];
  const audits = [];
  const loginAttemptEvents = [];
  const roleNames = new Map([
    [2, 'customer'],
    [3, 'provider'],
    [4, 'vendor'],
    [5, 'admin'],
    [6, 'organizer'],
    [7, 'Operations Team'],
    [8, 'Administrator'],
  ]);
  const roleMainRoles = new Map([[7, 'admin']]);
  const permissionsByRole = {
    admin: ['dashboard.view', 'users.manage', 'settings.view', 'system.settings.manage'],
    customer: ['dashboard.view', 'bookings.view_own', 'users.manage'],
    provider: ['dashboard.view', 'events.view_own', 'services.view', 'posts.manage_own', 'system.settings.manage', 'users.manage'],
  };
  let nextUserId = 1;
  let platformMaintenance = false;
  let loginQueryFailure = null;
  let sessionInspectionFailure = null;
  let dashboardTaskQueryFailure = null;

  const database = {
    dialect: 'postgres',
    async query(sql, values = []) {
      if (sessionInspectionFailure && sql.includes('FROM user_sessions')
        && sql.includes('is_super_admin = TRUE')) {
        throw sessionInspectionFailure;
      }
      if (loginQueryFailure && sql.includes('WHERE LOWER(u.email) = $1 OR LOWER(u.username) = $1')) {
        throw loginQueryFailure;
      }
      if (sql.includes('FROM system_settings WHERE setting_key IN')) {
        return {
          rows: [
            { setting_key: 'platform_status', setting_value: platformMaintenance ? 'maintenance' : 'open' },
            { setting_key: 'maintenance_mode', setting_value: platformMaintenance },
            { setting_key: 'maintenance_message', setting_value: 'Back shortly.' },
          ].filter((row) => values.includes(row.setting_key)),
          rowCount: 3,
        };
      }
      if (sql.includes('FROM system_settings') && !sql.includes('WHERE')) {
        return {
          rows: [
            { setting_key: 'platform_status', setting_value: platformMaintenance ? 'maintenance' : 'open' },
            { setting_key: 'maintenance_mode', setting_value: platformMaintenance },
            { setting_key: 'maintenance_message', setting_value: 'Back shortly.' },
          ],
          rowCount: 3,
        };
      }
      if (sql.includes('FROM system_settings')
        && sql.includes('setting_key = ANY($1::varchar[])')) {
        const keys = Array.isArray(values[0]) ? values[0] : [];
        const rows = [
          { setting_key: 'platform_status', setting_value: platformMaintenance ? 'maintenance' : 'open', version: 1, updated_at: new Date().toISOString() },
          { setting_key: 'maintenance_mode', setting_value: platformMaintenance, version: 1, updated_at: new Date().toISOString() },
          { setting_key: 'maintenance_enabled', setting_value: platformMaintenance, version: 1, updated_at: new Date().toISOString() },
          { setting_key: 'maintenance_message', setting_value: 'Back shortly.', version: 1, updated_at: new Date().toISOString() },
        ].filter((row) => keys.includes(row.setting_key));
        return { rows, rowCount: rows.length };
      }
      if (sql.includes("setting_key = 'admin_session_timeout_minutes'")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("setting_key = 'notify_admin_user_registrations'")) {
        return { rows: [], rowCount: 0 };
      }
      if (/FROM system_login_attempts\s+WHERE identifier_hash = \$1/.test(sql)) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('FROM system_login_attempts')
        && sql.includes('identifier_hash = ANY($1::char(64)[])')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.startsWith('INSERT INTO system_login_attempt_events')) {
        loginAttemptEvents.push(values);
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('INSERT INTO system_login_attempts')
        || sql.startsWith('DELETE FROM system_login_attempts')) {
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('FROM dashboard_tasks WHERE user_id = $1')) {
        if (dashboardTaskQueryFailure) throw dashboardTaskQueryFailure;
        const rows = Number(values[0]) === 9004
          ? [{
              id: 501,
              title: 'Review event checklist',
              status: 'open',
              created_at: '2026-01-01T00:00:00.000Z',
              updated_at: '2026-01-01T00:00:00.000Z',
            }]
          : [];
        return { rows, rowCount: rows.length };
      }
      if (sql.includes('AS email_exists') && sql.includes('AS phone_exists')) {
        const email = typeof values[0] === 'string' ? values[0].toLowerCase() : null;
        const emailExists = email !== null && [...users.values()].some((user) => user.email?.toLowerCase() === email);
        const phoneExists = [...users.values()].some((user) => user.phone === values[1]);
        return { rows: [{ email_exists: emailExists, phone_exists: phoneExists }], rowCount: 1 };
      }
      if (sql.includes("to_regclass('public.provider_role_migration_history')")) {
        return { rows: [{ history_table_exists: false }], rowCount: 1 };
      }
      if (sql.includes('AS events') && sql.includes('AS services') && sql.includes('FROM users u')) {
        const userId = values[0];
        const assignment = roleAssignments.find((item) => item.userId === userId);
        const role = roleNames.get(assignment?.roleId);
        return {
          rows: [{
            events: ['provider', 'organizer'].includes(role),
            services: ['provider', 'vendor'].includes(role),
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('SELECT id FROM roles')) {
        const roleIds = { customer: 2, provider: 3, organizer: 3, vendor: 4 };
        return { rows: [{ id: roleIds[values[0]] || 2 }], rowCount: 1 };
      }
      if (sql.startsWith('INSERT INTO users')) {
        const [fullName, email, phone, passwordHash, emailVerified, preferredLanguage] = values;
        if (email && [...users.values()].some((user) => user.email?.toLowerCase() === email.toLowerCase())) {
          throw Object.assign(new Error('duplicate user'), { code: '23505', constraint: 'uq_users_email_lower' });
        }
        if ([...users.values()].some((user) => user.phone === phone)) {
          throw Object.assign(new Error('duplicate user'), { code: '23505', constraint: 'uq_users_phone' });
        }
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
        users.set(email || phone, user);
        return { rows: [{ id: user.id }], rowCount: 1 };
      }
      if (sql.startsWith('INSERT INTO user_roles')) {
        roleAssignments.push({ userId: values[0], roleId: values[1] });
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('INSERT INTO account_verification_otps')) {
        const [userId, otpHash, verificationTokenHash, expiryMinutes] = values;
        verificationChallenges.set(userId, {
          id: userId,
          user_id: userId,
          otp_hash: otpHash,
          verification_token_hash: verificationTokenHash,
          expires_at: new Date(Date.now() + Number(expiryMinutes) * 60_000),
          created_at: new Date(),
          attempts: 0,
          used_at: null,
        });
        return { rows: [{ id: userId }], rowCount: 1 };
      }
      if (sql.startsWith('SELECT id, full_name, email, status, email_verified, password_hash, preferred_language')) {
        const user = [...users.values()].find((candidate) => candidate.email?.toLowerCase() === values[0]);
        return { rows: user ? [{ ...user }] : [], rowCount: user ? 1 : 0 };
      }
      if (sql.includes('SELECT id FROM account_verification_otps')
        && sql.includes("created_at > NOW() - INTERVAL '60 seconds'")) {
        const challenge = verificationChallenges.get(values[0]);
        return {
          rows: challenge && Date.now() - challenge.created_at.getTime() < 60_000
            ? [{ id: challenge.id }]
            : [],
          rowCount: challenge && Date.now() - challenge.created_at.getTime() < 60_000 ? 1 : 0,
        };
      }
      if (sql.startsWith('SELECT otp.id, otp.user_id, otp.otp_hash')) {
        const user = [...users.values()].find((candidate) => candidate.email === values[0]);
        const challenge = user && verificationChallenges.get(user.id);
        const assignment = user && roleAssignments.find((item) => item.userId === user.id);
        const role = roleNames.get(assignment?.roleId) || 'customer';
        return {
          rows: challenge && !challenge.used_at
            ? [{
                ...challenge,
                status: user.status,
                email_verified: user.email_verified,
                registration_review_status: user.registration_review_status,
                full_name: user.full_name,
                email: user.email,
                phone: user.phone,
                preferred_language: user.preferred_language,
                role,
              }]
            : [],
          rowCount: challenge && !challenge.used_at ? 1 : 0,
        };
      }
      if (sql.includes('UPDATE account_verification_otps') && sql.includes('SET attempts = $1')) {
        const challenge = verificationChallenges.get(values[1]);
        if (challenge) {
          challenge.attempts = values[0];
          if (values[0] >= 5) challenge.used_at = new Date();
        }
        return { rows: [], rowCount: challenge ? 1 : 0 };
      }
      if (sql.startsWith('UPDATE account_verification_otps SET used_at')) {
        const challenge = verificationChallenges.get(values[0]);
        if (challenge) challenge.used_at = new Date();
        return { rows: [], rowCount: challenge ? 1 : 0 };
      }
      if (sql.includes('UPDATE users') && sql.includes('SET email_verified = TRUE')) {
        const user = [...users.values()].find((candidate) => candidate.id === values[0]);
        if (user) {
          user.email_verified = true;
          if (user.status === 'pending' && user.password_hash) user.status = 'active';
        }
        return { rows: [], rowCount: user ? 1 : 0 };
      }
      if (sql.startsWith('SELECT id FROM users WHERE phone = $1 AND id <> $2')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.startsWith('UPDATE users SET full_name = $1, phone = $2 WHERE id = $3 RETURNING id')) {
        const user = [...users.values()].find((candidate) => candidate.id === values[2]);
        if (user) {
          user.full_name = values[0];
          user.phone = values[1];
        }
        return { rows: user ? [{ id: user.id }] : [], rowCount: user ? 1 : 0 };
      }
      if (sql.startsWith('INSERT INTO vendor_profiles')) {
        vendorProfiles.push({ userId: values[0], businessName: values[1] });
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('INSERT INTO user_sessions')) {
        assert.match(sql, /NOW\(\) \+ \(\$3::double precision \* INTERVAL '1 millisecond'\)/);
        assert.ok(Number(values[2]) > 0);
        sessions.set(values[0], { userId: values[1], expiresAt: new Date(Date.now() + Number(values[2])) });
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('INSERT INTO admin_sessions')) {
        assert.match(sql, /NOW\(\) \+ \(\$3::double precision \* INTERVAL '1 millisecond'\)/);
        assert.ok(Number(values[2]) > 0);
        adminSessions.set(values[0], { userId: values[1], expiresAt: new Date(Date.now() + Number(values[2])) });
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('SELECT user_id FROM admin_sessions WHERE token_hash = $1')) {
        const session = adminSessions.get(values[0]);
        return { rows: session ? [{ user_id: session.userId }] : [], rowCount: session ? 1 : 0 };
      }
      if (/^UPDATE admin_sessions\s+SET last_active_at/.test(sql.trimStart())) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.startsWith('DELETE FROM admin_sessions WHERE token_hash = $1')) {
        adminSessions.delete(values[0]);
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('INSERT INTO audit_logs')) {
        audits.push(values);
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('SELECT prt.user_id, u.email, u.status')) {
        const token = passwordTokens.get(values[0]);
        const user = token && [...users.values()].find((candidate) => candidate.id === token.userId);
        return {
          rows: token && token.expiresAt > new Date() && !token.usedAt && user
            ? [{
                user_id: user.id,
                email: user.email,
                status: user.status,
                registration_review_status: user.registration_review_status ?? null,
              }]
            : [],
          rowCount: token && user ? 1 : 0,
        };
      }
      if (sql.startsWith("UPDATE users SET password_hash = $1, status = 'active', email_verified = TRUE")) {
        const user = [...users.values()].find((candidate) => candidate.id === values[1]);
        if (user) {
          user.password_hash = values[0];
          user.status = 'active';
          user.email_verified = true;
        }
        return { rows: [], rowCount: user ? 1 : 0 };
      }
      if (sql.startsWith('UPDATE password_reset_tokens SET used_at')) {
        const token = [...passwordTokens.values()].find((candidate) => candidate.userId === values[0]);
        if (token) token.usedAt = new Date();
        return { rows: [], rowCount: token ? 1 : 0 };
      }
      if (sql.startsWith('SELECT DISTINCT u.id')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('FROM integration_test_results')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('FROM users u')
        && sql.includes('WHERE LOWER(u.email) = $1 OR LOWER(u.username) = $1')) {
        const user = [...users.values()].find((candidate) => (
          candidate.email === values[0] || candidate.username === values[0] || candidate.phone === values[1]
        ));
        const assignment = user && roleAssignments.find((item) => item.userId === user.id);
        const roleName = roleNames.get(assignment?.roleId) || 'customer';
        const mainRole = roleMainRoles.get(assignment?.roleId) || null;
        const normalizedMainRole = String(mainRole || '').trim().toLowerCase();
        const normalizedRoleName = roleName.trim().toLowerCase();
        const role = normalizedMainRole === 'admin'
          ? 'admin'
          : normalizedMainRole === 'provider'
            || ['provider', 'organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor'].includes(normalizedRoleName)
            ? 'provider'
            : normalizedMainRole === 'customer'
              || ['customer', 'visitor', 'guest'].includes(normalizedRoleName)
              ? 'customer'
              : normalizedRoleName;
        return {
          rows: user
            ? [{
                ...user,
                role,
                main_role: mainRole,
                is_admin: [5, 7].includes(assignment?.roleId),
                is_super_admin: false,
                role_is_active: user.role_is_active ?? true,
                permission_keys: permissionsByRole[normalizedMainRole || role] || [],
              }]
            : [],
          rowCount: user ? 1 : 0,
        };
      }
      if (sql.startsWith('UPDATE users SET last_login_at')) {
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('SELECT u.id, u.full_name, u.email, u.phone')) {
        const isAdminSession = sql.includes('FROM admin_sessions');
        const session = (isAdminSession ? adminSessions : sessions).get(values[0]);
        const user = [...users.values()].find((candidate) => candidate.id === session?.userId);
        const assignment = user && roleAssignments.find((item) => item.userId === user.id);
        const assignedRole = roleNames.get(assignment?.roleId) || 'customer';
        const mainRole = roleMainRoles.get(assignment?.roleId) || null;
        const normalizedMainRole = String(mainRole || '').trim().toLowerCase();
        const normalizedRoleName = assignedRole.trim().toLowerCase();
        const roleKeyMatches = (roleKey) => sql.includes(
          `LOWER(TRIM(r.main_role)) = '${roleKey}'`,
        )
          ? normalizedMainRole === roleKey
          : mainRole === roleKey;
        const role = roleKeyMatches('admin') || assignment?.roleId === 7
          ? 'admin'
          : roleKeyMatches('provider')
            || ['provider', 'organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor'].includes(normalizedRoleName)
            ? 'provider'
            : roleKeyMatches('customer')
              || ['customer', 'visitor', 'guest'].includes(normalizedRoleName)
              ? 'customer'
              : normalizedRoleName;
        const adminLookup = sql.includes('BOOL_OR(r.is_super_admin)');
        const sessionEligible = user
          && user.status === 'active'
          && (user.registration_review_status == null || user.registration_review_status === 'approved')
          && user.email_verified
          && (!adminLookup || role === 'admin');
        return {
          rows: sessionEligible
            ? [{
                ...user,
                role,
                main_role: mainRole,
                is_admin: [5, 7].includes(assignment?.roleId),
                is_super_admin: false,
                roles: role === 'admin' ? 'Admin' : role,
                permission_keys: permissionsByRole[normalizedMainRole || normalizedRoleName] || [],
                vendor_profile_id: null,
                business_name: null,
                category_name: null,
              }]
            : [],
          rowCount: sessionEligible ? 1 : 0,
        };
      }
      if (sql.includes('SELECT 1 FROM user_sessions s')
        && sql.includes('NOT (r.is_admin = TRUE')) {
        const session = sessions.get(values[0]);
        const user = [...users.values()].find((candidate) => candidate.id === session?.userId);
        const assignment = user && roleAssignments.find((item) => item.userId === user.id);
        const role = roleNames.get(assignment?.roleId) || 'customer';
        const isActiveOrdinarySession = user?.status === 'active'
          && user.email_verified
          && session?.expiresAt > new Date()
          && assignment?.roleId !== 7
          && role !== 'admin';
        return {
          rows: isActiveOrdinarySession ? [{ '?column?': 1 }] : [],
          rowCount: isActiveOrdinarySession ? 1 : 0,
        };
      }
      if (sql.startsWith('SELECT user_id FROM user_sessions WHERE token_hash = $1')) {
        const session = sessions.get(values[0]);
        return { rows: session ? [{ user_id: session.userId }] : [], rowCount: session ? 1 : 0 };
      }
      if (sql.startsWith('DELETE FROM user_sessions')) {
        sessions.delete(values[0]);
        return { rows: [], rowCount: 1 };
      }
      database.unexpectedQuery = sql;
      throw new Error(`Unexpected PostgreSQL test query: ${sql}`);
    },
    async inTransaction(work) {
      return work(database);
    },
    users,
    sessions,
    adminSessions,
    roleAssignments,
    roleNames,
    roleMainRoles,
    users,
    vendorProfiles,
    audits,
    loginAttemptEvents,
    passwordTokens,
    verificationChallenges,
    setPlatformMaintenance(value) {
      platformMaintenance = value;
    },
    setLoginQueryFailure(error) {
      loginQueryFailure = error;
    },
    setSessionInspectionFailure(error) {
      sessionInspectionFailure = error;
    },
    setDashboardTaskQueryFailure(error) {
      dashboardTaskQueryFailure = error;
    },
    addAdministratorSession(token) {
      adminSessions.set(hashToken(token), {
        userId: 999,
        expiresAt: new Date(Date.now() + 60_000),
      });
    },
    addPlatformSession(token) {
      sessions.set(hashToken(token), {
        userId: 999,
        expiresAt: new Date(Date.now() + 60_000),
      });
    },
    removeAdministratorSession(token) {
      adminSessions.delete(hashToken(token));
    },
  };
  return database;
}

const database = createDatabase();
const deliveredVerificationCodes = new Map();
const testSmtpConfiguration = {
  host: 'smtp.example.test',
  port: 587,
  secure: false,
  user: 'test-smtp-user',
  password: 'test-smtp-password',
  from: 'EventHub <no-reply@example.test>',
};
const app = createApp({
  database,
  databaseDialect: 'postgres',
  accountVerificationEmailConfiguration: testSmtpConfiguration,
  accountVerificationEmailSender: async ({ email, otp }) => {
    deliveredVerificationCodes.set(email, otp);
  },
  verificationOtpGenerator: () => '123456',
  verificationOtpHmacSecret: 'test-account-verification-secret-32-bytes',
  verificationOtpExpiryMinutes: '10',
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

async function withTemporaryAuthServer(app, run) {
  const temporaryServer = app.listen(0, '127.0.0.1');
  await once(temporaryServer, 'listening');
  try {
    await run(`http://127.0.0.1:${temporaryServer.address().port}`);
  } finally {
    await new Promise((resolve, reject) => {
      temporaryServer.close((error) => error ? reject(error) : resolve());
      temporaryServer.closeAllConnections();
    });
  }
}

function registrationPayload(email, phone = '0986481888') {
  return {
    fullName: 'Config Check User',
    email,
    phone,
    password: 'StrongPass123!',
    confirmPassword: 'StrongPass123!',
    accountType: 'customer',
    acceptedTerms: true,
  };
}

test('registration succeeds without SMTP and leaves the account pending without creating an OTP', async () => {
  const isolatedDatabase = createDatabase();
  let generated = false;
  const isolatedApp = createApp({
    database: isolatedDatabase,
    databaseDialect: 'postgres',
    accountVerificationEmailConfiguration: {},
    verificationOtpGenerator: () => { generated = true; return '123456'; },
    verificationOtpHmacSecret: 'test-account-verification-secret-32-bytes',
    verificationOtpExpiryMinutes: '10',
  });

  await withTemporaryAuthServer(isolatedApp, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/platform/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.220' },
      body: JSON.stringify(registrationPayload('unconfigured@example.test')),
    });
    assert.equal(response.status, 202);
    assert.deepEqual((await response.json()).data, {
      registrationPending: true,
      status: 'pending',
      registrationReviewStatus: 'pending',
      role: 'customer',
    });
  });

  assert.equal(generated, false);
  assert.equal(isolatedDatabase.users.size, 1);
  assert.equal([...isolatedDatabase.users.values()][0].status, 'pending');
  assert.equal([...isolatedDatabase.users.values()][0].email_verified, false);
  assert.equal(isolatedDatabase.verificationChallenges.size, 0);
  assert.equal(isolatedDatabase.roleAssignments.length, 1);
});

test('resend reports delivery failure and never claims the code was sent', async () => {
  const isolatedDatabase = createDatabase();
  const email = 'resend-undelivered@example.test';
  let sendCount = 0;
  const isolatedApp = createApp({
    database: isolatedDatabase,
    databaseDialect: 'postgres',
    accountVerificationEmailConfiguration: testSmtpConfiguration,
    accountVerificationEmailSender: async () => {
      sendCount += 1;
      if (sendCount > 1) throw Object.assign(new Error('private SMTP diagnostic'), { code: 'ECONNECTION' });
    },
    verificationOtpGenerator: () => '654321',
    verificationOtpHmacSecret: 'test-account-verification-secret-32-bytes',
    verificationOtpExpiryMinutes: '10',
  });

  await withTemporaryAuthServer(isolatedApp, async (baseUrl) => {
    const registration = await fetch(`${baseUrl}/api/platform/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.225' },
      body: JSON.stringify(registrationPayload(email, '0986481890')),
    });
    assert.equal(registration.status, 202);
    const user = isolatedDatabase.users.get(email);
    user.status = 'active';
    user.registration_review_status = 'approved';

    const firstResend = await fetch(`${baseUrl}/api/platform/account/verification/resend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.226' },
      body: JSON.stringify({ email }),
    });
    assert.equal(firstResend.status, 202);
    isolatedDatabase.verificationChallenges.get(user.id).created_at = new Date(Date.now() - 61_000);

    const resend = await fetch(`${baseUrl}/api/platform/account/verification/resend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.226' },
      body: JSON.stringify({ email }),
    });
    assert.equal(resend.status, 202);
    assert.deepEqual(await resend.json(), {
      message: 'If verification is required for this account, check its inbox for instructions.',
    });
    assert.equal(isolatedDatabase.users.get(email).email_verified, false);
  });
});

test('verification email delivery failure leaves the approved account unverified and invalidates the challenge', async () => {
  const isolatedDatabase = createDatabase();
  const email = 'undelivered@example.test';
  const isolatedApp = createApp({
    database: isolatedDatabase,
    databaseDialect: 'postgres',
    accountVerificationEmailConfiguration: testSmtpConfiguration,
    accountVerificationEmailSender: async () => {
      throw Object.assign(new Error('private SMTP diagnostic'), { code: 'ECONNECTION' });
    },
    verificationOtpGenerator: () => '654321',
    verificationOtpHmacSecret: 'test-account-verification-secret-32-bytes',
    verificationOtpExpiryMinutes: '10',
  });

  await withTemporaryAuthServer(isolatedApp, async (baseUrl) => {
    const registration = await fetch(`${baseUrl}/api/platform/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.221' },
      body: JSON.stringify(registrationPayload(email, '0986481889')),
    });
    assert.equal(registration.status, 202);
    const user = isolatedDatabase.users.get(email);
    user.status = 'active';
    user.registration_review_status = 'approved';

    const response = await fetch(`${baseUrl}/api/platform/account/verification/resend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.221' },
      body: JSON.stringify({ email }),
    });
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), {
      message: 'If verification is required for this account, check its inbox for instructions.',
    });
  });

  const user = isolatedDatabase.users.get(email);
  assert.equal(user.email_verified, false);
  const challenge = isolatedDatabase.verificationChallenges.get(user.id);
  assert.ok(challenge.used_at);
  assert.notEqual(challenge.otp_hash, '654321');
});

test('verification keeps expiry, five-attempt lockout, and per-email resend limits', async () => {
  const isolatedDatabase = createDatabase();
  const isolatedApp = createApp({
    database: isolatedDatabase,
    databaseDialect: 'postgres',
    accountVerificationEmailConfiguration: testSmtpConfiguration,
    accountVerificationEmailSender: async () => {},
    verificationOtpGenerator: () => '123456',
    verificationOtpHmacSecret: 'test-account-verification-secret-32-bytes',
    verificationOtpExpiryMinutes: '10',
  });

  await withTemporaryAuthServer(isolatedApp, async (baseUrl) => {
    const firstEmail = 'attempt-limit@example.test';
    const firstRegistration = await fetch(`${baseUrl}/api/platform/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.222' },
      body: JSON.stringify(registrationPayload(firstEmail, '0986481880')),
    });
    assert.equal(firstRegistration.status, 202);
    const firstUser = isolatedDatabase.users.get(firstEmail);
    firstUser.status = 'active';
    firstUser.registration_review_status = 'approved';
    const firstResend = await fetch(`${baseUrl}/api/platform/account/verification/resend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.222' },
      body: JSON.stringify({ email: firstEmail }),
    });
    assert.equal(firstResend.status, 202);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const verification = await fetch(`${baseUrl}/api/platform/account/verification/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.222' },
        body: JSON.stringify({ email: firstEmail, code: '000000' }),
      });
      assert.equal(verification.status, 400);
    }
    assert.equal(isolatedDatabase.verificationChallenges.get(firstUser.id).attempts, 5);
    assert.ok(isolatedDatabase.verificationChallenges.get(firstUser.id).used_at);
    const lockedVerification = await fetch(`${baseUrl}/api/platform/account/verification/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.222' },
      body: JSON.stringify({ email: firstEmail, code: '123456' }),
    });
    assert.equal(lockedVerification.status, 400);
    assert.equal(isolatedDatabase.users.get(firstEmail).email_verified, false);

    const expiredEmail = 'expiry-check@example.test';
    const expiredRegistration = await fetch(`${baseUrl}/api/platform/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.223' },
      body: JSON.stringify(registrationPayload(expiredEmail, '0986481881')),
    });
    assert.equal(expiredRegistration.status, 202);
    const expiredUser = isolatedDatabase.users.get(expiredEmail);
    expiredUser.status = 'active';
    expiredUser.registration_review_status = 'approved';
    const expiredResend = await fetch(`${baseUrl}/api/platform/account/verification/resend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.223' },
      body: JSON.stringify({ email: expiredEmail }),
    });
    assert.equal(expiredResend.status, 202);
    isolatedDatabase.verificationChallenges.get(expiredUser.id).expires_at = new Date(Date.now() - 1);
    const expiredVerification = await fetch(`${baseUrl}/api/platform/account/verification/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.223' },
      body: JSON.stringify({ email: expiredEmail, code: '123456' }),
    });
    assert.equal(expiredVerification.status, 400);
    assert.equal(isolatedDatabase.users.get(expiredEmail).email_verified, false);

    const resendEmail = 'resend-limit@example.test';
    const resendRegistration = await fetch(`${baseUrl}/api/platform/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.224' },
      body: JSON.stringify(registrationPayload(resendEmail, '0986481882')),
    });
    assert.equal(resendRegistration.status, 202);
    const resendUser = isolatedDatabase.users.get(resendEmail);
    resendUser.status = 'active';
    resendUser.registration_review_status = 'approved';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const resend = await fetch(`${baseUrl}/api/platform/account/verification/resend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.224' },
        body: JSON.stringify({ email: resendEmail }),
      });
      assert.equal(resend.status, 202);
    }
    const rateLimitedResend = await fetch(`${baseUrl}/api/platform/account/verification/resend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.224' },
      body: JSON.stringify({ email: resendEmail }),
    });
    assert.equal(rateLimitedResend.status, 429);
  });
});

test('account verification codes cannot be reused after successful verification', async () => {
  const isolatedDatabase = createDatabase();
  const email = 'single-use-verification@example.test';
  const isolatedApp = createApp({
    database: isolatedDatabase,
    databaseDialect: 'postgres',
    accountVerificationEmailConfiguration: testSmtpConfiguration,
    accountVerificationEmailSender: async () => {},
    verificationOtpGenerator: () => '123456',
    verificationOtpHmacSecret: 'test-account-verification-secret-32-bytes',
    verificationOtpExpiryMinutes: '10',
  });

  await withTemporaryAuthServer(isolatedApp, async (baseUrl) => {
    const registration = await fetch(`${baseUrl}/api/platform/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.227' },
      body: JSON.stringify(registrationPayload(email, '0986481883')),
    });
    assert.equal(registration.status, 202);
    const user = isolatedDatabase.users.get(email);
    user.status = 'active';
    user.registration_review_status = 'approved';
    const resend = await fetch(`${baseUrl}/api/platform/account/verification/resend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.227' },
      body: JSON.stringify({ email }),
    });
    assert.equal(resend.status, 202);

    const verification = () => fetch(`${baseUrl}/api/platform/account/verification/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.227' },
      body: JSON.stringify({ email, code: '123456' }),
    });
    assert.equal((await verification()).status, 200);
    assert.equal((await verification()).status, 400);
  });

  assert.equal(isolatedDatabase.users.get(email).email_verified, true);
  assert.ok(isolatedDatabase.verificationChallenges.get(
    isolatedDatabase.users.get(email).id,
  ).used_at);
});

test('verification resend is generic and verification links expire and can be used once', async () => {
  const isolatedDatabase = createDatabase();
  const emails = [];
  const tokens = ['A'.repeat(43), 'B'.repeat(43)];
  let tokenIndex = 0;
  const isolatedApp = createApp({
    database: isolatedDatabase,
    databaseDialect: 'postgres',
    accountVerificationEmailConfiguration: testSmtpConfiguration,
    accountVerificationFrontendUrl: 'https://eventhub.example.test',
    accountVerificationEmailSender: async (message) => emails.push(message),
    verificationOtpGenerator: () => '123456',
    verificationTokenGenerator: () => tokens[tokenIndex++],
    verificationOtpHmacSecret: 'test-account-verification-secret-32-bytes',
    verificationOtpExpiryMinutes: '10',
  });

  await withTemporaryAuthServer(isolatedApp, async (baseUrl) => {
    const email = 'link-verification@example.test';
    const registration = await fetch(`${baseUrl}/api/platform/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.228' },
      body: JSON.stringify(registrationPayload(email, '0986481884')),
    });
    assert.equal(registration.status, 202);
    const user = isolatedDatabase.users.get(email);
    user.status = 'active';
    user.registration_review_status = 'approved';

    const resend = await fetch(`${baseUrl}/api/platform/account/verification/resend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.228' },
      body: JSON.stringify({ email }),
    });
    assert.equal(resend.status, 202);
    assert.deepEqual(await resend.json(), {
      message: 'If verification is required for this account, check its inbox for instructions.',
    });
    assert.equal(
      new URLSearchParams(new URL(emails[0].verificationUrl).hash.slice(1)).get('token'),
      tokens[0],
    );

    const verifyLink = (token, address) => fetch(`${baseUrl}/api/platform/account/verification/verify-link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.228' },
      body: JSON.stringify({ email: address, token }),
    });
    assert.equal((await verifyLink(tokens[0], email)).status, 200);
    assert.equal((await verifyLink(tokens[0], email)).status, 400);

    const expiredEmail = 'expired-link-verification@example.test';
    const expiredRegistration = await fetch(`${baseUrl}/api/platform/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.229' },
      body: JSON.stringify(registrationPayload(expiredEmail, '0986481885')),
    });
    assert.equal(expiredRegistration.status, 202);
    const expiredUser = isolatedDatabase.users.get(expiredEmail);
    expiredUser.status = 'active';
    expiredUser.registration_review_status = 'approved';
    const expiredResend = await fetch(`${baseUrl}/api/platform/account/verification/resend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.229' },
      body: JSON.stringify({ email: expiredEmail }),
    });
    assert.equal(expiredResend.status, 202);
    isolatedDatabase.verificationChallenges.get(expiredUser.id).expires_at = new Date(Date.now() - 1);
    assert.equal((await verifyLink(tokens[1], expiredEmail)).status, 400);
    assert.equal(expiredUser.email_verified, false);
  });
});

test('verification resend uses the same generic response for existing and unknown emails', async () => {
  const isolatedDatabase = createDatabase();
  const email = 'generic-verification-response@example.test';
  const isolatedApp = createApp({
    database: isolatedDatabase,
    databaseDialect: 'postgres',
    accountVerificationEmailConfiguration: testSmtpConfiguration,
    accountVerificationEmailSender: async () => {},
    verificationOtpGenerator: () => '123456',
    verificationOtpHmacSecret: 'test-account-verification-secret-32-bytes',
    verificationOtpExpiryMinutes: '10',
  });

  await withTemporaryAuthServer(isolatedApp, async (baseUrl) => {
    const registration = await fetch(`${baseUrl}/api/platform/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.230' },
      body: JSON.stringify(registrationPayload(email, '0986481886')),
    });
    assert.equal(registration.status, 202);
    const user = isolatedDatabase.users.get(email);
    user.status = 'active';
    user.registration_review_status = 'approved';

    const request = (address) => fetch(`${baseUrl}/api/platform/account/verification/resend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.230' },
      body: JSON.stringify({ email: address }),
    });
    const existing = await request(email);
    const unknown = await request('not-registered@example.test');
    assert.equal(existing.status, 202);
    assert.equal(unknown.status, 202);
    const existingBody = await existing.json();
    const unknownBody = await unknown.json();
    assert.deepEqual(existingBody, unknownBody);
    assert.deepEqual(existingBody, {
      message: 'If verification is required for this account, check its inbox for instructions.',
    });
  });
});

test('administrator session check returns empty state and platform session check rejects no cookie', async () => {
  const adminResponse = await fetch(`${baseUrl}/api/auth/me`);
  const platformResponse = await fetch(`${baseUrl}/api/platform/me`);

  assert.equal(adminResponse.status, 200);
  assert.deepEqual(await adminResponse.json(), { user: null });
  assert.equal(platformResponse.status, 401);
  assert.deepEqual(await platformResponse.json(), { message: 'Unauthorized' });
});

test('public auth alias rejects attempts to register an administrator role', async () => {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Unauthorized Admin',
      email: 'unauthorized-admin@example.test',
      phone: '0986481891',
      password: 'StrongPass123',
      accountType: 'admin',
      acceptedTerms: true,
    }),
  });

  assert.equal(response.status, 400);
  assert.equal((await response.json()).field, 'accountType');
  assert.equal(database.users.has('unauthorized-admin@example.test'), false);
});

test('platform session inspection does not disguise a database schema error as 401', async () => {
  const token = 'schema-error-platform-session';
  database.addPlatformSession(token);
  database.setSessionInspectionFailure(Object.assign(
    new Error('column roles.is_super_admin does not exist'),
    { code: '42703' },
  ));
  try {
    const response = await fetch(`${baseUrl}/api/platform/me`, {
      headers: { Cookie: `platform_session=${token}` },
    });

    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), {
      message: 'The request could not be completed.',
      code: '42703',
    });
    assert.doesNotMatch(response.headers.get('set-cookie') || '', /platform_session=;/);
  } finally {
    database.setSessionInspectionFailure(null);
    database.sessions.delete(hashToken(token));
  }
});

test('administrator auth creates an administrator session and logout invalidates it', async () => {
  const email = `admin-session-${Date.now()}@example.test`;
  const password = 'AssignedPass123!';
  const userId = 9001;
  database.users.set(email, {
    id: userId,
    full_name: 'Postgres Administrator',
    email,
    username: 'postgres_administrator',
    phone: '0986481899',
    password_hash: await bcrypt.hash(password, 4),
    preferred_language: 'en',
    status: 'active',
    email_verified: true,
  });
  database.roleAssignments.push({ userId, roleId: 5 });

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(login.status, 200);
  const adminCookie = login.headers.get('set-cookie').split(';', 1)[0];
  assert.match(adminCookie, /^admin_session=/);
  assert.equal(database.sessions.size, 0);
  assert.ok(database.adminSessions.size > 0);

  const session = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: adminCookie } });
  assert.equal(session.status, 200);
  const sessionBody = await session.json();
  assert.equal((sessionBody.data?.user ?? sessionBody.user).role, 'admin');

  const logout = await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST',
    headers: { Cookie: adminCookie },
  });
  assert.equal(logout.status, 204);
  assert.equal(database.adminSessions.has(hashToken(decodeURIComponent(adminCookie.split('=')[1]))), false);

  const invalidated = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: adminCookie } });
  assert.equal(invalidated.status, 401);

  const usernameLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.241' },
    body: JSON.stringify({ email: 'postgres_administrator', password }),
  });
  assert.equal(usernameLogin.status, 200);
  const usernameAdminCookie = usernameLogin.headers.get('set-cookie').split(';', 1)[0];
  assert.match(usernameAdminCookie, /^admin_session=/);
  const usernameAdminSession = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Cookie: usernameAdminCookie },
  });
  assert.equal(usernameAdminSession.status, 200);
  const usernameSessionBody = await usernameAdminSession.json();
  assert.equal((usernameSessionBody.data?.user ?? usernameSessionBody.user).role, 'admin');
  const usernameAdminLogout = await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST',
    headers: { Cookie: usernameAdminCookie },
  });
  assert.equal(usernameAdminLogout.status, 204);
});

test('administrator login trusts the canonical role when legacy role metadata conflicts', async () => {
  const isolatedDatabase = createDatabase();
  const email = `canonical-admin-${Date.now()}@example.test`;
  const password = 'AssignedPass123!';
  const userId = 9005;
  isolatedDatabase.users.set(email, {
    id: userId,
    full_name: 'Canonical Administrator',
    email,
    username: 'canonical_administrator',
    password_hash: await bcrypt.hash(password, 4),
    status: 'active',
    email_verified: true,
    registration_review_status: 'approved',
  });
  isolatedDatabase.roleAssignments.push({ userId, roleId: 5 });

  const query = isolatedDatabase.query.bind(isolatedDatabase);
  isolatedDatabase.query = async (sql, values) => {
    const result = await query(sql, values);
    if (sql.includes('WHERE LOWER(u.email) = $1 OR LOWER(u.username) = $1') && result.rows.length) {
      return {
        ...result,
        rows: result.rows.map((row) => ({
          ...row,
          role: 'customer',
          main_role: ' ADMIN ',
          is_admin: false,
          is_super_admin: false,
        })),
      };
    }
    return result;
  };

  const app = createApp({ database: isolatedDatabase, databaseDialect: 'postgres' });
  await withTemporaryAuthServer(app, async (isolatedBaseUrl) => {
    const login = await fetch(`${isolatedBaseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });

    assert.equal(login.status, 200);
    assert.equal((await login.json()).user.role, 'admin');
    assert.match(login.headers.get('set-cookie'), /^admin_session=/);
  });
});

test('custom-named administrator main_role is honored for login, session retrieval, and dashboard tasks', async () => {
  const isolatedDatabase = createDatabase();
  const email = `main-role-admin-${Date.now()}@example.test`;
  const password = 'AssignedPass123!';
  const userId = 9004;
  isolatedDatabase.users.set(email, {
    id: userId,
    full_name: 'Mapped Administrator',
    email,
    username: 'mapped_administrator',
    password_hash: await bcrypt.hash(password, 4),
    preferred_language: 'en',
    status: 'active',
    email_verified: true,
    registration_review_status: 'approved',
  });
  isolatedDatabase.roleAssignments.push({ userId, roleId: 7 });

  const app = createApp({
    database: isolatedDatabase,
    databaseDialect: 'postgres',
  });
  await withTemporaryAuthServer(app, async (isolatedBaseUrl) => {
    const login = await fetch(`${isolatedBaseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '198.51.100.233',
      },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(login.status, 200);
    assert.equal((await login.json()).user.role, 'admin');
    const adminCookie = login.headers.get('set-cookie').split(';', 1)[0];
    assert.match(adminCookie, /^admin_session=/);

    const session = await fetch(`${isolatedBaseUrl}/api/auth/me`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(session.status, 200);
    const sessionUser = (await session.json()).user;
    assert.equal(sessionUser.role, 'admin');
    assert.deepEqual(sessionUser.roles, ['Admin']);

    const tasks = await fetch(`${isolatedBaseUrl}/api/admin/dashboard/tasks`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(tasks.status, 200, await tasks.clone().text());
    assert.deepEqual((await tasks.json()).data, [{
      id: 501,
      title: 'Review event checklist',
      status: 'open',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    }]);

    isolatedDatabase.setDashboardTaskQueryFailure(new Error('dashboard task query failed'));
    const failedTasks = await fetch(`${isolatedBaseUrl}/api/admin/dashboard/tasks`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(failedTasks.status, 500);
    assert.deepEqual(await failedTasks.json(), {
      message: 'The request could not be completed.',
      code: 'INTERNAL_SERVER_ERROR',
    });
    isolatedDatabase.setDashboardTaskQueryFailure(null);

    const dashboardAccess = await fetch(`${isolatedBaseUrl}/api/admin/settings/email-verification-status`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(dashboardAccess.status, 200, await dashboardAccess.clone().text());

    const invalidPlatformSession = await fetch(`${isolatedBaseUrl}/api/platform/me`, {
      headers: { Cookie: 'platform_session=invalid-platform-session' },
    });
    assert.equal(invalidPlatformSession.status, 401);

    const platformLogin = await fetch(`${isolatedBaseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(platformLogin.status, 200);
    assert.equal((await platformLogin.json()).user.role, 'admin');
    const platformCookie = platformLogin.headers.get('set-cookie').split(';', 1)[0];
    assert.match(platformCookie, /^platform_session=/);

    const platformSession = await fetch(`${isolatedBaseUrl}/api/platform/me`, {
      headers: { Cookie: platformCookie },
    });
    assert.equal(platformSession.status, 200, await platformSession.clone().text());
    assert.equal((await platformSession.json()).data.user.role, 'admin');
  });
});

test('administrator auth rejects ordinary accounts without creating a session', async () => {
  const isolatedDatabase = createDatabase();
  const email = 'ordinary-account-admin-login@example.test';
  const userId = 9003;
  isolatedDatabase.users.set(email, {
    id: userId,
    full_name: 'Ordinary Account',
    email,
    username: 'ordinary_account',
    password_hash: await bcrypt.hash('AssignedPass123!', 4),
    preferred_language: 'en',
    status: 'active',
    email_verified: true,
    registration_review_status: 'approved',
  });
  isolatedDatabase.roleAssignments.push({ userId, roleId: 2 });

  const isolatedApp = createApp({
    database: isolatedDatabase,
    databaseDialect: 'postgres',
  });
  await withTemporaryAuthServer(isolatedApp, async (isolatedBaseUrl) => {
    const response = await fetch(`${isolatedBaseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '198.51.100.231',
      },
      body: JSON.stringify({ email, password: 'AssignedPass123!' }),
    });

    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), {
      code: 'ADMIN_ACCESS_DENIED',
      message: 'This account is not authorized for administrator access.',
    });
    const deniedAudit = isolatedDatabase.audits.find((values) => values[1] === 'auth.admin_login_denied');
    assert.ok(deniedAudit);
    assert.equal(deniedAudit[0], userId);
    assert.equal(deniedAudit[6], 'failure');
    assert.ok(deniedAudit[4]);
    assert.equal(JSON.parse(deniedAudit[3]).reason, 'not_administrator');
    assert.ok(isolatedDatabase.loginAttemptEvents.some((values) => values[2] === false));
    assert.equal(isolatedDatabase.sessions.size, 0);
    assert.equal(isolatedDatabase.adminSessions.size, 0);

    const platformLogin = await fetch(`${isolatedBaseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'AssignedPass123!' }),
    });
    assert.equal(platformLogin.status, 200);
    const platformCookie = platformLogin.headers.get('set-cookie').split(';', 1)[0];
    const dashboardTasks = await fetch(`${isolatedBaseUrl}/api/admin/dashboard/tasks`, {
      headers: { Cookie: platformCookie },
    });
    assert.equal(dashboardTasks.status, 403);
    assert.deepEqual(await dashboardTasks.json(), { error: 'Access denied.' });

    const anonymousDashboardTasks = await fetch(`${isolatedBaseUrl}/api/admin/dashboard/tasks`);
    assert.equal(anonymousDashboardTasks.status, 401);
  });
});

test('administrator display names cannot grant administrator access without a stable role key', async () => {
  const isolatedDatabase = createDatabase();
  const email = 'display-name-only-admin@example.test';
  const userId = 9012;
  isolatedDatabase.users.set(email, {
    id: userId,
    full_name: 'Display Name Admin',
    email,
    username: 'display_name_admin',
    password_hash: await bcrypt.hash('AssignedPass123!', 4),
    preferred_language: 'en',
    status: 'active',
    email_verified: true,
    registration_review_status: 'approved',
  });
  isolatedDatabase.roleAssignments.push({ userId, roleId: 8 });

  const isolatedApp = createApp({ database: isolatedDatabase, databaseDialect: 'postgres' });
  await withTemporaryAuthServer(isolatedApp, async (isolatedBaseUrl) => {
    const response = await fetch(`${isolatedBaseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'AssignedPass123!' }),
    });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), {
      code: 'ADMIN_ACCESS_DENIED',
      message: 'This account is not authorized for administrator access.',
    });
    assert.equal(isolatedDatabase.adminSessions.size, 0);
  });
});

test('administrator login returns a generic 403 for inactive accounts and roles', async () => {
  const isolatedDatabase = createDatabase();
  const accounts = [
    { email: 'inactive-admin-account@example.test', id: 9010, status: 'suspended' },
    { email: 'inactive-admin-role@example.test', id: 9011, status: 'active', role_is_active: false },
  ];
  for (const account of accounts) {
    isolatedDatabase.users.set(account.email, {
      id: account.id,
      full_name: 'Synthetic Administrator',
      email: account.email,
      username: account.email.split('@')[0],
      password_hash: await bcrypt.hash('AssignedPass123!', 4),
      preferred_language: 'en',
      status: account.status,
      email_verified: true,
      registration_review_status: 'approved',
      role_is_active: account.role_is_active,
    });
    isolatedDatabase.roleAssignments.push({ userId: account.id, roleId: 7 });
  }

  const isolatedApp = createApp({ database: isolatedDatabase, databaseDialect: 'postgres' });
  await withTemporaryAuthServer(isolatedApp, async (isolatedBaseUrl) => {
    for (const account of accounts) {
      const response = await fetch(`${isolatedBaseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: account.email, password: 'AssignedPass123!' }),
      });
      assert.equal(response.status, 403);
      assert.deepEqual(await response.json(), {
        code: 'ADMIN_ACCESS_DENIED',
        message: 'This account is not authorized for administrator access.',
      });
    }
    assert.equal(isolatedDatabase.sessions.size, 0);
    assert.equal(isolatedDatabase.adminSessions.size, 0);
  });
});

test('unverified administrators cannot log in or reuse an existing administrator session', async () => {
  const isolatedDatabase = createDatabase();
  const email = 'unverified-administrator@example.test';
  const password = 'AssignedPass123!';
  const userId = 9002;
  isolatedDatabase.users.set(email, {
    id: userId,
    full_name: 'Unverified Administrator',
    email,
    username: 'unverified_administrator',
    password_hash: await bcrypt.hash(password, 4),
    status: 'active',
    email_verified: false,
    registration_review_status: 'approved',
  });
  isolatedDatabase.roleAssignments.push({ userId, roleId: 5 });

  const isolatedApp = createApp({
    database: isolatedDatabase,
    databaseDialect: 'postgres',
  });
  await withTemporaryAuthServer(isolatedApp, async (isolatedBaseUrl) => {
    const login = await fetch(`${isolatedBaseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(login.status, 403);
    assert.equal((await login.json()).code, 'ADMIN_ACCESS_DENIED');
    assert.equal(login.headers.get('set-cookie'), null);
    assert.equal(isolatedDatabase.adminSessions.size, 0);

    const token = 'pre-existing-unverified-admin-session';
    isolatedDatabase.adminSessions.set(hashToken(token), {
      userId,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const session = await fetch(`${isolatedBaseUrl}/api/auth/me`, {
      headers: { Cookie: `admin_session=${token}` },
    });
    assert.equal(session.status, 401);
    isolatedDatabase.adminSessions.delete(hashToken(token));
  });
});

test('normal platform login accepts customer, provider, and organizer roles without admin permissions', async () => {
  const password = 'AssignedPass123!';
  const accounts = [
    {
      email: 'role-customer@example.test',
      username: 'role_customer',
      roleId: 2,
      expectedRole: 'customer',
    },
    {
      email: 'role-provider@example.test',
      username: 'role_provider',
      roleId: 3,
      expectedRole: 'provider',
      expectedCapabilities: { events: true, services: true },
      requiresVerification: true,
    },
    {
      email: 'role-organizer@example.test',
      username: 'role_organizer',
      roleId: 6,
      expectedRole: 'provider',
      expectedCapabilities: { events: true, services: false },
    },
    {
      email: 'role-vendor@example.test',
      username: 'role_vendor',
      roleId: 4,
      expectedRole: 'provider',
      expectedCapabilities: { events: false, services: true },
    },
  ];

  for (const [index, account] of accounts.entries()) {
    const userId = 9100 + index;
    database.users.set(account.email, {
      id: userId,
      full_name: 'Verified Platform User',
      email: account.email,
      username: account.username,
      password_hash: await bcrypt.hash(password, 4),
      status: 'active',
      email_verified: !account.requiresVerification,
      registration_review_status: 'approved',
    });
    database.roleAssignments.push({ userId, roleId: account.roleId });

    if (account.requiresVerification) {
      const resend = await fetch(`${baseUrl}/api/platform/account/verification/resend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: account.email }),
      });
      assert.equal(resend.status, 202);
      const verification = await fetch(`${baseUrl}/api/platform/account/verification/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: account.email,
          code: deliveredVerificationCodes.get(account.email),
        }),
      });
      assert.equal(verification.status, 200);
      assert.equal(verification.headers.get('set-cookie'), null);
      assert.equal(database.users.get(account.email).email_verified, true);
    }

    for (const [identifierIndex, identifier] of [account.email, account.username].entries()) {
      const response = await fetch(`${baseUrl}/api/platform/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': `198.51.100.${242 + index * 2 + identifierIndex}`,
        },
        body: JSON.stringify({ email: identifier, password }),
      });
      const body = await response.json();
      assert.equal(response.status, 200);
      assert.equal(body.user.role, account.expectedRole);
      if (account.expectedCapabilities) {
        assert.deepEqual(body.user.providerCapabilities, account.expectedCapabilities);
      }
      assert.match(response.headers.get('set-cookie') || '', /^platform_session=/);
      const cookie = response.headers.get('set-cookie').split(';', 1)[0];
      const session = await fetch(`${baseUrl}/api/platform/me`, {
        headers: { Cookie: cookie },
      });
      assert.equal(session.status, 200);
      const sessionBody = await session.json();
      const sessionUser = sessionBody.data?.user ?? sessionBody.user;
      assert.equal(sessionUser.role, account.expectedRole);
      if (account.expectedCapabilities) {
        assert.deepEqual(sessionUser.providerCapabilities, account.expectedCapabilities);
      }
      const logout = await fetch(`${baseUrl}/api/platform/logout`, {
        method: 'POST',
        headers: { Cookie: cookie },
      });
      assert.equal(logout.status, 204);
    }
  }

  const customerLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': '198.51.100.232',
    },
    body: JSON.stringify({ email: accounts[0].email, password }),
  });
  assert.equal(customerLogin.status, 403);
  assert.deepEqual(await customerLogin.json(), {
    code: 'ADMIN_ACCESS_DENIED',
    message: 'This account is not authorized for administrator access.',
  });
});

test('provider login retains its canonical role across session rehydration with normalized role metadata', async () => {
  const isolatedDatabase = createDatabase();
  const email = 'normalized-provider@example.test';
  const password = 'AssignedPass123!';
  const userId = 9110;
  isolatedDatabase.users.set(email, {
    id: userId,
    full_name: 'Normalized Provider',
    email,
    username: 'normalized_provider',
    password_hash: await bcrypt.hash(password, 4),
    status: 'active',
    email_verified: true,
    registration_review_status: 'approved',
  });
  isolatedDatabase.roleNames.set(9, 'Event Partner');
  isolatedDatabase.roleMainRoles.set(9, ' PROVIDER ');
  isolatedDatabase.roleAssignments.push({ userId, roleId: 9 });

  const app = createApp({ database: isolatedDatabase, databaseDialect: 'postgres' });
  await withTemporaryAuthServer(app, async (isolatedBaseUrl) => {
    const login = await fetch(`${isolatedBaseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(login.status, 200);
    assert.equal((await login.json()).user.role, 'provider');

    const cookie = login.headers.get('set-cookie').split(';', 1)[0];
    const session = await fetch(`${isolatedBaseUrl}/api/platform/me`, {
      headers: { Cookie: cookie },
    });
    assert.equal(session.status, 200);
    assert.equal((await session.json()).data.user.role, 'provider');

    const logout = await fetch(`${isolatedBaseUrl}/api/platform/logout`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    assert.equal(logout.status, 204);
    assert.equal(isolatedDatabase.sessions.size, 0);
  });
});

test('PostgreSQL application auth persists registration, login, and session operations', async () => {
  const sessionsBeforeRegistration = database.sessions.size;
  const email = `pg-auth-${Date.now()}@example.test`;
  const password = 'StrongPass123!';
  const registrationStartedAt = performance.now();
  const registerResponse = await fetch(`${baseUrl}/api/platform/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept-Language': 'am', 'X-Forwarded-For': '198.51.100.11' },
    body: JSON.stringify({
      fullName: 'Postgres Auth User',
      email,
      phone: '0986481821',
      password,
      confirmPassword: password,
      acceptedTerms: true,
    }),
  });
  assert.ok(performance.now() - registrationStartedAt < 2000, 'local registration should complete in under two seconds');
  const registered = await registerResponse.json();
  assert.equal(registerResponse.status, 202, `${JSON.stringify(registered)} ${database.unexpectedQuery || ''}`);
  assert.deepEqual(registered.data, {
    registrationPending: true,
    status: 'pending',
    registrationReviewStatus: 'pending',
    role: 'customer',
  });
  assert.equal(JSON.stringify(registered).includes('123456'), false);
  assert.equal(database.roleAssignments.at(-1).roleId, 2);
  assert.equal(database.audits.at(-1)[1], 'auth.register');
  assert.equal(Object.hasOwn(database.users.get(email), 'username'), false);
  assert.equal(await bcrypt.compare(password, database.users.get(email).password_hash), true);
  assert.equal(registerResponse.headers.get('set-cookie'), null);
  assert.equal(database.sessions.size, sessionsBeforeRegistration);
  assert.equal(deliveredVerificationCodes.has(email), false);
  assert.equal(database.users.get(email).email_verified, false);
  assert.equal(database.users.get(email).registration_review_status, 'pending');

  const unverifiedLogin = await fetch(`${baseUrl}/api/platform/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(unverifiedLogin.status, 403);
  const pendingLoginBody = await unverifiedLogin.json();
  assert.equal(pendingLoginBody.code, 'REGISTRATION_PENDING_APPROVAL');
  assert.match(pendingLoginBody.message, /pending administrator approval/i);

  const approvedUser = database.users.get(email);
  approvedUser.status = 'active';
  const pendingApprovalResend = await fetch(`${baseUrl}/api/platform/account/verification/resend`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  assert.equal(pendingApprovalResend.status, 202);
  assert.equal(database.verificationChallenges.has(approvedUser.id), false);
  const inconsistentPendingLogin = await fetch(`${baseUrl}/api/platform/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.220' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(inconsistentPendingLogin.status, 403);
  assert.equal((await inconsistentPendingLogin.json()).code, 'REGISTRATION_PENDING_APPROVAL');

  approvedUser.registration_review_status = 'approved';
  approvedUser.registration_reviewed_by = 5;
  approvedUser.registration_reviewed_at = new Date();
  const approvedLogin = await fetch(`${baseUrl}/api/platform/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(approvedLogin.status, 403);
  assert.equal((await approvedLogin.json()).code, 'EMAIL_VERIFICATION_REQUIRED');
  assert.equal(database.users.get(email).email_verified, false);

  const resendVerification = await fetch(`${baseUrl}/api/platform/account/verification/resend`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  assert.equal(resendVerification.status, 202);
  assert.equal(deliveredVerificationCodes.get(email), '123456');
  const sessionsBeforePendingVerification = database.sessions.size;
  approvedUser.registration_review_status = 'pending';
  const pendingApprovalVerification = await fetch(`${baseUrl}/api/platform/account/verification/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, code: deliveredVerificationCodes.get(email) }),
  });
  assert.equal(pendingApprovalVerification.status, 400);
  assert.equal(pendingApprovalVerification.headers.get('set-cookie'), null);
  assert.equal(database.users.get(email).email_verified, false);
  assert.equal(database.sessions.size, sessionsBeforePendingVerification);
  approvedUser.registration_review_status = 'approved';
  const invalidVerification = await fetch(`${baseUrl}/api/platform/account/verification/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, code: '654321' }),
  });
  assert.equal(invalidVerification.status, 400);
  assert.equal(database.users.get(email).email_verified, false);
  const validVerification = await fetch(`${baseUrl}/api/platform/account/verification/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, code: deliveredVerificationCodes.get(email) }),
  });
  assert.equal(validVerification.status, 200);
  assert.equal(database.users.get(email).email_verified, true);
  assert.equal(validVerification.headers.get('set-cookie'), null);
  assert.equal(database.sessions.size, sessionsBeforeRegistration);

  const verifiedLogin = await fetch(`${baseUrl}/api/platform/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(verifiedLogin.status, 200);
  assert.equal((await verifiedLogin.json()).user.role, 'customer');
  const registrationCookie = verifiedLogin.headers.get('set-cookie').split(';', 1)[0];
  assert.match(registrationCookie, /^platform_session=/);
  assert.equal(database.sessions.size, sessionsBeforeRegistration + 1);
  assert.equal(database.users.get(email).email_verified, true);
  const registrationSession = await fetch(`${baseUrl}/api/platform/me`, {
    headers: { Cookie: registrationCookie },
  });
  assert.equal((await registrationSession.json()).data.user.role, 'customer');
  approvedUser.registration_review_status = 'pending';
  const blockedPendingSession = await fetch(`${baseUrl}/api/customer/profile`, {
    method: 'PATCH',
    headers: { Cookie: registrationCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fullName: 'Should Not Be Saved', phone: '+251986481890' }),
  });
  assert.equal(blockedPendingSession.status, 401);
  assert.equal(approvedUser.full_name, 'Postgres Auth User');
  approvedUser.registration_review_status = 'approved';
  const updatedProfile = await fetch(`${baseUrl}/api/customer/profile`, {
    method: 'PATCH',
    headers: { Cookie: registrationCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fullName: 'Updated Postgres Auth User', phone: ' (078) 648-1890 ' }),
  });
  assert.equal(updatedProfile.status, 200);
  assert.equal((await updatedProfile.json()).data.phone, '+251786481890');
  assert.equal(database.users.get(email).phone, '+251786481890');

  const incorrectPassword = await fetch(`${baseUrl}/api/platform/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.12' },
    body: JSON.stringify({ email, password: 'Incorrect123' }),
  });
  assert.equal(incorrectPassword.status, 401);
  assert.equal((await incorrectPassword.json()).message, 'Invalid username/email or password');

  const providerEmail = `provider-${Date.now()}@example.test`;
  const roleAssignmentCount = database.roleAssignments.length;
  const providerRegistration = await fetch(`${baseUrl}/api/platform/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.13' },
    body: JSON.stringify({
      fullName: 'Public Provider Signup',
      email: providerEmail,
      phone: '0986481822',
      password,
      acceptedTerms: true,
      accountType: 'provider',
    }),
  });
  assert.equal(providerRegistration.status, 400);
  assert.equal(database.users.has(providerEmail), false);
  assert.equal(database.roleAssignments.length, roleAssignmentCount);

    const missingCustomerName = await fetch(`${baseUrl}/api/platform/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.14' },
      body: JSON.stringify({
        email: `missing-name-${Date.now()}@example.test`,
        phone: '0986481837',
        password,
        confirmPassword: password,
        accountType: 'Customer',
        acceptedTerms: true,
      }),
    });
    assert.equal(missingCustomerName.status, 400);
    assert.equal((await missingCustomerName.json()).field, 'fullName');

    const missingCustomerEmail = await fetch(`${baseUrl}/api/platform/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.18' },
      body: JSON.stringify({
        fullName: 'Customer Without Email',
        phone: '0986481838',
        password,
        confirmPassword: password,
        accountType: 'Customer',
        acceptedTerms: true,
      }),
    });
    assert.equal(missingCustomerEmail.status, 400);
    assert.equal((await missingCustomerEmail.json()).field, 'email');

  const previousAssignmentCount = database.roleAssignments.length;
  const adminEmail = `admin-${Date.now()}@example.test`;
  const adminRegistration = await fetch(`${baseUrl}/api/platform/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.15' },
    body: JSON.stringify({ fullName: 'Self Registered Admin', email: adminEmail, phone: '0986481824', password, confirmPassword: password, accountType: 'Admin', acceptedTerms: true }),
  });
  assert.equal(adminRegistration.status, 400);
  assert.equal(database.roleAssignments.length, previousAssignmentCount);
  assert.equal(database.users.has(adminEmail), false);

  const vendorRegistration = await fetch(`${baseUrl}/api/platform/register`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.19' },
  body: JSON.stringify({ fullName: 'Self Registered Vendor', email: 'vendor-role@example.test', phone: '0986481839', password, confirmPassword: password, accountType: 'Vendor', acceptedTerms: true }),
  });
  assert.equal(vendorRegistration.status, 400);
  assert.equal(database.users.has('vendor-role@example.test'), false);

  const duplicateRegistration = await fetch(`${baseUrl}/api/platform/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.16' },
    body: JSON.stringify({ fullName: 'Duplicate User', email, phone: '0986481825', password, confirmPassword: password, accountType: 'customer', acceptedTerms: true }),
  });
  assert.equal(duplicateRegistration.status, 409);
  assert.deepEqual(await duplicateRegistration.json(), {
    error: 'That email address is already in use.',
    field: 'email',
  });
  assert.equal(database.roleAssignments.length, previousAssignmentCount);

  const duplicatePhoneRegistration = await fetch(`${baseUrl}/api/platform/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.20' },
    body: JSON.stringify({ fullName: 'Duplicate Phone', email: 'different@example.test', phone: '0786481890', password, confirmPassword: password, accountType: 'customer', acceptedTerms: true }),
  });
  assert.equal(duplicatePhoneRegistration.status, 409);
  assert.deepEqual(await duplicatePhoneRegistration.json(), {
    error: 'That phone number is already in use.',
    field: 'phone',
  });

  const loginResponse = await fetch(`${baseUrl}/api/platform/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(loginResponse.status, 200);
  const caseInsensitiveLogin = await fetch(`${baseUrl}/api/platform/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': '198.51.100.17',
    },
    body: JSON.stringify({ email: email.toUpperCase(), password }),
  });
  assert.equal(caseInsensitiveLogin.status, 200);
  const usernameLogin = await fetch(`${baseUrl}/api/platform/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'valid_unused_username', password }),
  });
  assert.equal(usernameLogin.status, 401);

  const phoneOnlyRegistration = await fetch(`${baseUrl}/api/platform/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.18' },
    body: JSON.stringify({
      fullName: '',
      email: '',
      phone: '+251986481830',
      password,
      confirmPassword: password,
      accountType: 'customer',
      acceptedTerms: true,
    }),
  });
  const phoneOnlyResult = await phoneOnlyRegistration.json();
  assert.equal(phoneOnlyRegistration.status, 400, JSON.stringify(phoneOnlyResult));
  assert.equal(phoneOnlyResult.field, 'fullName');

  const cookie = loginResponse.headers.get('set-cookie').split(';', 1)[0];
  const meResponse = await fetch(`${baseUrl}/api/platform/me`, { headers: { Cookie: cookie } });
  const me = await meResponse.json();
  assert.equal(me.data.user.id, database.users.get(email).id);
  assert.equal(me.data.user.preferred_language, 'am');

  const logoutResponse = await fetch(`${baseUrl}/api/platform/logout`, {
    method: 'POST',
    headers: { Cookie: cookie },
  });
  assert.equal(logoutResponse.status, 204);
  const sessionCookieValue = decodeURIComponent(cookie.slice(cookie.indexOf('=') + 1));
  assert.equal(database.sessions.has(hashToken(sessionCookieValue)), false);
  database.users.get(email).status = 'suspended';
  const inactiveLogin = await fetch(`${baseUrl}/api/platform/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(inactiveLogin.status, 403);
  assert.equal((await inactiveLogin.json()).message, 'This account is inactive. Contact support for assistance.');
});

test('PostgreSQL login returns a generic error for an unknown email', async () => {
  const unknown = await fetch(`${baseUrl}/api/platform/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `unknown-${Date.now()}@example.test`, password: 'Pass1234' }),
  });
  assert.equal(unknown.status, 401);
  assert.equal((await unknown.json()).message, 'Invalid username/email or password');
});

test('PostgreSQL login hides database details and returns a safe availability response', async () => {
  const failure = Object.assign(new Error('Sensitive database detail'), { code: 'XX000' });
  const loggedErrors = [];
  const originalConsoleError = console.error;
  database.setLoginQueryFailure(failure);
  console.error = (...args) => loggedErrors.push(args);

  let response;
  try {
    response = await fetch(`${baseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'account@example.test', password: 'synthetic-password' }),
    });
  } finally {
    console.error = originalConsoleError;
    database.setLoginQueryFailure(null);
  }

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    message: 'Sign-in is temporarily unavailable. Please try again.',
    code: 'LOGIN_UNAVAILABLE',
  });
  const loggedOutput = loggedErrors
    .flatMap((args) => args.map((value) => (
      typeof value === 'string' ? value : JSON.stringify(value)
    )))
    .join('\n');
  assert.match(loggedOutput, /\[auth\.login\] request failed/);
  assert.match(loggedOutput, /code.*XX000/);
  assert.match(loggedOutput, /Error: Sensitive database detail/);
});

test('PostgreSQL login reports outdated security schema for missing administrator role columns', async () => {
  for (const column of ['is_super_admin', 'main_role']) {
    const failure = Object.assign(
      new Error(`column roles.${column} does not exist`),
      { code: '42703', schema: 'public', table: 'roles', column },
    );
    const loggedErrors = [];
    const originalConsoleError = console.error;
    database.setLoginQueryFailure(failure);
    console.error = (...args) => loggedErrors.push(args);

    try {
      const response = await fetch(`${baseUrl}/api/platform/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': column === 'main_role' ? '198.51.100.242' : '198.51.100.243',
        },
        body: JSON.stringify({ email: 'account@example.test', password: 'synthetic-password' }),
      });
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), {
        message: 'Security schema is not up to date. Run migrations.',
        code: 'DB_SCHEMA_INCOMPLETE',
      });
    } finally {
      console.error = originalConsoleError;
      database.setLoginQueryFailure(null);
    }

    const loggedOutput = loggedErrors
      .flatMap((args) => args.map((value) => (
        typeof value === 'string' ? value : JSON.stringify(value)
      )))
      .join('\n');
    assert.match(loggedOutput, new RegExp(`column roles\\.${column} does not exist`));
  }
});

test('PostgreSQL login rejects missing and hashless-account credentials without throwing', async () => {
  for (const [email, username, passwordHash] of [
    ['oauth-null@example.test', 'oauth_null', null],
    ['oauth-empty@example.test', 'oauth_empty', ''],
  ]) {
    const userId = database.users.size + 900;
    database.users.set(email, {
      id: userId,
      full_name: 'OAuth-only account',
      username,
      email,
      password_hash: passwordHash,
      status: 'active',
    });
    database.roleAssignments.push({ userId, roleId: 2 });
    const response = await fetch(`${baseUrl}/api/platform/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': `198.51.100.${246 + database.users.size % 8}`,
      },
      body: JSON.stringify({ email: username, password: 'AnyPassword123' }),
    });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { message: 'Invalid username/email or password' });
    assert.equal(response.headers.has('set-cookie'), false);
  }

  const missingFields = await fetch(`${baseUrl}/api/platform/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': '198.51.100.245',
    },
    body: JSON.stringify({}),
  });
  assert.equal(missingFields.status, 400);
  assert.deepEqual(await missingFields.json(), {
    message: 'Enter a valid username, email, or phone number and password.',
  });
});

test('invitation password tokens are hashed, expire, and can be used only once', async () => {
  const token = 'unit-test-invitation-token-which-is-long-enough';
  const invitedEmail = `invited-${Date.now()}@example.test`;
  const invitedUser = {
    id: 900,
    full_name: 'Invited Customer',
    email: invitedEmail,
    password_hash: 'unusable-random-hash',
    status: 'pending',
    email_verified: false,
    registration_review_status: null,
  };
  database.users.set(invitedEmail, invitedUser);
  database.passwordTokens.set(hashToken(token), {
    userId: invitedUser.id,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    usedAt: null,
  });
  assert.equal(database.passwordTokens.has(token), false);

  const accepted = await fetch(`${baseUrl}/api/platform/set-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, password: 'InvitedPassword123!' }),
  });
  assert.equal(accepted.status, 200);
  assert.equal(invitedUser.status, 'active');
  assert.equal(invitedUser.email_verified, true);
  assert.equal(await bcrypt.compare('InvitedPassword123!', invitedUser.password_hash), true);
  assert.ok(database.passwordTokens.get(hashToken(token)).usedAt);

  const replay = await fetch(`${baseUrl}/api/platform/set-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, password: 'AnotherPassword123!' }),
  });
  assert.equal(replay.status, 400);

  const expiredToken = 'expired-invitation-token-which-is-long-enough';
  const expiredUser = {
    id: 901,
    full_name: 'Expired Invite',
    email: `expired-${Date.now()}@example.test`,
    password_hash: 'unusable-random-hash',
    status: 'pending',
  };
  database.users.set(expiredUser.email, expiredUser);
  database.passwordTokens.set(hashToken(expiredToken), {
    userId: expiredUser.id,
    expiresAt: new Date(Date.now() - 1000),
    usedAt: null,
  });
  const expired = await fetch(`${baseUrl}/api/platform/set-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: expiredToken, password: 'ExpiredPassword123!' }),
  });
  assert.equal(expired.status, 400);
  assert.equal(expiredUser.status, 'pending');

  const reviewPendingToken = 'review-pending-invitation-token-which-is-long';
  const reviewPendingUser = {
    id: 902,
    full_name: 'Review Pending Invite',
    email: `review-pending-${Date.now()}@example.test`,
    password_hash: null,
    status: 'pending',
    email_verified: false,
    registration_review_status: 'pending',
  };
  database.users.set(reviewPendingUser.email, reviewPendingUser);
  database.passwordTokens.set(hashToken(reviewPendingToken), {
    userId: reviewPendingUser.id,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    usedAt: null,
  });
  const reviewPending = await fetch(`${baseUrl}/api/platform/set-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: reviewPendingToken, password: 'ReviewPending123!' }),
  });
  assert.equal(reviewPending.status, 400);
  assert.equal(reviewPendingUser.status, 'pending');
  assert.equal(reviewPendingUser.email_verified, false);
  assert.equal(reviewPendingUser.password_hash, null);
  assert.equal(database.passwordTokens.get(hashToken(reviewPendingToken)).usedAt, null);
});

test('PostgreSQL platform maintenance blocks auth operations but keeps availability and logout reachable', async () => {
  database.setPlatformMaintenance(true);
  try {
    invalidateMaintenanceCache(app);
    const registration = await fetch(`${baseUrl}/api/platform/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Maintenance Test',
        email: `maintenance-${Date.now()}@example.test`,
        phone: '0986481826',
        password: 'StrongPass123!',
        accountType: 'Customer',
        acceptedTerms: true,
      }),
    });
    assert.equal(registration.status, 503);
    assert.equal((await registration.json()).message, 'Back shortly.');

    const availability = await fetch(`${baseUrl}/api/platform/availability`);
    assert.equal(availability.status, 200);
    assert.equal((await availability.json()).data.maintenanceMode, true);

    const logout = await fetch(`${baseUrl}/api/platform/logout`, { method: 'POST' });
    assert.equal(logout.status, 204);
  } finally {
    database.setPlatformMaintenance(false);
  }
});

test('Admin-assigned credentials do not open a protected session before email verification', async () => {
  const isolatedDatabase = createDatabase();
  const email = 'admin-created-unverified@example.test';
  const username = 'admin_created_user';
  const password = 'AssignedPass123!';
  const userId = 9200;
  isolatedDatabase.users.set(email, {
    id: userId,
    full_name: 'Admin Created Customer',
    email,
    username,
    password_hash: await bcrypt.hash(password, 4),
    status: 'pending',
    email_verified: false,
    registration_review_status: null,
  });
  isolatedDatabase.roleAssignments.push({ userId, roleId: 2 });
  const isolatedApp = createApp({
    database: isolatedDatabase,
    databaseDialect: 'postgres',
  });
  isolatedApp.set('trust proxy', 1);

  await withTemporaryAuthServer(isolatedApp, async (isolatedBaseUrl) => {
    const login = await fetch(`${isolatedBaseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.250' },
      body: JSON.stringify({ email: username, password }),
    });
    assert.equal(login.status, 403);
    assert.equal((await login.json()).code, 'EMAIL_VERIFICATION_REQUIRED');
    assert.equal(isolatedDatabase.sessions.size, 0);

    const token = 'unverified-admin-created-session';
    isolatedDatabase.sessions.set(hashToken(token), {
      userId,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const protectedSession = await fetch(`${isolatedBaseUrl}/api/platform/me`, {
      headers: { Cookie: `platform_session=${token}` },
    });
    assert.equal(protectedSession.status, 401);
    isolatedDatabase.sessions.delete(hashToken(token));
  });
});

test('provider sessions expose navigation permissions without critical grants', async () => {
  const isolatedDatabase = createDatabase();
  const password = 'StrongPass123!';
  const email = 'provider-permissions@example.test';
  const provider = {
    id: 42,
    full_name: 'Provider Permissions',
    email,
    phone: '0986481999',
    password_hash: await bcrypt.hash(password, 4),
    digital_id: null,
    fid_number: null,
    preferred_language: 'en',
    status: 'active',
    email_verified: true,
  };
  isolatedDatabase.users.set(email, provider);
  isolatedDatabase.roleAssignments.push({ userId: provider.id, roleId: 3 });
  const sessionToken = 'provider-navigation-session';
  isolatedDatabase.sessions.set(hashToken(sessionToken), {
    userId: provider.id,
    expiresAt: new Date(Date.now() + 60_000),
  });
  const isolatedApp = createApp({
    database: isolatedDatabase,
    databaseDialect: 'postgres',
  });

  await withTemporaryAuthServer(isolatedApp, async (baseUrl) => {
    const login = await fetch(`${baseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.240' },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(login.status, 200);
    assert.deepEqual((await login.json()).user.permissions, [
      'dashboard.view', 'events.view_own', 'services.view', 'posts.manage_own',
    ]);

    const me = await fetch(`${baseUrl}/api/platform/me`, {
      headers: { Cookie: `platform_session=${sessionToken}` },
    });
    assert.equal(me.status, 200);
    const user = (await me.json()).data.user;
    assert.equal(user.role, 'provider');
    assert.deepEqual(user.permissions, [
      'dashboard.view', 'events.view_own', 'services.view', 'posts.manage_own',
    ]);
  });
});
