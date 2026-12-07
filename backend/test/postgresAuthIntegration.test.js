import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import bcrypt from 'bcryptjs';
import { createApp } from '../src/app.js';
import { hashToken } from '../src/lib/security.js';
import { loadNeonTestEnvironment } from '../src/lib/neonTestEnvironment.js';
import { createPostgresDatabase } from '../src/postgresDb.js';
import { createAdminPermissionFixture } from './adminPermissionFixture.js';

const integrationEnabled = process.env.RUN_NEON_INTEGRATION === 'true';
const password = 'NeonAuthPass123!';

function createServer(database, options = {}) {
  const server = createApp({ database, databaseDialect: 'postgres', ...options }).listen(0, '127.0.0.1');
  return {
    server,
    async start() {
      await once(server, 'listening');
      return `http://127.0.0.1:${server.address().port}`;
    },
    async close() {
      if (!server.listening) return;
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
    },
  };
}

function cookiePair(response, name) {
  const cookie = response.headers.get('set-cookie');
  assert.ok(cookie?.startsWith(`${name}=`));
  return cookie.split(';', 1)[0];
}

function ethiopianPhone(phoneSuffix, discriminator) {
  return `+2519${phoneSuffix.slice(0, 7)}${discriminator}`;
}

async function verifyEmailWithIntegrationSender(baseUrl, email, deliveredVerificationCodes) {
  const resend = await fetch(`${baseUrl}/api/platform/account/verification/resend`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  assert.equal(resend.status, 202);
  const code = deliveredVerificationCodes.get(email);
  assert.match(code, /^\d{6}$/);
  const verification = await fetch(`${baseUrl}/api/platform/account/verification/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, code }),
  });
  assert.equal(verification.status, 200);
  return verification;
}

async function waitForRegistrationNotification(database, userId, adminId) {
  let result;
  const deadline = Date.now() + 60_000;
  do {
    result = await database.runtimeAdapter.query(
      `SELECT n.id, COUNT(h.id)::integer AS history_count
       FROM notifications n LEFT JOIN notification_history h ON h.notification_id = n.id
       WHERE n.idempotency_key = $1 AND n.user_id = $2
       GROUP BY n.id`,
      [`user-registration:${userId}:${adminId}`, adminId],
    );
    if (result.rowCount) return result;
    await new Promise((resolve) => setTimeout(resolve, 25));
  } while (Date.now() < deadline);
  return result;
}

test('Neon PostgreSQL authentication registration, sessions, vendor login, and rollback', {
  skip: integrationEnabled ? false : 'Set RUN_NEON_INTEGRATION=true to use backend/.env.neon-test.',
}, async () => {
  const environment = await loadNeonTestEnvironment();
  const database = createPostgresDatabase(environment);
  const testRunId = randomUUID();
  const suffix = testRunId;
  const shortSuffix = suffix.replace(/-/g, '').slice(0, 12);
  const phoneSuffix = suffix.replace(/\D/g, '').padEnd(10, '0').slice(0, 10);
  const customerEmail = `pg-auth-${suffix}@example.invalid`;
  const rollbackEmail = `pg-auth-rollback-${suffix}@example.invalid`;
  const vendorEmail = `pg-auth-vendor-${suffix}@example.invalid`;
  const providerSignupEmail = `pg-auth-provider-signup-${suffix}@example.invalid`;
  const providerApprovalEmail = `pg-auth-provider-approval-${suffix}@example.invalid`;
  const rollbackReviewEmail = `pg-auth-review-rollback-${suffix}@example.invalid`;
  const vendorSignupEmail = `pg-auth-vendor-signup-${suffix}@example.invalid`;
  const invalidRoleEmail = `pg-auth-invalid-${suffix}@example.invalid`;
  const adminEmail = `pg-auth-admin-${suffix}@example.invalid`;
  const adminToken = randomBytes(32).toString('hex');
  const deliveredVerificationCodes = new Map();
  const fixtureEmails = [
    customerEmail, rollbackEmail, vendorEmail, providerSignupEmail, providerApprovalEmail,
    rollbackReviewEmail, vendorSignupEmail, invalidRoleEmail, adminEmail,
  ];
  const servers = [];
  let adminRoleId;
  const verificationOptions = {
    accountVerificationEmailConfiguration: {
      host: 'smtp.example.test',
      port: 587,
      secure: false,
      user: 'integration-test-user',
      password: 'integration-test-password',
      from: 'EventHub <no-reply@example.test>',
    },
    accountVerificationEmailSender: async ({ email, otp }) => {
      deliveredVerificationCodes.set(email, otp);
    },
    verificationOtpGenerator: () => '123456',
    verificationOtpHmacSecret: 'isolated-neon-auth-integration-secret',
    verificationOtpExpiryMinutes: '10',
  };
  let injectedRoleLinkErrorCode;

  async function assertTestDatabaseIdentity() {
    if (process.env.RUN_NEON_INTEGRATION !== 'true') {
      throw new Error('Neon test cleanup requires RUN_NEON_INTEGRATION=true.');
    }
    const identity = await database.verifyRuntimeConnection();
    assert.match(identity.server_version, /^PostgreSQL 18\b/);
    assert.equal(identity.database_name, 'eventhub');
  }

  async function createPendingProviderFixture(email, fullName, phone) {
    const providerRole = await database.runtimeAdapter.query(
      `SELECT id FROM roles
       WHERE LOWER(name) = 'provider' AND is_active = TRUE AND is_admin = FALSE
       LIMIT 1`,
    );
    assert.equal(providerRole.rowCount, 1);
    const inserted = await database.runtimeAdapter.query(
      `INSERT INTO users
         (full_name, email, phone, password_hash, status, email_verified,
          registration_review_status, preferred_language, terms_accepted_at)
       VALUES ($1, $2, $3, $4, 'pending', FALSE, 'pending', 'en', CURRENT_TIMESTAMP)
       RETURNING id`,
      [fullName, email, phone, await bcrypt.hash(password, 12)],
    );
    await database.runtimeAdapter.query(
      'INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)',
      [inserted.rows[0].id, providerRole.rows[0].id],
    );
    return inserted.rows[0].id;
  }

  async function cleanupFixtures() {
    await assertTestDatabaseIdentity();
    await database.runtimeAdapter.inTransaction(async (tx) => {
      const users = await tx.query(
        'SELECT id FROM users WHERE email = ANY($1::varchar[])',
        [fixtureEmails],
      );
      const currentRunUserIds = users.rows.map((row) => row.id);
      if (!currentRunUserIds.length) {
        if (adminRoleId) await tx.query('DELETE FROM roles WHERE id = $1', [adminRoleId]);
        return;
      }

      const notificationPatterns = currentRunUserIds.map((id) => `user-registration:${id}:%`);
      const notificationRows = notificationPatterns.length
        ? await tx.query(
          'SELECT id FROM notifications WHERE idempotency_key LIKE ANY($1::varchar[])',
          [notificationPatterns],
        )
        : { rows: [] };
      const notificationIds = notificationRows.rows.map((row) => row.id);
      if (notificationIds.length) {
        await tx.query(
          'DELETE FROM notification_history WHERE notification_id = ANY($1::bigint[])',
          [notificationIds],
        );
        await tx.query('DELETE FROM notifications WHERE id = ANY($1::bigint[])', [notificationIds]);
      }

      // Test-only cleanup follows the isolated database identity check above.
      await tx.query('ALTER TABLE public.audit_logs DISABLE TRIGGER audit_logs_reject_delete');
      await tx.query(
        'DELETE FROM audit_logs WHERE actor_id = ANY($1::bigint[])',
        [currentRunUserIds],
      );
      await tx.query('ALTER TABLE public.audit_logs ENABLE TRIGGER audit_logs_reject_delete');
      await tx.query('DELETE FROM vendor_profiles WHERE user_id = ANY($1::bigint[])', [currentRunUserIds]);
      await tx.query('DELETE FROM users WHERE id = ANY($1::bigint[])', [currentRunUserIds]);
      if (adminRoleId) await tx.query('DELETE FROM roles WHERE id = $1', [adminRoleId]);
    });
  }

  try {
    await assertTestDatabaseIdentity();
    const preexistingFixtures = await database.runtimeAdapter.query(
      'SELECT email FROM users WHERE email = ANY($1::varchar[])',
      [fixtureEmails],
    );
    assert.equal(
      preexistingFixtures.rowCount,
      0,
      `Refusing to reuse existing authentication fixtures for test run ${testRunId}.`,
    );

    const roles = await database.runtimeAdapter.query(
      `SELECT LOWER(name) AS name, id FROM roles
       WHERE is_active = TRUE AND LOWER(name) IN ('customer', 'provider')
         AND is_admin = FALSE`,
    );
    const roleIds = new Map(roles.rows.map((row) => [row.name, row.id]));
    assert.ok(roleIds.has('customer'));
    assert.ok(roleIds.has('provider'));
    adminRoleId = await createAdminPermissionFixture(database.runtimeAdapter, {
      name: `pg-auth-admin-role-${suffix}`,
      description: 'Temporary authenticated administrator integration role',
    });

    const adminPasswordHash = await bcrypt.hash(password, 4);
    const admin = await database.runtimeAdapter.query(
      `INSERT INTO users (full_name, email, password_hash, status, email_verified)
       VALUES ($1, $2, $3, 'active', TRUE) RETURNING id`,
      ['Neon Registration Notification Admin', adminEmail, adminPasswordHash],
    );
    await database.runtimeAdapter.query(
      'INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)',
      [admin.rows[0].id, adminRoleId],
    );

    const vendor = await database.runtimeAdapter.query(
      `INSERT INTO users (full_name, email, password_hash, status, email_verified)
       VALUES ($1, $2, $3, 'active', TRUE) RETURNING id`,
      ['Neon Vendor Auth Fixture', vendorEmail, 'integration-only-not-a-login-hash'],
    );
    await database.runtimeAdapter.query(
      'INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)',
      [vendor.rows[0].id, roleIds.get('provider')],
    );
    await database.runtimeAdapter.query(
      `INSERT INTO vendor_profiles (user_id, business_name, verification_status)
       VALUES ($1, 'Neon Vendor Auth Fixture', 'pending')`,
      [vendor.rows[0].id],
    );

    const databaseAdapter = database.runtimeAdapter;
    const rollbackAdapter = {
      dialect: 'postgres',
      query: (...args) => databaseAdapter.query(...args),
      inTransaction(work) {
        return databaseAdapter.inTransaction((tx) => work({
          async query(sql, values) {
            if (sql.startsWith('INSERT INTO user_roles')) {
              try {
                return await tx.query(sql, [values?.[0], '9223372036854775807']);
              } catch (error) {
                injectedRoleLinkErrorCode = error.code;
                throw error;
              }
            }
            if (sql.startsWith('INSERT INTO audit_logs')
              && values?.[1] === 'user.registration_reviewed') {
              throw Object.assign(new Error('Injected registration-review audit failure.'), {
                code: 'INTEGRATION_TEST_AUDIT_FAILURE',
              });
            }
            return tx.query(sql, values);
          },
        }));
      },
    };
    const rollbackApp = createServer(rollbackAdapter, verificationOptions);
    const rollbackBaseUrl = await rollbackApp.start();
    servers.push(rollbackApp);
    const rollbackResponse = await fetch(`${rollbackBaseUrl}/api/platform/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Rollback Fixture',
        email: rollbackEmail,
        phone: ethiopianPhone(phoneSuffix, '0'),
        password,
        confirmPassword: password,
        accountType: 'Customer',
        acceptedTerms: true,
      }),
    });
    assert.equal(rollbackResponse.status, 500);
    assert.equal(injectedRoleLinkErrorCode, '23503');
    const rolledBackUser = await database.runtimeAdapter.query(
      'SELECT id FROM users WHERE email = $1',
      [rollbackEmail],
    );
    assert.equal(rolledBackUser.rowCount, 0);

    const application = createServer(database.runtimeAdapter, verificationOptions);
    const baseUrl = await application.start();
    servers.push(application);

    const availability = await fetch(`${baseUrl}/api/platform/availability`);
    assert.equal(availability.status, 200);
    assert.equal(typeof (await availability.json()).data.maintenanceMode, 'boolean');

    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: adminEmail, password }),
    });
    assert.equal(adminLogin.status, 200);
    const adminCookie = cookiePair(adminLogin, 'admin_session');
    const adminSessionResponse = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: adminCookie },
    });
    const adminSession = (await adminSessionResponse.json()).user;
    assert.equal(adminSessionResponse.status, 200);
    assert.equal(String(adminSession.id), String(admin.rows[0].id));
    assert.equal(adminSession.role, 'admin');
    assert.equal(adminSession.status, 'active');
    assert.ok(adminSession.roles.some((role) => role.toLowerCase() === 'admin'));

    const platformAdminLogin = await fetch(`${baseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: adminEmail, password }),
    });
    assert.equal(platformAdminLogin.status, 200);
    const platformAdminCookie = cookiePair(platformAdminLogin, 'platform_session');
    const platformAdminLoginUser = (await platformAdminLogin.json()).user;
    assert.equal(String(platformAdminLoginUser.id), String(admin.rows[0].id));
    assert.equal(platformAdminLoginUser.role, 'admin');
    const platformAdminSessionResponse = await fetch(`${baseUrl}/api/platform/me`, {
      headers: { Cookie: platformAdminCookie },
    });
    assert.equal(platformAdminSessionResponse.status, 200);
    const platformAdminSession = (await platformAdminSessionResponse.json()).data.user;
    assert.equal(String(platformAdminSession.id), String(admin.rows[0].id));
    assert.equal(platformAdminSession.role, 'admin');
    const platformAdminLogout = await fetch(`${baseUrl}/api/platform/logout`, {
      method: 'POST',
      headers: { Cookie: platformAdminCookie },
    });
    assert.equal(platformAdminLogout.status, 204);
    const revokedPlatformAdminSession = await fetch(`${baseUrl}/api/platform/me`, {
      headers: { Cookie: platformAdminCookie },
    });
    assert.equal(revokedPlatformAdminSession.status, 401);

    const endDate = new Date().toISOString().slice(0, 10);
    const startDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const dashboardQuery = new URLSearchParams({ range: 'custom', from: startDate, to: endDate });
    const adminDashboard = await fetch(`${baseUrl}/api/admin/dashboard/overview?${dashboardQuery}`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(adminDashboard.status, 200);
    const dashboardBody = (await adminDashboard.json()).data;
    assert.deepEqual(dashboardBody.period, { from: startDate, to: endDate });
    assert.ok(Array.isArray(dashboardBody.recentActivity));

    const adminLoginLogout = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
    });
    assert.equal(adminLoginLogout.status, 204);
    const revokedAdminSession = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(revokedAdminSession.status, 401);

    const invalidRole = await fetch(`${baseUrl}/api/platform/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.21' },
      body: JSON.stringify({
        fullName: 'Invalid Role Fixture',
        email: invalidRoleEmail,
        phone: ethiopianPhone(phoneSuffix, '1'),
        password,
        confirmPassword: password,
        accountType: 'Admin',
        acceptedTerms: true,
      }),
    });
    assert.equal(invalidRole.status, 400);

    const registration = await fetch(`${baseUrl}/api/platform/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept-Language': 'am',
        'X-Forwarded-For': '198.51.100.22',
      },
      body: JSON.stringify({
        fullName: 'Neon Customer Fixture',
        email: customerEmail.toUpperCase(),
        phone: ethiopianPhone(phoneSuffix, '2'),
        password,
        accountType: 'Customer',
        acceptedTerms: true,
      }),
    });
    assert.equal(registration.status, 202);
    const registered = await registration.json();
    assert.deepEqual(registered.data, {
      registrationPending: true,
      status: 'pending',
      registrationReviewStatus: 'pending',
      role: 'customer',
    });
    const pendingUser = await database.runtimeAdapter.query(
      'SELECT id, status, email_verified, registration_review_status FROM users WHERE email = $1',
      [customerEmail],
    );
    assert.equal(pendingUser.rowCount, 1);
    assert.equal(pendingUser.rows[0].status, 'pending');
    assert.equal(pendingUser.rows[0].email_verified, false);
    assert.equal(pendingUser.rows[0].registration_review_status, 'pending');
    const pendingSessionToken = randomBytes(32).toString('hex');
    await database.runtimeAdapter.query(
      'INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL \'1 hour\')',
      [hashToken(pendingSessionToken), pendingUser.rows[0].id],
    );
    const pendingDashboard = await fetch(`${baseUrl}/api/customer/overview`, {
      headers: { Cookie: `platform_session=${pendingSessionToken}` },
    });
    assert.equal(pendingDashboard.status, 401);
    const pendingLogin = await fetch(`${baseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: customerEmail, password }),
    });
    assert.equal(pendingLogin.status, 403);
    const pendingLoginBody = await pendingLogin.json();
    assert.equal(pendingLoginBody.code, 'REGISTRATION_PENDING_APPROVAL');
    assert.match(pendingLoginBody.message, /pending administrator approval/i);
    const userId = pendingUser.rows[0].id;

    const reviewAdminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: adminEmail, password }),
    });
    assert.equal(reviewAdminLogin.status, 200);
    const reviewAdminCookie = cookiePair(reviewAdminLogin, 'admin_session');
    const approval = await fetch(`${baseUrl}/api/admin/users/${userId}/registration-review`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: reviewAdminCookie },
      body: JSON.stringify({ decision: 'approved' }),
    });
    assert.equal(approval.status, 200);
    const approved = (await approval.json()).data;
    assert.equal(approved.status, 'active');
    assert.equal(approved.registrationReviewStatus, 'approved');
    assert.equal(String(approved.registrationReviewedBy), String(admin.rows[0].id));
    assert.ok(approved.registrationReviewedAt);
    assert.equal(approved.emailVerified, false);
    const approvedRecord = await database.runtimeAdapter.query(
      `SELECT registration_reviewed_by, registration_reviewed_at, email_verified
       FROM users WHERE id = $1`,
      [userId],
    );
    assert.equal(String(approvedRecord.rows[0].registration_reviewed_by), String(admin.rows[0].id));
    assert.ok(approvedRecord.rows[0].registration_reviewed_at instanceof Date);
    assert.equal(approvedRecord.rows[0].email_verified, false);
    const approvalAudit = await database.runtimeAdapter.query(
      `SELECT action, details FROM audit_logs
       WHERE entity_type = 'user' AND entity_id = $1 AND actor_id = $2
         AND action = 'user.registration_reviewed'`,
      [String(userId), admin.rows[0].id],
    );
    assert.equal(approvalAudit.rowCount, 1);
    assert.deepEqual(approvalAudit.rows[0].details, {
      decision: 'approved',
      from: 'pending',
      to: 'active',
    });
    const adminSearchUsername = `pgauth${shortSuffix}`;
    await database.runtimeAdapter.query(
      'UPDATE users SET username = $1 WHERE id = $2',
      [adminSearchUsername, userId],
    );
    const listedUsersResponse = await fetch(
      `${baseUrl}/api/admin/users?q=${encodeURIComponent(adminSearchUsername)}&role=customer&status=active&registrationReviewStatus=approved`,
      { headers: { Cookie: reviewAdminCookie } },
    );
    assert.equal(listedUsersResponse.status, 200);
    const listedUsers = (await listedUsersResponse.json()).data;
    assert.ok(listedUsers.some((listedUser) => String(listedUser.id) === String(userId)));
    const userDetailsResponse = await fetch(`${baseUrl}/api/admin/users/${userId}`, {
      headers: { Cookie: reviewAdminCookie },
    });
    assert.equal(userDetailsResponse.status, 200);
    const userDetails = (await userDetailsResponse.json()).data;
    assert.equal(userDetails.registration_review_status, 'approved');
    assert.equal(String(userDetails.registration_reviewed_by), String(admin.rows[0].id));
    const approvedUnverifiedLogin = await fetch(`${baseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: customerEmail, password }),
    });
    assert.equal(approvedUnverifiedLogin.status, 403);
    assert.equal((await approvedUnverifiedLogin.json()).code, 'EMAIL_VERIFICATION_REQUIRED');
    const approvedUnverifiedToken = randomBytes(32).toString('hex');
    await database.runtimeAdapter.query(
      'INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL \'1 hour\')',
      [hashToken(approvedUnverifiedToken), userId],
    );
    const approvedUnverifiedDashboard = await fetch(`${baseUrl}/api/customer/overview`, {
      headers: { Cookie: `platform_session=${approvedUnverifiedToken}` },
    });
    assert.equal(approvedUnverifiedDashboard.status, 401);

    const initialVerificationResend = await fetch(`${baseUrl}/api/platform/account/verification/resend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: customerEmail }),
    });
    assert.equal(initialVerificationResend.status, 202);
    const expiredChallengeCode = deliveredVerificationCodes.get(customerEmail);
    assert.match(expiredChallengeCode, /^\d{6}$/);
    const initialChallenge = await database.runtimeAdapter.query(
      `SELECT id FROM account_verification_otps
       WHERE user_id = $1 AND used_at IS NULL ORDER BY created_at DESC LIMIT 1`,
      [userId],
    );
    assert.equal(initialChallenge.rowCount, 1);
    const incorrectVerification = await fetch(`${baseUrl}/api/platform/account/verification/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: customerEmail, code: '000000' }),
    });
    assert.equal(incorrectVerification.status, 400);
    await database.runtimeAdapter.query(
      'UPDATE account_verification_otps SET expires_at = NOW() - INTERVAL \'1 second\' WHERE id = $1',
      [initialChallenge.rows[0].id],
    );
    const expiredVerification = await fetch(`${baseUrl}/api/platform/account/verification/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: customerEmail, code: expiredChallengeCode }),
    });
    assert.equal(expiredVerification.status, 400);
    const stillUnverified = await database.runtimeAdapter.query(
      'SELECT email_verified FROM users WHERE id = $1',
      [userId],
    );
    assert.equal(stillUnverified.rows[0].email_verified, false);
    await database.runtimeAdapter.query(
      "UPDATE account_verification_otps SET created_at = NOW() - INTERVAL '2 minutes' WHERE id = $1",
      [initialChallenge.rows[0].id],
    );
    const validVerification = await verifyEmailWithIntegrationSender(
      baseUrl,
      customerEmail,
      deliveredVerificationCodes,
    );
    const verifiedEmail = await database.runtimeAdapter.query(
      'SELECT email_verified FROM users WHERE id = $1',
      [userId],
    );
    assert.equal(verifiedEmail.rows[0].email_verified, true);
    const verificationReplay = await fetch(`${baseUrl}/api/platform/account/verification/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: customerEmail, code: deliveredVerificationCodes.get(customerEmail) }),
    });
    assert.equal(verificationReplay.status, 400);
    assert.equal(validVerification.headers.get('set-cookie'), null);
    const duplicateApproval = await fetch(`${baseUrl}/api/admin/users/${userId}/registration-review`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: reviewAdminCookie },
      body: JSON.stringify({ decision: 'approved' }),
    });
    assert.equal(duplicateApproval.status, 409);
    const duplicateApprovalAudit = await database.runtimeAdapter.query(
      `SELECT COUNT(*)::integer AS count FROM audit_logs
       WHERE entity_type = 'user' AND entity_id = $1
         AND action = 'user.registration_reviewed'`,
      [String(userId)],
    );
    assert.equal(duplicateApprovalAudit.rows[0].count, 1);

    const registrationNotification = await waitForRegistrationNotification(
      database,
      userId,
      admin.rows[0].id,
    );
    assert.equal(registrationNotification.rowCount, 1);
    assert.equal(registrationNotification.rows[0].history_count, 1);

    const duplicate = await fetch(`${baseUrl}/api/platform/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.23' },
      body: JSON.stringify({
        fullName: 'Duplicate Fixture',
        email: customerEmail,
        phone: ethiopianPhone(phoneSuffix, '3'),
        password,
        confirmPassword: password,
        accountType: 'Customer',
        acceptedTerms: true,
      }),
    });
    assert.equal(duplicate.status, 409);

    const rollbackReviewRegistration = await fetch(`${baseUrl}/api/platform/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.27' },
      body: JSON.stringify({
        fullName: 'Registration Review Rollback Fixture',
        email: rollbackReviewEmail,
        phone: ethiopianPhone(phoneSuffix, '7'),
        password,
        confirmPassword: password,
        accountType: 'Customer',
        acceptedTerms: true,
      }),
    });
    assert.equal(rollbackReviewRegistration.status, 202);
    const rollbackReviewUser = await database.runtimeAdapter.query(
      'SELECT id FROM users WHERE email = $1 AND status = $2 AND registration_review_status = $3',
      [rollbackReviewEmail, 'pending', 'pending'],
    );
    assert.equal(rollbackReviewUser.rowCount, 1);
    const rollbackReviewDecision = await fetch(
      `${rollbackBaseUrl}/api/admin/users/${rollbackReviewUser.rows[0].id}/registration-review`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: reviewAdminCookie },
        body: JSON.stringify({ decision: 'approved' }),
      },
    );
    assert.equal(rollbackReviewDecision.status, 500);
    const rollbackReviewState = await database.runtimeAdapter.query(
      `SELECT status, registration_review_status, registration_reviewed_by,
              registration_reviewed_at, email_verified
       FROM users WHERE id = $1`,
      [rollbackReviewUser.rows[0].id],
    );
    assert.deepEqual(rollbackReviewState.rows[0], {
      status: 'pending',
      registration_review_status: 'pending',
      registration_reviewed_by: null,
      registration_reviewed_at: null,
      email_verified: false,
    });
    const rollbackReviewAudit = await database.runtimeAdapter.query(
      `SELECT id FROM audit_logs
       WHERE entity_type = 'user' AND entity_id = $1
         AND action = 'user.registration_reviewed'`,
      [String(rollbackReviewUser.rows[0].id)],
    );
    assert.equal(rollbackReviewAudit.rowCount, 0);

    const providerRegistration = await fetch(`${baseUrl}/api/platform/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.24' },
      body: JSON.stringify({
        fullName: 'Neon Provider Signup',
        email: providerSignupEmail,
        phone: ethiopianPhone(phoneSuffix, '4'),
        password,
        confirmPassword: password,
        accountType: 'Provider',
        acceptedTerms: true,
      }),
    });
    assert.equal(providerRegistration.status, 400);
    const publicProvider = await database.runtimeAdapter.query(
      'SELECT id FROM users WHERE email = $1',
      [providerSignupEmail],
    );
    assert.equal(publicProvider.rowCount, 0);
    await createPendingProviderFixture(
      providerSignupEmail,
      'Neon Provider Review Fixture',
      ethiopianPhone(phoneSuffix, '4'),
    );
    const providerPending = await database.runtimeAdapter.query(
      'SELECT id FROM users WHERE email = $1 AND status = $2 AND registration_review_status = $3',
      [providerSignupEmail, 'pending', 'pending'],
    );
    assert.equal(providerPending.rowCount, 1);
    const rejection = await fetch(`${baseUrl}/api/admin/users/${providerPending.rows[0].id}/registration-review`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: reviewAdminCookie },
      body: JSON.stringify({ decision: 'rejected' }),
    });
    assert.equal(rejection.status, 200);
    const rejected = (await rejection.json()).data;
    assert.equal(rejected.status, 'suspended');
    assert.equal(rejected.registrationReviewStatus, 'rejected');
    assert.equal(rejected.emailVerified, false);
    const rejectedRecord = await database.runtimeAdapter.query(
      `SELECT registration_reviewed_by, registration_reviewed_at, email_verified
       FROM users WHERE id = $1`,
      [providerPending.rows[0].id],
    );
    assert.equal(String(rejectedRecord.rows[0].registration_reviewed_by), String(admin.rows[0].id));
    assert.ok(rejectedRecord.rows[0].registration_reviewed_at instanceof Date);
    assert.equal(rejectedRecord.rows[0].email_verified, false);
    const rejectionAudit = await database.runtimeAdapter.query(
      `SELECT action, details FROM audit_logs
       WHERE entity_type = 'user' AND entity_id = $1 AND actor_id = $2
         AND action = 'user.registration_reviewed'`,
      [String(providerPending.rows[0].id), admin.rows[0].id],
    );
    assert.equal(rejectionAudit.rowCount, 1);
    assert.deepEqual(rejectionAudit.rows[0].details, {
      decision: 'rejected',
      from: 'pending',
      to: 'suspended',
    });
    const rejectedSessionToken = randomBytes(32).toString('hex');
    await database.runtimeAdapter.query(
      'INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL \'1 hour\')',
      [hashToken(rejectedSessionToken), providerPending.rows[0].id],
    );
    const rejectedDashboard = await fetch(`${baseUrl}/api/customer/overview`, {
      headers: { Cookie: `platform_session=${rejectedSessionToken}` },
    });
    assert.equal(rejectedDashboard.status, 401);
    const duplicateRejection = await fetch(
      `${baseUrl}/api/admin/users/${providerPending.rows[0].id}/registration-review`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: reviewAdminCookie },
        body: JSON.stringify({ decision: 'rejected' }),
      },
    );
    assert.equal(duplicateRejection.status, 409);
    const reactivateRejected = await fetch(`${baseUrl}/api/admin/users/${providerPending.rows[0].id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: reviewAdminCookie },
      body: JSON.stringify({ status: 'active', reason: 'Rejected registrations stay inactive.' }),
    });
    assert.equal(reactivateRejected.status, 409);
    const rejectedLogin = await fetch(`${baseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: providerSignupEmail, password }),
    });
    assert.equal(rejectedLogin.status, 403);

    const providerApprovalRegistration = await fetch(`${baseUrl}/api/platform/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.28' },
      body: JSON.stringify({
        fullName: 'Neon Provider Approval Fixture',
        email: providerApprovalEmail,
        phone: ethiopianPhone(phoneSuffix, '8'),
        password,
        confirmPassword: password,
        accountType: 'Provider',
        acceptedTerms: true,
      }),
    });
    assert.equal(providerApprovalRegistration.status, 400);
    const publicProviderApproval = await database.runtimeAdapter.query(
      'SELECT id FROM users WHERE email = $1',
      [providerApprovalEmail],
    );
    assert.equal(publicProviderApproval.rowCount, 0);
    await createPendingProviderFixture(
      providerApprovalEmail,
      'Neon Provider Approval Fixture',
      ethiopianPhone(phoneSuffix, '8'),
    );
    const providerAwaitingApproval = await database.runtimeAdapter.query(
      'SELECT id, email_verified FROM users WHERE email = $1 AND status = $2 AND registration_review_status = $3',
      [providerApprovalEmail, 'pending', 'pending'],
    );
    assert.equal(providerAwaitingApproval.rowCount, 1);
    assert.equal(providerAwaitingApproval.rows[0].email_verified, false);
    const providerApproval = await fetch(
      `${baseUrl}/api/admin/users/${providerAwaitingApproval.rows[0].id}/registration-review`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: reviewAdminCookie },
        body: JSON.stringify({ decision: 'approved' }),
      },
    );
    assert.equal(providerApproval.status, 200);
    const approvedProvider = (await providerApproval.json()).data;
    assert.equal(String(approvedProvider.id), String(providerAwaitingApproval.rows[0].id));
    assert.equal(approvedProvider.status, 'active');
    assert.equal(approvedProvider.registrationReviewStatus, 'approved');
    assert.equal(String(approvedProvider.registrationReviewedBy), String(admin.rows[0].id));
    assert.ok(approvedProvider.registrationReviewedAt);
    assert.equal(Number.isNaN(Date.parse(approvedProvider.registrationReviewedAt)), false);
    assert.equal(approvedProvider.emailVerified, false);
    const approvedProviderAudit = await database.runtimeAdapter.query(
      `SELECT action, details FROM audit_logs
       WHERE entity_type = 'user' AND entity_id = $1 AND actor_id = $2
         AND action = 'user.registration_reviewed'`,
      [String(providerAwaitingApproval.rows[0].id), admin.rows[0].id],
    );
    assert.equal(approvedProviderAudit.rowCount, 1);
    const providerVerification = await verifyEmailWithIntegrationSender(
      baseUrl,
      providerApprovalEmail,
      deliveredVerificationCodes,
    );
    const providerEmailState = await database.runtimeAdapter.query(
      'SELECT email_verified FROM users WHERE id = $1',
      [providerAwaitingApproval.rows[0].id],
    );
    assert.equal(providerEmailState.rows[0].email_verified, true);
    assert.equal(providerVerification.headers.get('set-cookie'), null);
    assert.deepEqual(approvedProviderAudit.rows[0].details, {
      decision: 'approved',
      from: 'pending',
      to: 'active',
    });
    const providerLogin = await fetch(`${baseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: providerApprovalEmail, password }),
    });
    assert.equal(providerLogin.status, 200);
    const providerCookie = cookiePair(providerLogin, 'platform_session');
    const providerSelfApproval = await fetch(
      `${baseUrl}/api/admin/users/${providerAwaitingApproval.rows[0].id}/registration-review`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: providerCookie },
        body: JSON.stringify({ decision: 'approved' }),
      },
    );
    assert.equal(providerSelfApproval.status, 403);
    const providerSession = await fetch(`${baseUrl}/api/platform/me`, {
      headers: { Cookie: providerCookie },
    });
    assert.equal(providerSession.status, 200);
    assert.equal((await providerSession.json()).data.user.role, 'provider');
    const providerRedirect = await fetch(`${baseUrl}/api/platform/redirect`, {
      headers: { Cookie: providerCookie },
    });
    assert.deepEqual(await providerRedirect.json(), { redirect: '/provider/dashboard' });
    const providerDashboard = await fetch(`${baseUrl}/api/platform/organizer/overview`, {
      headers: { Cookie: providerCookie },
    });
    assert.equal(providerDashboard.status, 200);
    assert.equal(typeof (await providerDashboard.json()).data.totalEvents, 'number');

    const vendorRegistration = await fetch(`${baseUrl}/api/platform/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.25' },
      body: JSON.stringify({
        fullName: 'Neon vendor signup',
        email: vendorSignupEmail,
        phone: ethiopianPhone(phoneSuffix, '5'),
        password,
        accountType: 'Vendor',
        acceptedTerms: true,
      }),
    });
    assert.equal(vendorRegistration.status, 400);

    const invalidLogin = await fetch(`${baseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: customerEmail, password: 'WrongPassword123' }),
    });
    assert.equal(invalidLogin.status, 401);

    const login = await fetch(`${baseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: customerEmail, password }),
    });
    assert.equal(login.status, 200);
    const platformCookie = cookiePair(login, 'platform_session');
    const unauthorizedReview = await fetch(`${baseUrl}/api/admin/users/${providerPending.rows[0].id}/registration-review`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: platformCookie },
      body: JSON.stringify({ decision: 'approved' }),
    });
    assert.ok([401, 403].includes(unauthorizedReview.status));
    const customerSelfApproval = await fetch(`${baseUrl}/api/admin/users/${userId}/registration-review`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: platformCookie },
      body: JSON.stringify({ decision: 'approved' }),
    });
    assert.equal(customerSelfApproval.status, 403);
    const sessionToken = decodeURIComponent(platformCookie.slice('platform_session='.length));
    const session = await database.runtimeAdapter.query(
      'SELECT user_id FROM user_sessions WHERE token_hash = $1',
      [hashToken(sessionToken)],
    );
    assert.equal(String(session.rows[0].user_id), String(userId));

    const currentUser = await fetch(`${baseUrl}/api/platform/me`, {
      headers: { Cookie: platformCookie },
    });
    assert.equal((await currentUser.json()).data.user.id, userId);

    const customerAdminDashboard = await fetch(`${baseUrl}/api/admin/dashboard/overview`, {
      headers: { Cookie: platformCookie },
    });
    assert.equal(customerAdminDashboard.status, 403);
    const customerProviderDashboard = await fetch(`${baseUrl}/api/platform/organizer/overview`, {
      headers: { Cookie: platformCookie },
    });
    assert.equal(customerProviderDashboard.status, 403);

    const redirect = await fetch(`${baseUrl}/api/platform/redirect`, {
      headers: { Cookie: platformCookie },
    });
    assert.deepEqual(await redirect.json(), { redirect: '/customer/dashboard' });

    const customerProfile = await fetch(`${baseUrl}/api/customer/profile`, {
      headers: { Cookie: platformCookie },
    });
    assert.equal((await customerProfile.json()).data.fullName, 'Neon Customer Fixture');
    const updatedPhone = ethiopianPhone(phoneSuffix, '9');
    const profileUpdate = await fetch(`${baseUrl}/api/customer/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: platformCookie },
      body: JSON.stringify({ fullName: 'Neon Customer Updated', phone: updatedPhone }),
    });
    assert.equal(profileUpdate.status, 200);
    const updatedProfile = (await profileUpdate.json()).data;
    assert.equal(updatedProfile.fullName, 'Neon Customer Updated');
    assert.equal(updatedProfile.phone, updatedPhone);
    const invalidPhoneUpdate = await fetch(`${baseUrl}/api/customer/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: platformCookie },
      body: JSON.stringify({ fullName: 'Neon Customer Updated', phone: 'not a phone number' }),
    });
    assert.equal(invalidPhoneUpdate.status, 400);
    const invalidProfileUpdate = await fetch(`${baseUrl}/api/customer/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: platformCookie },
      body: JSON.stringify({ fullName: 'x', unexpected: true }),
    });
    assert.equal(invalidProfileUpdate.status, 400);

    const draftEventResponse = await fetch(`${baseUrl}/api/platform/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: platformCookie },
      body: JSON.stringify({
        title: `Neon deletable event ${shortSuffix}`,
        type: 'Integration test',
        startDate: '2099-01-10T10:00',
      }),
    });
    assert.equal(draftEventResponse.status, 201);
    const draftEvent = (await draftEventResponse.json()).data;
    const updatedEvent = await fetch(`${baseUrl}/api/platform/events/${draftEvent.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: platformCookie },
      body: JSON.stringify({ title: `Updated Neon event ${shortSuffix}` }),
    });
    assert.equal(updatedEvent.status, 200);
    assert.equal((await updatedEvent.json()).data.title, `Updated Neon event ${shortSuffix}`);
    const publishedEvent = await fetch(`${baseUrl}/api/platform/events/${draftEvent.id}/publish`, {
      method: 'PATCH',
      headers: { Cookie: platformCookie },
    });
    assert.equal(publishedEvent.status, 200);
    const activeEventDelete = await fetch(`${baseUrl}/api/platform/events/${draftEvent.id}`, {
      method: 'DELETE',
      headers: { Cookie: platformCookie },
    });
    assert.equal(activeEventDelete.status, 409);
    const cancelledEvent = await fetch(`${baseUrl}/api/platform/events/${draftEvent.id}/cancel`, {
      method: 'PATCH',
      headers: { Cookie: platformCookie },
    });
    assert.equal(cancelledEvent.status, 200);
    await database.runtimeAdapter.query(
      "UPDATE events SET status = 'draft' WHERE id = $1 AND organizer_id = $2",
      [draftEvent.id, userId],
    );
    const deletedDraftEvent = await fetch(`${baseUrl}/api/platform/events/${draftEvent.id}`, {
      method: 'DELETE',
      headers: { Cookie: platformCookie },
    });
    assert.equal(deletedDraftEvent.status, 204);
    const deletedEventRecord = await database.runtimeAdapter.query(
      'SELECT id FROM events WHERE id = $1',
      [draftEvent.id],
    );
    assert.equal(deletedEventRecord.rowCount, 0);

    const secondarySessionToken = randomBytes(32).toString('hex');
    await database.runtimeAdapter.query(
      'INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL \'1 hour\')',
      [hashToken(secondarySessionToken), userId],
    );
    const incorrectCurrentPassword = await fetch(`${baseUrl}/api/customer/profile/password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: platformCookie },
      body: JSON.stringify({ currentPassword: 'WrongCurrentPass123', newPassword: 'WrongPass456A' }),
    });
    assert.equal(incorrectCurrentPassword.status, 400);
    const passwordChange = await fetch(`${baseUrl}/api/customer/profile/password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: platformCookie },
      body: JSON.stringify({ currentPassword: password, newPassword: 'NeonPass456A' }),
    });
    assert.equal(passwordChange.status, 200);
    const survivingSession = await database.runtimeAdapter.query(
      'SELECT id FROM user_sessions WHERE token_hash = $1',
      [hashToken(sessionToken)],
    );
    const invalidatedSession = await database.runtimeAdapter.query(
      'SELECT id FROM user_sessions WHERE token_hash = $1',
      [hashToken(secondarySessionToken)],
    );
    assert.equal(survivingSession.rowCount, 1);
    assert.equal(invalidatedSession.rowCount, 0);

    const logout = await fetch(`${baseUrl}/api/platform/logout`, {
      method: 'POST',
      headers: { Cookie: platformCookie },
    });
    assert.equal(logout.status, 204);
    const deletedSession = await database.runtimeAdapter.query(
      'SELECT id FROM user_sessions WHERE token_hash = $1',
      [hashToken(sessionToken)],
    );
    assert.equal(deletedSession.rowCount, 0);

    const previousPasswordLogin = await fetch(`${baseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: customerEmail, password }),
    });
    assert.equal(previousPasswordLogin.status, 401);
    const changedPasswordLogin = await fetch(`${baseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: customerEmail, password: 'NeonPass456A!' }),
    });
    assert.equal(changedPasswordLogin.status, 200);

    const vendorLogin = await fetch(`${baseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: vendorEmail, password: 'integration-only-not-a-login-hash' }),
    });
    assert.equal(vendorLogin.status, 401);

    const vendorPasswordHash = await (await import('bcryptjs')).default.hash(password, 4);
    await database.runtimeAdapter.query(
      'UPDATE users SET password_hash = $1 WHERE id = $2',
      [vendorPasswordHash, vendor.rows[0].id],
    );
    const validVendorLogin = await fetch(`${baseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: vendorEmail, password }),
    });
    assert.equal(validVendorLogin.status, 200);
    const vendorProfile = await database.runtimeAdapter.query(
      'SELECT user_id, business_name FROM vendor_profiles WHERE user_id = $1',
      [vendor.rows[0].id],
    );
    assert.equal(String(vendorProfile.rows[0].user_id), String(vendor.rows[0].id));
    assert.equal(vendorProfile.rows[0].business_name, 'Neon Vendor Auth Fixture');

    const vendorLoginAgain = await fetch(`${baseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: vendorEmail, password }),
    });
    assert.equal(vendorLoginAgain.status, 200);
    const vendorCookie = cookiePair(vendorLoginAgain, 'platform_session');
    const vendorMe = await fetch(`${baseUrl}/api/platform/me`, {
      headers: { Cookie: vendorCookie },
    });
    assert.equal((await vendorMe.json()).data.user.role, 'provider');
    const vendorProfileCount = await database.runtimeAdapter.query(
      'SELECT COUNT(*)::integer AS count FROM vendor_profiles WHERE user_id = $1',
      [vendor.rows[0].id],
    );
    assert.equal(vendorProfileCount.rows[0].count, 1);

    const adminMe = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: `admin_session=${adminToken}` },
    });
    assert.equal(adminMe.status, 401);
    assert.deepEqual(await adminMe.json(), { message: 'Unauthorized' });
    const adminLogout = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: `admin_session=${adminToken}` },
    });
    assert.equal(adminLogout.status, 204);

    const auditRows = await database.runtimeAdapter.query(
      `SELECT action FROM audit_logs
       WHERE actor_id = $1 AND action IN ('auth.register', 'auth.login')
       ORDER BY action`,
      [userId],
    );
    assert.deepEqual(auditRows.rows.map((row) => row.action).sort(), ['auth.login', 'auth.login', 'auth.register']);
  } finally {
    for (const application of servers.reverse()) await application.close();
    try {
      await cleanupFixtures();
    } finally {
      await database.close();
    }
  }
});
