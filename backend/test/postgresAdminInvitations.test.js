import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import cookieParser from 'cookie-parser';
import { createPostgresAdminRouter } from '../src/routes/postgresAdmin.js';
import { hashToken } from '../src/lib/security.js';
import { verifyAccountVerificationToken } from '../src/lib/passwordResetSecurity.js';
import { ADMIN_TEST_PERMISSION_KEYS } from './adminPermissionFixture.js';

const adminToken = 'test-administrator-session-token';
const adminId = 1;
const roles = new Map([
  [1, { id: 1, name: 'Admin', is_admin: true, is_super_admin: false, is_active: true }],
  [2, { id: 2, name: 'Customer', is_admin: false, is_super_admin: false, is_active: true }],
  [3, { id: 3, name: 'Provider', is_admin: false, is_super_admin: false, is_active: true }],
  [5, { id: 5, name: 'Super Administrator', is_admin: true, is_super_admin: true, is_active: true }],
]);

function createDatabase() {
  const users = new Map([[adminId, {
    id: adminId,
    full_name: 'Administrator',
    email: 'admin@example.test',
    status: 'active',
    created_at: new Date(),
    roles: 'Administrator',
    permission_keys: ADMIN_TEST_PERMISSION_KEYS,
  }]]);
  const assignments = new Map([[adminId, 1]]);
  const tokens = new Map();
  const verificationChallenges = new Map();
  const verificationChallengeHistory = [];
  const audits = [];
  let nextId = 2;
  let nextVerificationId = 1;
  let nextInsertError = null;
  let nextQueryError = null;
  let missingVerificationTokenSchema = false;

  async function query(sql, values = []) {
    if (nextQueryError && sql.startsWith(nextQueryError.prefix)) {
      const { error } = nextQueryError;
      nextQueryError = null;
      throw error;
    }
    if (sql.includes('admin_sessions') && sql.includes('STRING_AGG(DISTINCT r.name')) {
      const adminRole = roles.get(assignments.get(adminId));
      return values.includes(hashToken(adminToken))
        ? {
          rows: [{
            ...users.get(adminId),
            phone: null,
            preferred_language: 'en',
            is_super_admin: Boolean(adminRole?.is_super_admin),
          }],
          rowCount: 1,
        }
        : { rows: [], rowCount: 0 };
    }
    if (sql.startsWith('SELECT pg_advisory_xact_lock')) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.startsWith('SELECT id, name, is_admin, is_super_admin FROM roles WHERE id = $1')) {
      const role = roles.get(values[0]);
      return { rows: role ? [role] : [], rowCount: role ? 1 : 0 };
    }
    if (sql.startsWith('SELECT id, name, is_admin, is_super_admin, is_active')) {
      const role = roles.get(values[0]);
      return { rows: role ? [role] : [], rowCount: role ? 1 : 0 };
    }
    if (sql.startsWith('SELECT id, name FROM roles WHERE id = $1')) {
      const role = roles.get(values[0]);
      return { rows: role ? [role] : [], rowCount: role ? 1 : 0 };
    }
    if (sql.includes('SELECT p.permission_key FROM role_permissions')) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.startsWith('SELECT id FROM service_categories')) {
      return values[0] === 7 ? { rows: [{ id: 7 }], rowCount: 1 } : { rows: [], rowCount: 0 };
    }
    if (sql.startsWith('SELECT id FROM users WHERE LOWER(email)')) {
      const user = [...users.values()].find((candidate) => candidate.email.toLowerCase() === String(values[0]).toLowerCase());
      return { rows: user ? [{ id: user.id }] : [], rowCount: user ? 1 : 0 };
    }
    if (sql.startsWith('SELECT id FROM users WHERE LOWER(username)')) {
      const user = [...users.values()].find((candidate) => candidate.username?.toLowerCase() === String(values[0]).toLowerCase());
      return { rows: user ? [{ id: user.id }] : [], rowCount: user ? 1 : 0 };
    }
    if (sql.startsWith('SELECT id FROM users WHERE phone')) {
      const user = [...users.values()].find((candidate) => candidate.phone === values[0]);
      return { rows: user ? [{ id: user.id }] : [], rowCount: user ? 1 : 0 };
    }
    if (sql.startsWith('INSERT INTO users')) {
      if (nextInsertError) {
        const error = nextInsertError;
        nextInsertError = null;
        throw error;
      }
      const id = nextId++;
      const digitalId = `EH-${String(id).padStart(32, '0')}`;
      users.set(id, {
        id,
        full_name: values[0],
        username: values[1],
        email: values[2],
        phone: values[3],
        password_hash: values[4],
        digital_id: digitalId,
        fid_number: values[5],
        status: 'pending',
        email_verified: false,
        registration_review_status: null,
        created_at: new Date(),
      });
      const { password_hash: _passwordHash, ...createdUser } = users.get(id);
      return { rows: [createdUser], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO account_verification_otps')) {
      if (missingVerificationTokenSchema) {
        missingVerificationTokenSchema = false;
        throw Object.assign(new Error('column verification_token_hash does not exist'), {
          code: '42703',
          column: 'verification_token_hash',
        });
      }
      const [userId, otpHash, verificationTokenHash] = values;
      const challenge = {
        id: nextVerificationId++,
        user_id: userId,
        otp_hash: otpHash,
        verification_token_hash: verificationTokenHash,
        created_at: Date.now(),
        used_at: null,
      };
      verificationChallenges.set(userId, challenge);
      verificationChallengeHistory.push(challenge);
      return { rows: [{ id: challenge.id }], rowCount: 1 };
    }
    if (sql.startsWith('SELECT id FROM account_verification_otps')) {
      const challenge = [...verificationChallengeHistory].reverse().find((item) =>
        item.user_id === values[0] && item.used_at === null && Date.now() - item.created_at < 60_000);
      return { rows: challenge ? [{ id: challenge.id }] : [], rowCount: challenge ? 1 : 0 };
    }
    if (sql.startsWith('UPDATE account_verification_otps SET used_at = NOW()')) {
      for (const challenge of verificationChallengeHistory) {
        if (sql.includes('WHERE id = $1') ? challenge.id === values[0] : challenge.user_id === values[0]) {
          challenge.used_at = new Date();
        }
      }
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE users') && sql.includes('profile_photo_object_key')) {
      const user = users.get(values[3]);
      if (user) {
        user.profile_photo_mime = values[0];
        user.profile_photo_object_key = values[1];
        user.profile_photo_sha256 = values[2];
      }
      return { rows: [], rowCount: user ? 1 : 0 };
    }
    if (sql.startsWith('SELECT profile_photo, profile_photo_mime, profile_photo_object_key')) {
      const user = users.get(values[0]);
      return {
        rows: user ? [{
          profile_photo: user.profile_photo || null,
          profile_photo_mime: user.profile_photo_mime || null,
          profile_photo_object_key: user.profile_photo_object_key || null,
        }] : [],
        rowCount: user ? 1 : 0,
      };
    }
    if (sql.startsWith('INSERT INTO user_roles')) {
      assignments.set(values[0], values[1]);
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('EXISTS (SELECT 1 FROM user_roles')) {
      const user = users.get(values[0]);
      const role = user && roles.get(assignments.get(user.id));
      return {
        rows: user ? [{
          id: user.id,
          status: user.status,
          is_admin: Boolean(role?.is_admin),
          current_role_id: role?.id || null,
          current_role_name: role?.name || null,
        }] : [],
        rowCount: user ? 1 : 0,
      };
    }
    if (sql.startsWith('DELETE FROM user_roles ur USING roles r')) {
      assignments.delete(values[0]);
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO vendor_profiles')) {
      users.get(values[0]).vendorProfile = { business_name: values[1], category_id: values[2] };
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO password_reset_tokens')) {
      tokens.set(values[0], { token_hash: values[1], expires_at: values[2], used_at: null });
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO audit_logs')) {
      audits.push(values);
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('SELECT u.id, u.full_name, u.email, u.status')) {
      const user = users.get(values[0]);
      return {
        rows: user ? [{
          ...user,
          preferred_language: user.preferred_language || 'en',
          registration_review_status: user.registration_review_status ?? null,
        }] : [],
        rowCount: user ? 1 : 0,
      };
    }
    if (sql.startsWith('SELECT COUNT(*) AS total FROM users')) {
      const matching = [...users.values()].filter((user) => !values.length || user.status === values[0]);
      return { rows: [{ total: matching.length }], rowCount: 1 };
    }
    if (sql.includes('STRING_AGG(DISTINCT r.name') && sql.includes('FROM users u')) {
      const selected = [...users.values()].filter((user) => !values.includes('pending') || user.status === 'pending');
      return {
        rows: selected.map((user) => ({
          id: user.id,
          full_name: user.full_name,
          email: user.email,
          phone: user.phone,
          status: user.status,
          email_verified: user.email_verified,
          created_at: user.created_at,
          roles: roles.get(assignments.get(user.id))?.name || 'Administrator',
          role_id: assignments.get(user.id),
          bookings_count: 0,
        })),
        rowCount: selected.length,
      };
    }
    return { rows: [], rowCount: 0 };
  }

  return {
    users,
    assignments,
    tokens,
    verificationChallenges,
    verificationChallengeHistory,
    audits,
    setNextInsertError(error) {
      nextInsertError = error;
    },
    setNextQueryError(prefix, error) {
      nextQueryError = { prefix, error };
    },
    setMissingVerificationTokenSchema() {
      missingVerificationTokenSchema = true;
    },
    setSuperAdmin(enabled) {
      assignments.set(adminId, enabled ? 5 : 1);
    },
    createPendingUser(email) {
      const id = nextId++;
      users.set(id, {
        id,
        full_name: 'Existing Pending Account',
        email,
        status: 'pending',
        registration_review_status: null,
        created_at: new Date(),
      });
      assignments.set(id, 3);
      return id;
    },
    query,
    async inTransaction(work) {
      const usersBefore = new Map([...users].map(([id, user]) => [
        id,
        { ...user, ...(user.vendorProfile ? { vendorProfile: { ...user.vendorProfile } } : {}) },
      ]));
      const assignmentsBefore = new Map(assignments);
      const tokensBefore = new Map([...tokens].map(([id, token]) => [id, { ...token }]));
      const challengesBefore = new Map([...verificationChallenges].map(([id, challenge]) => [id, { ...challenge }]));
      const challengeHistoryBefore = verificationChallengeHistory.map((challenge) => ({ ...challenge }));
      const auditsBefore = audits.map((entry) => [...entry]);
      const nextIdBefore = nextId;
      const nextVerificationIdBefore = nextVerificationId;
      try {
        return await work({ query });
      } catch (error) {
        users.clear();
        for (const [id, user] of usersBefore) users.set(id, user);
        assignments.clear();
        for (const [id, roleId] of assignmentsBefore) assignments.set(id, roleId);
        tokens.clear();
        for (const [id, token] of tokensBefore) tokens.set(id, token);
        verificationChallenges.clear();
        for (const [id, challenge] of challengesBefore) verificationChallenges.set(id, challenge);
        verificationChallengeHistory.splice(0, verificationChallengeHistory.length, ...challengeHistoryBefore);
        audits.splice(0, audits.length, ...auditsBefore);
        nextId = nextIdBefore;
        nextVerificationId = nextVerificationIdBefore;
        throw error;
      }
    },
  };
}

