import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { loadNeonTestEnvironment } from '../src/lib/neonTestEnvironment.js';
import { hashToken } from '../src/lib/security.js';
import { hashPasswordResetCode } from '../src/lib/passwordResetSecurity.js';
import { createPostgresDatabase } from '../src/postgresDb.js';

const integrationEnabled = process.env.RUN_NEON_INTEGRATION === 'true';

test('isolated Neon Admin API creates verified Customer, Provider, and authorized Admin accounts', {
  skip: integrationEnabled ? false : 'Set RUN_NEON_INTEGRATION=true to use backend/.env.neon-test.',
}, async () => {
  const environment = await loadNeonTestEnvironment();
  const database = createPostgresDatabase(environment);
  const suffix = randomUUID();
  const compactSuffix = suffix.replace(/-/g, '');
  const adminEmail = `admin-create-${suffix}@example.invalid`;
  const limitedAdminEmail = `limited-${suffix}@example.invalid`;
  const nonAdminEmail = `session-customer-${suffix}@example.invalid`;
  const superAdminEmail = `super-admin-${suffix}@example.invalid`;
  const customerEmail = `customer-create-${suffix}@example.invalid`;
  const rollbackEmail = `rollback-provider-${suffix}@example.invalid`;
  const providerEmail = `provider-create-${suffix}@example.invalid`;
  const adminTargetEmail = `created-admin-${suffix}@example.invalid`;
  const adminToken = randomBytes(32).toString('hex');
  const limitedAdminToken = randomBytes(32).toString('hex');
  const superAdminToken = randomBytes(32).toString('hex');
  const accountPassword = 'EventHub123';
  const otpSecret = randomBytes(32).toString('hex');
  const adminRoleIds = [];
  const fixtureUserIds = [];
  const createdUserIds = [];
  const verificationEmailMessages = [];
  let failNextRoleAssignment = false;
  let server;
  let reconnectedDatabase;
  const originalFrontendUrl = process.env.FRONTEND_URL;

  try {
    const userCreationPermission = await database.runtimeAdapter.query(
      "SELECT id FROM permissions WHERE permission_key = 'users.create'",
    );
    const userViewPermission = await database.runtimeAdapter.query(
      "SELECT id FROM permissions WHERE permission_key = 'users.view'",
    );
    const platformRoles = await database.runtimeAdapter.query(
      `SELECT id, LOWER(TRIM(name)) AS name
       FROM roles
       WHERE is_active = TRUE AND is_admin = FALSE
         AND LOWER(TRIM(name)) IN ('customer', 'provider')`,
    );
    const adminRole = await database.runtimeAdapter.query(
      `SELECT id FROM roles
       WHERE is_active = TRUE AND is_admin = TRUE AND is_super_admin = FALSE
         AND LOWER(TRIM(name)) = 'admin'
       ORDER BY id LIMIT 1`,
    );
    const superAdminRole = await database.runtimeAdapter.query(
      `SELECT id FROM roles
         WHERE is_active = TRUE AND is_admin = TRUE AND is_super_admin = TRUE
         ORDER BY id LIMIT 1`,
    );
    const platformRoleIds = new Map(platformRoles.rows.map((role) => [role.name, role.id]));
    assert.ok(userCreationPermission.rows[0], 'the existing users.create permission must be seeded');
    assert.ok(userViewPermission.rows[0], 'the existing users.view permission must be seeded');
    assert.ok(platformRoleIds.has('customer'), 'the canonical Customer role must exist');
    assert.ok(platformRoleIds.has('provider'), 'the canonical Provider role must exist');
    assert.ok(adminRole.rows[0], 'the canonical Admin role must exist');
    assert.ok(superAdminRole.rows[0], 'the existing Super Administrator role must exist');

    await database.runtimeAdapter.inTransaction(async (client) => {
      for (const [label, permission] of [
        ['create', userCreationPermission.rows[0]],
        ['view-only', userViewPermission.rows[0]],
      ]) {
        const role = await client.query(
          `INSERT INTO roles (name, description, is_admin, is_active)
           VALUES ($1, 'Temporary isolated Admin API test role', TRUE, TRUE)
           RETURNING id`,
          [`integration-admin-${label}-${suffix}`],
        );
        const roleId = role.rows[0].id;
        adminRoleIds.push(roleId);
        await client.query(
          'INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2)',
          [roleId, permission.id],
        );
      }

      const createRoleId = adminRoleIds[0];
      const viewOnlyRoleId = adminRoleIds[1];
      for (const [label, email, roleId, token] of [
        ['creator', adminEmail, createRoleId, adminToken],
        ['limited', limitedAdminEmail, viewOnlyRoleId, limitedAdminToken],
        ['super', superAdminEmail, superAdminRole.rows[0].id, superAdminToken],
      ]) {
        const user = await client.query(
          `INSERT INTO users
             (full_name, username, email, password_hash, status, email_verified, registration_review_status)
           VALUES ($1, $2, $3, 'isolated-test-only-unusable-hash', 'active', TRUE, 'approved')
           RETURNING id`,
          [`Integration Admin ${label}`, `it_${label}_${compactSuffix.slice(0, 12)}`, email],
        );
        const userId = user.rows[0].id;
        fixtureUserIds.push(userId);
        await client.query(
          'INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)',
          [userId, roleId],
        );
        await client.query(
          `INSERT INTO admin_sessions (token_hash, user_id, expires_at)
           VALUES ($1, $2, NOW() + INTERVAL '15 minutes')`,
          [hashToken(token), userId],
        );
      }

      const nonAdmin = await client.query(
        `INSERT INTO users
           (full_name, username, email, password_hash, status, email_verified, registration_review_status)
         VALUES ($1, $2, $3, 'isolated-test-only-unusable-hash', 'active', TRUE, 'approved')
         RETURNING id`,
        [
          'Integration Customer Session',
          `it_customer_${compactSuffix.slice(0, 12)}`,
          nonAdminEmail,
        ],
      );
      const nonAdminId = nonAdmin.rows[0].id;
      fixtureUserIds.push(nonAdminId);
      await client.query(
        'INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)',
        [nonAdminId, platformRoleIds.get('customer')],
      );
      await client.query(
        `INSERT INTO user_sessions (token_hash, user_id, expires_at)
         VALUES ($1, $2, NOW() + INTERVAL '15 minutes')`,
        [hashToken('isolated-test-non-admin-session-token'), nonAdminId],
      );
    });

    process.env.FRONTEND_URL = 'https://eventhub.example.test';
    const appDatabase = {
      dialect: 'postgres',
      query: (...args) => database.runtimeAdapter.query(...args),
      execute: (...args) => database.runtimeAdapter.execute(...args),
      inTransaction: (work) => database.runtimeAdapter.inTransaction((client) => work({
        query: async (...args) => {
          if (failNextRoleAssignment && args[0].startsWith('INSERT INTO user_roles')) {
            failNextRoleAssignment = false;
            throw new Error('isolated test role assignment failure');
          }
          return client.query(...args);
        },
        execute: (...args) => client.execute(...args),
      })),
    };
    const app = createApp({
      database: appDatabase,
      databaseDialect: 'postgres',
      invitationEmailConfigured: () => true,
      invitationEmailSender: async () => {},
      accountVerificationEmailSender: async (message) => verificationEmailMessages.push(message),
      accountVerificationEmailConfiguration: {
        host: 'smtp.example.invalid',
        port: 587,
        user: 'noreply@example.invalid',
        password: 'isolated-test-only',
        from: 'EventHub <noreply@example.invalid>',
        secure: false,
      },
      verificationOtpGenerator: () => '123456',
      verificationOtpHmacSecret: otpSecret,
      verificationOtpExpiryMinutes: '10',
    });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    const endpoint = `${origin}/api/admin/users`;
    const request = (payload, cookie) => fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: JSON.stringify(payload),
    });
    const platformLogin = (identifier, password = accountPassword) => fetch(`${origin}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: identifier, password }),
    });
    const adminLogin = (identifier, password = accountPassword) => fetch(`${origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: identifier, password }),
    });
    const payload = (roleId, email, providerDetails = {}) => ({
      full_name: 'Invited Test Account',
      email,
      password: accountPassword,
      role_id: roleId,
      ...providerDetails,
    });
    const verificationCode = (email) => {
      const message = verificationEmailMessages.find((entry) => entry.email === email);
      assert.ok(message, `an account verification email should be sent to ${email}`);
      return message.otp;
    };
    const verifyAccount = async (email) => fetch(`${origin}/api/platform/account/verification/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code: verificationCode(email) }),
    });
    const assertCredentialsNotExposed = (body) => {
      const serialized = JSON.stringify(body);
      assert.equal(serialized.includes('password_hash'), false);
      assert.equal(serialized.includes(accountPassword), false);
      assert.equal(serialized.includes('resetSessionToken'), false);
    };

    const regularAdminSession = await fetch(`${origin}/api/auth/me`, {
      headers: { Cookie: `admin_session=${adminToken}` },
    });
    const superAdminSession = await fetch(`${origin}/api/auth/me`, {
      headers: { Cookie: `admin_session=${superAdminToken}` },
    });
    assert.equal(regularAdminSession.status, 200);
    assert.equal((await regularAdminSession.json()).user.is_super_admin, false);
    assert.equal(superAdminSession.status, 200);
    assert.equal((await superAdminSession.json()).user.is_super_admin, true);

    assert.equal((await request(payload(platformRoleIds.get('customer'), customerEmail))).status, 401);
    assert.equal((await request(
      payload(platformRoleIds.get('customer'), customerEmail),
      'platform_session=isolated-test-non-admin-session-token',
    )).status, 403);
    assert.equal((await request(
      payload(platformRoleIds.get('customer'), customerEmail),
      `admin_session=${limitedAdminToken}`,
    )).status, 403);
    const customerResponse = await request(
      payload(platformRoleIds.get('customer'), customerEmail),
      `admin_session=${adminToken}`,
    );
    assert.equal(customerResponse.status, 201);
    const customerBody = await customerResponse.json();
    assert.equal(JSON.stringify(customerBody).includes('password_hash'), false);
    assert.equal(JSON.stringify(customerBody).includes(accountPassword), false);
    assert.equal(JSON.stringify(customerBody).includes('123456'), false);
    assert.equal(JSON.stringify(customerBody).includes('setupUrl'), false);
    assert.equal(JSON.stringify(customerBody).includes('token'), false);
    assert.equal(customerBody.verificationSent, true);

    const createdCustomer = await database.runtimeAdapter.query(
      `SELECT id, username, email, password_hash, status, email_verified, registration_review_status, digital_id
       FROM users WHERE email = $1`,
      [customerEmail],
    );
    assert.equal(createdCustomer.rows.length, 1);
    const customer = createdCustomer.rows[0];
    createdUserIds.push(customer.id);
    assert.equal(customer.status, 'pending');
    assert.match(customer.password_hash, /^\$2[aby]\$/);
    assert.equal(customer.email_verified, false);
    assert.equal(customer.registration_review_status, null);
    assert.match(customer.digital_id, /^EH-[A-F0-9]{32}$/);
    assert.match(customer.username, /^customer_create_/);
    reconnectedDatabase = createPostgresDatabase(environment);
    const reconnectedIdentity = await reconnectedDatabase.verifyRuntimeConnection();
    assert.equal(reconnectedIdentity.database_name, 'eventhub');
    const persistedCustomer = await reconnectedDatabase.runtimeAdapter.query(
      `SELECT u.id, u.password_hash, u.status, u.email_verified, LOWER(r.name) AS role
       FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id
       WHERE u.email = $1`,
      [customerEmail],
    );
    assert.equal(persistedCustomer.rowCount, 1);
    assert.equal(persistedCustomer.rows[0].id, customer.id);
    assert.equal(persistedCustomer.rows[0].role, 'customer');
    assert.equal(persistedCustomer.rows[0].status, 'pending');
    assert.equal(persistedCustomer.rows[0].email_verified, false);
    assert.match(persistedCustomer.rows[0].password_hash, /^\$2[aby]\$/);
    await reconnectedDatabase.close();
    reconnectedDatabase = null;
    const customerOtp = await database.runtimeAdapter.query(
      'SELECT otp_hash, used_at FROM account_verification_otps WHERE user_id = $1',
      [customer.id],
    );
    assert.equal(customerOtp.rows[0].otp_hash, hashPasswordResetCode('123456', customer.id, otpSecret));
    assert.equal(customerOtp.rows[0].used_at, null);
    assert.equal((await database.runtimeAdapter.query(
      'SELECT id FROM password_reset_tokens WHERE user_id = $1',
      [customer.id],
    )).rows.length, 0);
    assert.equal((await platformLogin(customerEmail)).status, 403);
    const customerVerification = await verifyAccount(customerEmail);
    assert.equal(customerVerification.status, 200);
    assert.equal(customerVerification.headers.has('set-cookie'), false);
    const updatedCustomer = await database.runtimeAdapter.query(
      'SELECT password_hash, status, email_verified FROM users WHERE id = $1',
      [customer.id],
    );
    assert.equal(updatedCustomer.rows[0].status, 'active');
    assert.equal(updatedCustomer.rows[0].email_verified, true);
    assert.equal(updatedCustomer.rows[0].password_hash, customer.password_hash);
    await database.runtimeAdapter.query(
      "UPDATE users SET status = 'suspended' WHERE id = $1",
      [customer.id],
    );
    assert.equal((await platformLogin(customerEmail)).status, 403);
    await database.runtimeAdapter.query(
      "UPDATE users SET status = 'active' WHERE id = $1",
      [customer.id],
    );
    assert.equal((await platformLogin(customerEmail, 'IncorrectPassword123')).status, 401);
    const customerLogin = await platformLogin(customerEmail);
    assert.equal(customerLogin.status, 200);
    assert.match(customerLogin.headers.get('set-cookie') || '', /^platform_session=/);
    assertCredentialsNotExposed(await customerLogin.json());
    const customerCookie = customerLogin.headers.get('set-cookie').split(';', 1)[0];
    const customerSession = await fetch(`${origin}/api/platform/me`, {
      headers: { Cookie: customerCookie },
    });
    assert.equal(customerSession.status, 200);
    const customerSessionBody = await customerSession.json();
    assert.equal(customerSessionBody.data.user.role, 'customer');
    assertCredentialsNotExposed(customerSessionBody);
    const customerSessionToken = decodeURIComponent(customerCookie.split('=', 2)[1]);
    const customerSessionRecord = await database.runtimeAdapter.query(
      'SELECT id FROM user_sessions WHERE token_hash = $1',
      [hashToken(customerSessionToken)],
    );
    assert.equal(customerSessionRecord.rowCount, 1);
    const customerProfile = await fetch(`${origin}/api/customer/profile`, {
      headers: { Cookie: customerCookie },
    });
    assert.equal(customerProfile.status, 200);
    const customerProviderOverview = await fetch(`${origin}/api/vendor/overview`, {
      headers: { Cookie: customerCookie },
    });
    assert.equal(customerProviderOverview.status, 403);
    await database.runtimeAdapter.query(
      "UPDATE user_sessions SET expires_at = NOW() - INTERVAL '1 second' WHERE token_hash = $1",
      [hashToken(customerSessionToken)],
    );
    assert.equal((await fetch(`${origin}/api/platform/me`, {
      headers: { Cookie: customerCookie },
    })).status, 401);
    const customerLogout = await fetch(`${origin}/api/platform/logout`, {
      method: 'POST',
      headers: { Cookie: customerCookie },
    });
    assert.equal(customerLogout.status, 204);
    assert.equal((await database.runtimeAdapter.query(
      'SELECT id FROM user_sessions WHERE token_hash = $1',
      [hashToken(customerSessionToken)],
    )).rowCount, 0);

    failNextRoleAssignment = true;
    const rollbackResponse = await request(
      payload(platformRoleIds.get('provider'), rollbackEmail),
      `admin_session=${adminToken}`,
    );
    assert.equal(rollbackResponse.status, 500);
    const rollbackBody = await rollbackResponse.json();
    assert.equal(JSON.stringify(rollbackBody).includes('isolated test role assignment failure'), false);
    const rolledBackUser = await database.runtimeAdapter.query('SELECT id FROM users WHERE email = $1', [rollbackEmail]);
    assert.equal(rolledBackUser.rows.length, 0);

    assert.equal((await request(
      payload(platformRoleIds.get('provider'), customerEmail),
      `admin_session=${adminToken}`,
    )).status, 409);
    assert.equal((await request(
      { full_name: 'Missing Password', email: `missing-${suffix}@example.invalid`, role_id: platformRoleIds.get('customer') },
      `admin_session=${adminToken}`,
    )).status, 400);
    assert.equal((await request(
      payload(adminRole.rows[0].id, `admin-target-${suffix}@example.invalid`),
      `admin_session=${adminToken}`,
    )).status, 403);
    assert.equal((await request({
      ...payload(platformRoleIds.get('customer'), `weak-password-${suffix}@example.invalid`),
      password: 'weak',
    }, `admin_session=${adminToken}`)).status, 400);
    assert.equal((await request({
      ...payload(platformRoleIds.get('customer'), `invalid-phone-${suffix}@example.invalid`),
      phone: '0712345678',
    }, `admin_session=${adminToken}`)).status, 400);
    assert.equal((await request({
      ...payload(platformRoleIds.get('customer'), `invalid-fid-${suffix}@example.invalid`),
      fid_number: 'D/F123',
    }, `admin_session=${adminToken}`)).status, 400);

    const serviceCategory = await database.runtimeAdapter.query(
      'SELECT id FROM service_categories WHERE is_active = TRUE ORDER BY id LIMIT 1',
    );
    assert.ok(serviceCategory.rows[0], 'an active service category is required for Provider dashboard verification');
    const providerResponse = await request(
      payload(platformRoleIds.get('provider'), providerEmail, {
        business_name: 'Invited Provider Test',
        category_id: serviceCategory.rows[0].id,
      }),
      `admin_session=${adminToken}`,
    );
    assert.equal(providerResponse.status, 201);
    const providerBody = await providerResponse.json();
    assert.equal(JSON.stringify(providerBody).includes('password_hash'), false);
    assert.equal(JSON.stringify(providerBody).includes(accountPassword), false);
    assert.equal(JSON.stringify(providerBody).includes('setupUrl'), false);
    assert.equal(JSON.stringify(providerBody).includes('token'), false);
    assert.equal(providerBody.verificationSent, true);
    const providerResult = await database.runtimeAdapter.query(
      `SELECT id, username, email, password_hash, status, email_verified, registration_review_status, digital_id
       FROM users WHERE email = $1`,
      [providerEmail],
    );
    assert.equal(providerResult.rows.length, 1);
    const provider = providerResult.rows[0];
    createdUserIds.push(provider.id);
    assert.match(provider.password_hash, /^\$2[aby]\$/);
    assert.equal(provider.status, 'pending');
    assert.equal(provider.email_verified, false);
    assert.equal(provider.registration_review_status, null);
    assert.match(provider.digital_id, /^EH-[A-F0-9]{32}$/);
    assert.equal((await platformLogin(providerEmail)).status, 403);
    const providerVerification = await verifyAccount(providerEmail);
    assert.equal(providerVerification.status, 200);
    assert.equal((await database.runtimeAdapter.query(
      'SELECT status, email_verified FROM users WHERE id = $1',
      [provider.id],
    )).rows[0].status, 'active');
    await database.runtimeAdapter.query(
      "UPDATE users SET status = 'suspended' WHERE id = $1",
      [provider.id],
    );
    assert.equal((await platformLogin(providerEmail)).status, 403);
    await database.runtimeAdapter.query(
      "UPDATE users SET status = 'active' WHERE id = $1",
      [provider.id],
    );
    assert.equal((await platformLogin(providerEmail, 'IncorrectPassword123')).status, 401);
    const providerLogin = await platformLogin(providerEmail);
    assert.equal(providerLogin.status, 200);
    assert.match(providerLogin.headers.get('set-cookie') || '', /^platform_session=/);
    assertCredentialsNotExposed(await providerLogin.json());
    const providerCookie = providerLogin.headers.get('set-cookie').split(';', 1)[0];
    const providerSession = await fetch(`${origin}/api/platform/me`, {
      headers: { Cookie: providerCookie },
    });
    assert.equal(providerSession.status, 200);
    const providerSessionBody = await providerSession.json();
    assert.equal(providerSessionBody.data.user.role, 'provider');
    assertCredentialsNotExposed(providerSessionBody);
    const providerOverview = await fetch(`${origin}/api/vendor/overview`, {
      headers: { Cookie: providerCookie },
    });
    assert.equal(providerOverview.status, 200);
    const providerAdminUsers = await fetch(`${origin}/api/admin/users`, {
      headers: { Cookie: providerCookie },
    });
    assert.equal(providerAdminUsers.status, 403);
    const providerLogout = await fetch(`${origin}/api/platform/logout`, {
      method: 'POST',
      headers: { Cookie: providerCookie },
    });
    assert.equal(providerLogout.status, 204);
    assert.equal((await fetch(`${origin}/api/platform/me`, {
      headers: { Cookie: providerCookie },
    })).status, 401);

    const adminResponse = await request(
      payload(adminRole.rows[0].id, adminTargetEmail),
      `admin_session=${superAdminToken}`,
    );
    assert.equal(adminResponse.status, 201);
    const adminBody = await adminResponse.json();
    assert.equal(adminBody.verificationSent, true);
    assert.equal(JSON.stringify(adminBody).includes(accountPassword), false);
    assert.equal(JSON.stringify(adminBody).includes('password_hash'), false);
    assert.equal(JSON.stringify(adminBody).includes('123456'), false);
    const createdAdminResult = await database.runtimeAdapter.query(
      `SELECT id, password_hash, status, email_verified
       FROM users WHERE email = $1`,
      [adminTargetEmail],
    );
    assert.equal(createdAdminResult.rows.length, 1);
    const createdAdmin = createdAdminResult.rows[0];
    createdUserIds.push(createdAdmin.id);
    assert.match(createdAdmin.password_hash, /^\$2[aby]\$/);
    assert.equal(createdAdmin.status, 'pending');
    assert.equal(createdAdmin.email_verified, false);
    assert.equal((await adminLogin(adminTargetEmail)).status, 403);
    assert.equal((await verifyAccount(adminTargetEmail)).status, 200);
    await database.runtimeAdapter.query(
      "UPDATE users SET status = 'suspended' WHERE id = $1",
      [createdAdmin.id],
    );
    assert.equal((await adminLogin(adminTargetEmail)).status, 403);
    await database.runtimeAdapter.query(
      "UPDATE users SET status = 'active' WHERE id = $1",
      [createdAdmin.id],
    );
    assert.equal((await adminLogin(adminTargetEmail, 'IncorrectPassword123')).status, 401);
    const createdAdminLogin = await adminLogin(adminTargetEmail);
    assert.equal(createdAdminLogin.status, 200);
    assert.match(createdAdminLogin.headers.get('set-cookie') || '', /^admin_session=/);
    assertCredentialsNotExposed(await createdAdminLogin.json());
    const createdAdminCookie = createdAdminLogin.headers.get('set-cookie').split(';', 1)[0];
    const createdAdminSession = await fetch(`${origin}/api/auth/me`, {
      headers: { Cookie: createdAdminCookie },
    });
    assert.equal(createdAdminSession.status, 200);
    const createdAdminSessionBody = await createdAdminSession.json();
    assert.equal(createdAdminSessionBody.user.is_super_admin, false);
    assertCredentialsNotExposed(createdAdminSessionBody);
    const createdAdminLogout = await fetch(`${origin}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: createdAdminCookie },
    });
    assert.equal(createdAdminLogout.status, 204);
    assert.equal((await fetch(`${origin}/api/auth/me`, {
      headers: { Cookie: createdAdminCookie },
    })).status, 401);

    const roleAssignments = await database.runtimeAdapter.query(
      `SELECT u.email, LOWER(TRIM(r.name)) AS role
       FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id
       WHERE u.id = ANY($1::bigint[])`,
      [createdUserIds],
    );
    assert.deepEqual(
      new Map(roleAssignments.rows.map((row) => [row.email, row.role])),
      new Map([[customerEmail, 'customer'], [providerEmail, 'provider'], [adminTargetEmail, 'admin']]),
    );

    const profiles = await database.runtimeAdapter.query(
      'SELECT user_id FROM vendor_profiles WHERE user_id = ANY($1::bigint[])',
      [createdUserIds],
    );
    assert.equal(profiles.rows.length, 1);
    assert.equal(verificationEmailMessages.length, 3);
    for (const userId of [customer.id, provider.id, createdAdmin.id]) {
      const storedCode = await database.runtimeAdapter.query(
        'SELECT used_at FROM account_verification_otps WHERE user_id = $1',
        [userId],
      );
      assert.equal(storedCode.rowCount, 1);
      assert.ok(storedCode.rows[0].used_at);
    }
  } finally {
    if (originalFrontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = originalFrontendUrl;
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
    }
    if (reconnectedDatabase) await reconnectedDatabase.close();
    try {
      const fixtureEmails = [
        adminEmail,
        limitedAdminEmail,
        nonAdminEmail,
        superAdminEmail,
        customerEmail,
        rollbackEmail,
        providerEmail,
        adminTargetEmail,
      ];
      const matchingUsers = await database.runtimeAdapter.query(
        'SELECT id FROM users WHERE email = ANY($1::text[])',
        [fixtureEmails],
      );
      const cleanupIds = [...new Set([
        ...fixtureUserIds,
        ...createdUserIds,
        ...matchingUsers.rows.map((row) => row.id),
      ])];
      await database.runtimeAdapter.inTransaction(async (client) => {
        if (cleanupIds.length) {
          await client.query(
            `DELETE FROM audit_logs
             WHERE actor_id = ANY($1::bigint[]) OR entity_id = ANY($2::text[])`,
            [cleanupIds, cleanupIds.map(String)],
          );
          await client.query('DELETE FROM vendor_profiles WHERE user_id = ANY($1::bigint[])', [cleanupIds]);
          await client.query('DELETE FROM users WHERE id = ANY($1::bigint[])', [cleanupIds]);
        }
        if (adminRoleIds.length) {
          await client.query('DELETE FROM roles WHERE id = ANY($1::bigint[])', [adminRoleIds]);
        }
      });
    } finally {
      await database.close();
    }
  }
});
