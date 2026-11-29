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
const password = 'NeonAuthPass123';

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
  const organizerSignupEmail = `pg-auth-organizer-signup-${suffix}@example.invalid`;
  const vendorSignupEmail = `pg-auth-vendor-signup-${suffix}@example.invalid`;
  const invalidRoleEmail = `pg-auth-invalid-${suffix}@example.invalid`;
  const adminEmail = `pg-auth-admin-${suffix}@example.invalid`;
  const adminToken = randomBytes(32).toString('hex');
  const fixtureEmails = [
    customerEmail, rollbackEmail, vendorEmail, organizerSignupEmail, vendorSignupEmail, invalidRoleEmail, adminEmail,
  ];
  const servers = [];
  let adminRoleId;
  const verificationCodes = new Map();
  const verificationOptions = {
    accountVerificationEmailConfiguration: {
      host: 'smtp.example.test',
      port: 587,
      secure: false,
      user: 'integration-test-user',
      password: 'integration-test-only',
      from: 'EventHub <no-reply@example.test>',
    },
    accountVerificationEmailSender: async ({ email, otp }) => {
      verificationCodes.set(email.toLowerCase(), otp);
    },
    verificationOtpGenerator: () => '123456',
    verificationOtpHmacSecret: 'neon-integration-verification-secret-32-bytes-minimum',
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

      await tx.query(
        'DELETE FROM audit_logs WHERE actor_id = ANY($1::bigint[])',
        [currentRunUserIds],
      );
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
      `INSERT INTO users (full_name, email, password_hash, status)
       VALUES ($1, $2, $3, 'active') RETURNING id`,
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
    assert.equal(registered.data.verificationRequired, true);
    assert.equal(registered.data.email, customerEmail);
    const pendingUser = await database.runtimeAdapter.query(
      'SELECT id, email_verified FROM users WHERE email = $1',
      [customerEmail],
    );
    assert.equal(pendingUser.rowCount, 1);
    assert.equal(pendingUser.rows[0].email_verified, false);
    const verification = await fetch(`${baseUrl}/api/platform/account/verification/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: customerEmail,
        code: verificationCodes.get(customerEmail),
      }),
    });
    assert.equal(verification.status, 200);
    const verifiedCustomer = await verification.json();
    const userId = verifiedCustomer.data.user.id;
    assert.equal(verifiedCustomer.data.user.email, customerEmail);
    assert.equal(verifiedCustomer.data.user.role, 'customer');
    assert.equal(verifiedCustomer.data.user.preferred_language, 'am');
    const verifiedRecord = await database.runtimeAdapter.query(
      'SELECT email_verified FROM users WHERE id = $1',
      [userId],
    );
    assert.equal(verifiedRecord.rows[0].email_verified, true);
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
        accountType: 'Customer',
        acceptedTerms: true,
      }),
    });
    assert.equal(duplicate.status, 409);

    const organizerRegistration = await fetch(`${baseUrl}/api/platform/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.24' },
      body: JSON.stringify({
        fullName: 'Neon organizer signup',
        email: organizerSignupEmail,
        phone: ethiopianPhone(phoneSuffix, '4'),
        password,
        accountType: 'Provider',
        acceptedTerms: true,
      }),
    });
    assert.equal(organizerRegistration.status, 202);
    const organizerVerification = await fetch(`${baseUrl}/api/platform/account/verification/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: organizerSignupEmail,
        code: verificationCodes.get(organizerSignupEmail),
      }),
    });
    assert.equal(organizerVerification.status, 200);
    assert.equal((await organizerVerification.json()).data.user.role, 'provider');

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

    const redirect = await fetch(`${baseUrl}/api/platform/redirect`, {
      headers: { Cookie: platformCookie },
    });
    assert.deepEqual(await redirect.json(), { redirect: '/customer/dashboard' });

    const customerProfile = await fetch(`${baseUrl}/api/customer/profile`, {
      headers: { Cookie: platformCookie },
    });
    assert.equal((await customerProfile.json()).data.fullName, 'Neon Customer Fixture');
    const profileUpdate = await fetch(`${baseUrl}/api/customer/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: platformCookie },
      body: JSON.stringify({ fullName: 'Neon Customer Updated', phone: '+251900000000' }),
    });
    assert.equal(profileUpdate.status, 200);
    const updatedProfile = (await profileUpdate.json()).data;
    assert.equal(updatedProfile.fullName, 'Neon Customer Updated');
    assert.equal(updatedProfile.phone, '+251900000000');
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
      body: JSON.stringify({ email: customerEmail, password: 'NeonPass456A' }),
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
    assert.deepEqual(await adminMe.json(), { error: 'Authentication required.' });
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