test('PostgreSQL admin creates pending password accounts and preserves legacy invitation recovery', async (context) => {
  const database = createDatabase();
  const invitations = [];
  const verificationEmails = [];
  const attemptedVerificationEmails = [];
  let configured = true;
  let failDelivery = false;
  let failVerificationDelivery = false;
  let verificationTokenSequence = 0;
  const verificationSecret = 'test-account-verification-secret-32-bytes';
  const app = express();
  app.set('trust proxy', 1);
  app.locals.database = database;
  app.locals.databaseDialect = 'postgres';
  app.use(cookieParser());
  app.use(express.json());
  app.use('/api/admin', createPostgresAdminRouter({
    database,
    emailConfigured: () => configured,
    emailSender: async (message) => {
      if (failDelivery) throw new Error('test delivery failure');
      invitations.push(message);
    },
    accountVerificationEmailConfiguration: {
      host: 'smtp.example.test',
      port: 587,
      secure: false,
      user: 'test-smtp-user',
      password: 'test-smtp-password',
      from: 'EventHub <no-reply@example.test>',
    },
    accountVerificationEmailSender: async (message) => {
      attemptedVerificationEmails.push(message);
      if (failVerificationDelivery) {
        throw Object.assign(new Error('smtp-password must not be logged'), { code: 'ECONNECTION' });
      }
      verificationEmails.push(message);
    },
    otpHmacSecret: verificationSecret,
    otpExpiryMinutes: '10',
    verificationOtpGenerator: () => '123456',
    verificationTokenGenerator: () => Buffer.alloc(32, verificationTokenSequence++).toString('base64url'),
    frontendUrl: 'https://eventhub.example.test',
  }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    return res.status(500).json({ error: 'Internal Server Error' });
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));

  const baseUrl = `http://127.0.0.1:${server.address().port}/api/admin`;
  let nextRequestIp = 1;
  const request = (path, {
    method = 'GET',
    body,
    token = adminToken,
    ip = `198.51.100.${nextRequestIp++}`,
  } = {}) => {
    const requestBody = body;
    const normalizedBody = path === '/users' && requestBody && requestBody.full_name
      ? { ...requestBody, password: requestBody.password ?? 'AccountTestPassword9' }
      : requestBody;
    if (path === '/users' && normalizedBody?.username) delete normalizedBody.username;
    return fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(token ? { Cookie: `${token === adminToken ? 'admin_session' : 'platform_session'}=${token}` } : {}),
        'X-Forwarded-For': ip,
        ...(normalizedBody ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(normalizedBody ? { body: JSON.stringify(normalizedBody) } : {}),
    });
  };

  test('PostgreSQL admin creates a password-protected user with an R2 profile photo', async (context) => {
    const database = createDatabase();
    const storedObjects = new Map();
    const storage = {
      async putObject(object) {
        storedObjects.set(object.key, { body: object.body, contentType: object.contentType });
      },
      async getObject({ key }) {
        return storedObjects.get(key);
      },
      async deleteObject({ key }) {
        storedObjects.delete(key);
      },
    };
    const app = express();
    app.set('trust proxy', 1);
    app.locals.database = database;
    app.locals.databaseDialect = 'postgres';
    app.use(cookieParser());
    app.use(express.json());
    app.use('/api/admin', createPostgresAdminRouter({
      database,
      storage,
      emailConfigured: () => true,
      emailSender: async () => {},
      accountVerificationEmailConfiguration: {
        host: 'smtp.example.test',
        port: 587,
        secure: false,
        user: 'test-smtp-user',
        password: 'test-smtp-password',
        from: 'EventHub <no-reply@example.test>',
      },
      accountVerificationEmailSender: async (message) => verificationEmails.push(message),
      otpHmacSecret: 'test-account-verification-secret-32-bytes',
      otpExpiryMinutes: '10',
      verificationOtpGenerator: () => '123456',
      frontendUrl: 'https://eventhub.example.test',
    }));
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    context.after(() => new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    }));

    const baseUrl = `http://127.0.0.1:${server.address().port}/api/admin`;
    const form = new FormData();
    form.append('full_name', 'Photo Customer');
    form.append('email', 'photo-customer@example.test');
    form.append('phone', '+251911111111');
    form.append('password', 'PhotoAccountPassword9');
    form.append('role_id', '2');
    form.append('profile_photo', new Blob([Buffer.from([0xff, 0xd8, 0xff, 0x01])], {
      type: 'image/jpeg',
    }), 'profile.jpg');

    const createdResponse = await fetch(`${baseUrl}/users`, {
      method: 'POST',
      headers: { Cookie: `admin_session=${adminToken}` },
      body: form,
    });
    assert.equal(createdResponse.status, 201);
    const createdBody = await createdResponse.json();
    const created = createdBody.data;
    assert.match(created.digital_id, /^EH-[A-F0-9]{32}$/);
    assert.equal(created.username, 'photo_customer');
    assert.equal(created.has_profile_photo, true);
    const storedUser = database.users.get(created.id);
    assert.equal(storedUser.status, 'pending');
    assert.match(storedUser.password_hash, /^\$2[aby]\$/);
    assert.equal(storedUser.email_verified, false);
    assert.equal(storedUser.profile_photo, undefined);
    assert.equal(typeof storedUser.profile_photo_object_key, 'string');
    assert.equal(storedObjects.size, 1);
    assert.equal(verificationEmails.length, 1);
    assert.equal(JSON.stringify(createdBody).includes('PhotoAccountPassword9'), false);
    assert.equal(JSON.stringify(createdBody).includes('password_hash'), false);
    assert.equal(database.verificationChallenges.has(created.id), true);

    const photoResponse = await fetch(`${baseUrl}/users/${created.id}/profile-photo`, {
      headers: { Cookie: `admin_session=${adminToken}` },
    });
    assert.equal(photoResponse.status, 200);
    assert.equal(photoResponse.headers.get('content-type'), 'image/jpeg');
    assert.equal(photoResponse.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(Buffer.from(await photoResponse.arrayBuffer()), Buffer.from([0xff, 0xd8, 0xff, 0x01]));

    const unauthenticatedPhotoResponse = await fetch(`${baseUrl}/users/${created.id}/profile-photo`);
    assert.equal(unauthenticatedPhotoResponse.status, 401);

    const invalidForm = new FormData();
    invalidForm.append('full_name', 'Invalid Photo Customer');
    invalidForm.append('email', 'invalid-photo-customer@example.test');
    invalidForm.append('phone', '+251911111112');
    invalidForm.append('password', 'PhotoAccountPassword9');
    invalidForm.append('role_id', '2');
    invalidForm.append('profile_photo', new Blob(['not an image'], { type: 'text/plain' }), 'invalid.txt');
    const invalidPhotoResponse = await fetch(`${baseUrl}/users`, {
      method: 'POST',
      headers: { Cookie: `admin_session=${adminToken}` },
      body: invalidForm,
    });
    assert.equal(invalidPhotoResponse.status, 400);
    assert.equal(database.users.size, 2);
  });

  assert.equal((await request('/users', { token: null })).status, 401);

  const adminUser = database.users.get(adminId);
  const adminPermissions = adminUser.permission_keys;
  adminUser.permission_keys = [];
  const noCreatePermission = await request('/users', {
    method: 'POST',
    body: {
      full_name: 'Denied User',
      username: 'denied_user',
      email: 'denied-user@example.test',
      role_id: 2,
    },
  });
  assert.equal(noCreatePermission.status, 403);
  adminUser.permission_keys = adminPermissions;

  const providerResponse = await request('/users', {
    method: 'POST',
    ip: '198.51.100.250',
    body: {
      full_name: 'Created Provider',
      username: 'created_provider',
      email: 'provider@example.test',
      phone: '+251922222222',
      role_id: 3,
      fid_number: '123456',
    },
  });
  assert.equal(providerResponse.status, 201);
  const providerBody = await providerResponse.json();
  const providerId = providerBody.data.id;
  const provider = database.users.get(providerId);
  assert.equal(provider.status, 'pending');
  assert.equal(database.assignments.get(providerId), 3);
  assert.match(provider.password_hash, /^\$2[aby]\$/);
  assert.equal(provider.email_verified, false);
  assert.equal(provider.registration_review_status, null);
  assert.match(provider.digital_id, /^EH-[A-F0-9]{32}$/);
  assert.equal(provider.fid_number, '123456');
  assert.equal(provider.vendorProfile, undefined);
  assert.equal(providerBody.data.digital_id, provider.digital_id);
  assert.equal(providerBody.data.fid_number, provider.fid_number);
  assert.equal(providerBody.data.status, 'pending');
  assert.equal(JSON.stringify(providerBody).includes('password_hash'), false);
  assert.equal(JSON.stringify(providerBody).includes('ShouldNotBeAccepted123!'), false);
  assert.equal(JSON.stringify(providerBody).includes('confirmPassword'), false);
  assert.equal(JSON.stringify(providerBody).includes('setupUrl'), false);
  assert.equal(JSON.stringify(providerBody).includes('token'), false);
  assert.equal(provider.vendorProfile, undefined);
  assert.equal(verificationEmails.length, 2);
  assert.equal(database.verificationChallenges.has(providerId), true);
  assert.equal(providerBody.verificationSent, true);
  const providerVerificationUrl = new URL(verificationEmails.at(-1).verificationUrl);
  const providerVerificationToken = new URLSearchParams(providerVerificationUrl.hash.slice(1)).get('token');
  const providerChallenge = database.verificationChallenges.get(providerId);
  assert.equal(verifyAccountVerificationToken(
    providerVerificationToken,
    providerId,
    providerChallenge.verification_token_hash,
    verificationSecret,
  ), true);
  assert.equal(providerChallenge.verification_token_hash.length, 64);
  assert.equal(JSON.stringify(providerBody).includes('password_hash'), false);

  const userCountBeforeMissingSchema = database.users.size;
  database.setMissingVerificationTokenSchema();
  const missingSchemaResponse = await request('/users', {
    method: 'POST',
    body: {
      full_name: 'Schema Missing User',
      email: 'schema-missing@example.test',
      role_id: 2,
      password: 'NeverExposeThisPassword9',
    },
  });
  assert.equal(missingSchemaResponse.status, 503);
  const missingSchemaBody = await missingSchemaResponse.json();
  assert.equal(missingSchemaBody.code, 'EMAIL_VERIFICATION_UNAVAILABLE');
  assert.doesNotMatch(JSON.stringify(missingSchemaBody), /verification_token_hash|NeverExposeThisPassword9|token/i);
  assert.equal(database.users.size, userCountBeforeMissingSchema);

  failVerificationDelivery = true;
  const failedVerificationCreate = await request('/users', {
    method: 'POST',
    body: {
      full_name: 'SMTP Failure User',
      email: 'smtp-failure@example.test',
      role_id: 2,
      password: 'NeverExposeThisPassword9',
    },
  });
  assert.equal(failedVerificationCreate.status, 503);
  const failedVerificationBody = await failedVerificationCreate.json();
  assert.equal(failedVerificationBody.code, 'ACCOUNT_CREATED_VERIFICATION_EMAIL_FAILED');
  assert.equal(failedVerificationBody.accountCreated, true);
  assert.doesNotMatch(JSON.stringify(failedVerificationBody), /smtp-password|NeverExposeThisPassword9|verification_token_hash/i);
  const failedVerificationUserId = failedVerificationBody.data.id;
  assert.equal(database.users.get(failedVerificationUserId).email_verified, false);
  assert.ok(database.verificationChallenges.get(failedVerificationUserId).used_at);

  const oldAttempt = attemptedVerificationEmails.at(-1);
  const oldToken = new URLSearchParams(new URL(oldAttempt.verificationUrl).hash.slice(1)).get('token');
  const oldHash = database.verificationChallenges.get(failedVerificationUserId).verification_token_hash;
  failVerificationDelivery = false;
  const verificationResend = await request(`/users/${failedVerificationUserId}/resend-invite`, { method: 'POST' });
  assert.equal(verificationResend.status, 200);
  assert.deepEqual(await verificationResend.json(), {
    message: 'If eligible, the account email has been sent.',
  });
  const newAttempt = verificationEmails.at(-1);
  const newToken = new URLSearchParams(new URL(newAttempt.verificationUrl).hash.slice(1)).get('token');
  const newChallenge = database.verificationChallenges.get(failedVerificationUserId);
  assert.notEqual(newChallenge.verification_token_hash, oldHash);
  assert.equal(database.verificationChallengeHistory.find((challenge) =>
    challenge.verification_token_hash === oldHash).used_at instanceof Date, true);
  assert.equal(verifyAccountVerificationToken(oldToken, failedVerificationUserId, newChallenge.verification_token_hash, verificationSecret), false);
  assert.equal(verifyAccountVerificationToken(newToken, failedVerificationUserId, newChallenge.verification_token_hash, verificationSecret), true);

  let lastResendResponse;
  for (let attempt = 0; attempt < 11; attempt += 1) {
    lastResendResponse = await request(`/users/${failedVerificationUserId}/resend-invite`, {
      method: 'POST',
      ip: '198.51.100.251',
    });
  }
  assert.equal(lastResendResponse.status, 429);

  let accountCountBeforeRetry = database.users.size;
  const repeatedProvider = await request('/users', {
    method: 'POST',
    ip: '198.51.100.250',
    body: {
      full_name: 'Created Provider',
      username: 'created_provider',
      email: 'provider@example.test',
      phone: '+251922222222',
      role_id: 3,
      fid_number: '123456',
    },
  });
  assert.equal(repeatedProvider.status, 409);
  assert.deepEqual(await repeatedProvider.json(), {
    error: 'An account with this email already exists.',
    field: 'email',
  });
  assert.equal(database.users.size, accountCountBeforeRetry);

  const generatedUsernameCollision = await request('/users', {
    method: 'POST',
    body: {
      full_name: 'Generated Username Collision',
      username: 'ignored_username',
      email: 'provider@duplicate.example.test',
      phone: '+251933333333',
      role_id: 3,
    },
  });
  assert.equal(generatedUsernameCollision.status, 201);
  assert.notEqual((await generatedUsernameCollision.json()).data.username, provider.username);
  accountCountBeforeRetry = database.users.size;

  database.setNextInsertError(Object.assign(new Error('duplicate username'), {
    code: '23505',
    constraint: 'uq_users_username_lower',
  }));
  const concurrentDuplicateUsername = await request('/users', {
    method: 'POST',
    body: {
      full_name: 'Concurrent Duplicate Username',
      username: 'concurrent_username',
      email: 'concurrent-username@example.test',
      phone: '+251933333334',
      role_id: 3,
    },
  });
  assert.equal(concurrentDuplicateUsername.status, 409);
  assert.deepEqual(await concurrentDuplicateUsername.json(), {
    error: 'An account with this username already exists.',
    field: 'username',
  });
  assert.equal(database.users.size, accountCountBeforeRetry);

  const duplicatePhone = await request('/users', {
    method: 'POST',
    body: {
      full_name: 'Duplicate Phone',
      username: 'duplicate_phone',
      email: 'different-phone@example.test',
      phone: '+251922222222',
      role_id: 3,
    },
  });
  assert.equal(duplicatePhone.status, 409);
  assert.deepEqual(await duplicatePhone.json(), {
    error: 'An account with this phone number already exists.',
    field: 'phone',
  });
  assert.equal(database.users.size, accountCountBeforeRetry);

  database.setNextInsertError(Object.assign(new Error('unrelated unique violation'), {
    code: '23505',
    constraint: 'unrelated_unique_constraint',
  }));
  const unrelatedUniqueError = await request('/users', {
    method: 'POST',
    body: {
      full_name: 'Unique Error',
      username: 'unique_error',
      email: 'unique-error@example.test',
      phone: '+251933333335',
      role_id: 3,
    },
  });
  assert.equal(unrelatedUniqueError.status, 500);
  assert.deepEqual(await unrelatedUniqueError.json(), { error: 'Internal Server Error' });
  assert.equal(database.users.size, accountCountBeforeRetry);

  const vendorResponse = await request('/users', {
    method: 'POST',
    body: {
      full_name: 'Created Provider Business',
      username: 'created_provider_business',
      email: 'vendor@example.test',
      phone: '+251944444444',
      role_id: 3,
      business_name: 'Test Venue',
      category_id: 7,
    },
  });
  assert.equal(vendorResponse.status, 201);
  const vendorBody = await vendorResponse.json();
  const vendor = database.users.get(vendorBody.data.id);
  assert.equal(database.assignments.get(vendor.id), 3);
  assert.equal(vendor.status, 'pending');
  assert.match(vendor.password_hash, /^\$2[aby]\$/);
  assert.equal(vendor.email_verified, false);
  assert.deepEqual(vendor.vendorProfile, { business_name: 'Test Venue', category_id: 7 });
  assert.equal(vendorBody.verificationSent, true);

  const customerResponse = await request('/users', {
    method: 'POST',
    body: {
      full_name: 'Created Customer',
      username: 'created_customer',
      email: 'customer@example.test',
      phone: '+251955555555',
      role_id: 2,
    },
  });
  assert.equal(customerResponse.status, 201);
  const customerBody = await customerResponse.json();
  assert.equal(database.assignments.get(customerBody.data.id), 2);
  assert.equal(database.users.get(customerBody.data.id).status, 'pending');
  assert.match(database.users.get(customerBody.data.id).password_hash, /^\$2[aby]\$/);
  assert.equal(database.users.get(customerBody.data.id).email_verified, false);
  assert.equal(database.verificationChallenges.has(customerBody.data.id), true);
  assert.equal(customerBody.verificationSent, true);
  assert.equal(database.users.get(customerBody.data.id).vendorProfile, undefined);

  const accountCountBeforeRollback = database.users.size;
  const tokenCountBeforeRollback = database.tokens.size;
  const auditCountBeforeRollback = database.audits.length;
  database.setNextQueryError('INSERT INTO user_roles', new Error('test-only role assignment failure'));
  const failedRoleAssignment = await request('/users', {
    method: 'POST',
    body: {
      full_name: 'Rolled Back Provider',
      username: 'rolled_back_provider',
      email: 'rolled-back-provider@example.test',
      password: 'AccountTestPassword9',
      role_id: 3,
    },
  });
  assert.equal(failedRoleAssignment.status, 500);
  const failedRoleAssignmentBody = await failedRoleAssignment.json();
  assert.equal(JSON.stringify(failedRoleAssignmentBody).includes('test-only role assignment failure'), false);
  assert.equal(database.users.size, accountCountBeforeRollback);
  assert.equal(database.tokens.size, tokenCountBeforeRollback);
  assert.equal(database.audits.length, auditCountBeforeRollback);
  assert.equal([...database.users.values()].some((user) => user.email === 'rolled-back-provider@example.test'), false);

  database.setSuperAdmin(true);
  const accountCountBeforeAdminRole = database.users.size;
  const adminRole = await request('/users', {
    method: 'POST',
    body: {
      full_name: 'Created Admin',
      username: 'created_admin',
      email: 'created-admin@example.test',
      phone: '+251966666666',
      role_id: 1,
    },
  });
  assert.equal(adminRole.status, 201);
  assert.equal(database.assignments.get((await adminRole.json()).data.id), 1);
  database.setSuperAdmin(false);

  const accountCountBeforePasswordErrors = database.users.size;
  const promotion = await request(`/users/${providerId}/role`, {
    method: 'PATCH',
    body: { role_id: 1 },
  });
  assert.equal(promotion.status, 403);
  assert.equal(database.assignments.get(providerId), 3);

  const directPassword = await request('/users', {
    method: 'POST',
    body: {
      full_name: 'Rejected Password',
      username: 'rejected_password',
      email: 'rejected@example.test',
      phone: '+251977777777',
      role_id: 3,
      password: 'weak',
    },
  });
  assert.equal(directPassword.status, 400);
  assert.equal(database.users.size, accountCountBeforePasswordErrors);

  const missingRequired = await request('/users', {
    method: 'POST',
    body: { email: 'missing@example.test', role_id: 3 },
  });
  assert.equal(missingRequired.status, 400);
  const missingRequiredBody = await missingRequired.json();
  assert.equal(missingRequiredBody.error, 'Invalid request data.');
  assert.ok(missingRequiredBody.details.some((detail) => detail.field === 'full_name'));
  assert.ok(missingRequiredBody.details.some((detail) => detail.field === 'password'));
  const invalidEmail = await request('/users', {
    method: 'POST',
    body: {
      full_name: 'Invalid Email',
      username: 'invalid_email',
      email: 'not-an-email',
      phone: '+251988888888',
      role_id: 3,
    },
  });
  assert.equal(invalidEmail.status, 400);
  assert.ok((await invalidEmail.json()).details.some((detail) => detail.field === 'email'));

  const invalidPhone = await request('/users', {
    method: 'POST',
    body: {
      full_name: 'Invalid Phone',
      username: 'invalid_phone',
      email: 'invalid-phone@example.test',
      phone: '12025550132',
      role_id: 3,
    },
  });
  assert.equal(invalidPhone.status, 400);
  assert.ok((await invalidPhone.json()).details.some((detail) => detail.field === 'phone'));

  const duplicateEmail = await request('/users', {
    method: 'POST',
    body: {
      full_name: 'Duplicate Email',
      username: 'duplicate_email',
      email: 'PROVIDER@example.test',
      phone: '+251999999999',
      role_id: 3,
    },
  });
  assert.equal(duplicateEmail.status, 409);
  assert.deepEqual(await duplicateEmail.json(), {
    error: 'An account with this email already exists.',
    field: 'email',
  });

  failDelivery = true;
  const failedInviteId = database.createPendingUser('pending@example.test');
  const deliveryFailure = await request(`/users/${failedInviteId}/resend-invite`, { method: 'POST' });
  assert.equal(deliveryFailure.status, 503);
  failDelivery = false;

  const resent = await request(`/users/${failedInviteId}/resend-invite`, { method: 'POST' });
  assert.equal(resent.status, 200);
  assert.equal(database.tokens.has(failedInviteId), true);

  const pendingList = await request('/users?status=pending');
  assert.equal(pendingList.status, 200);
  const pendingBody = await pendingList.json();
  assert.ok(pendingBody.data.some((user) => user.id === failedInviteId && user.status === 'pending' && user.created_at));
  const unexpectedQueryParam = await request('/users?focusId=42');
  assert.equal(unexpectedQueryParam.status, 400);
  const unexpectedQueryBody = await unexpectedQueryParam.json();
  assert.ok(unexpectedQueryBody.details.some((detail) => detail.message.includes('focusId')));
  assert.ok(database.audits.some((entry) => entry[1] === 'user.created'));
  assert.ok(database.audits.some((entry) => entry[1] === 'user.invitation_resent'));
});
