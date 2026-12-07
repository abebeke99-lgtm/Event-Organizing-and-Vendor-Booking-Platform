import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import cookieParser from 'cookie-parser';
import express from 'express';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createPostgresAuthRouter } from '../src/routes/postgresAuth.js';

const otpHmacSecret = 'isolated-password-reset-test-secret-0123456789';

function createHarness({ emailConfigured = true } = {}) {
  const state = {
    user: {
      id: 42,
      full_name: 'Ada Lovelace',
      email: `ada-${randomUUID()}@example.test`,
      status: 'active',
      preferred_language: 'en',
      password_hash: bcrypt.hashSync('OldPass1234', 4),
    },
    otp: null,
    resetSession: null,
    userSessionsDeleted: 0,
    adminSessionsDeleted: 0,
    auditEntries: 0,
    emailCount: 0,
    userLookupCount: 0,
    sentEmail: null,
  };

  const database = {
    dialect: 'postgres',
    async query(statement, values = []) {
      if (statement.includes('FROM system_settings')) return { rows: [], rowCount: 0 };
      if (statement.includes('FROM users WHERE LOWER(email) = $1 LIMIT 1 FOR UPDATE')) {
        state.userLookupCount += 1;
        const user = values[0] === state.user.email ? state.user : null;
        return { rows: user ? [{ ...user }] : [], rowCount: user ? 1 : 0 };
      }
      if (statement.startsWith('SELECT id FROM password_reset_otps')) {
        const coolingDown = state.otp
          && !state.otp.usedAt
          && Date.now() - state.otp.createdAt < 60_000;
        return { rows: coolingDown ? [{ id: state.otp.id }] : [], rowCount: coolingDown ? 1 : 0 };
      }
      if (statement.includes('UPDATE password_reset_otps SET used_at = NOW()')
        && statement.includes('WHERE user_id = $1')) {
        const coolingDown = state.otp
          && !state.otp.usedAt
          && Date.now() - state.otp.createdAt < 60_000;
        if (state.otp && values[0] === state.otp.userId && !coolingDown) {
          state.otp.usedAt = new Date();
        }
        return { rows: [], rowCount: 1 };
      }
      if (statement.startsWith('UPDATE password_reset_sessions SET used_at = NOW()')) {
        if (state.resetSession && values[0] === state.resetSession.userId) {
          state.resetSession.usedAt = new Date();
        }
        return { rows: [], rowCount: 1 };
      }
      if (statement.startsWith('UPDATE password_reset_otp_challenges')) {
        return { rows: [], rowCount: 0 };
      }
      if (statement.startsWith('INSERT INTO password_reset_otps')) {
        const coolingDown = state.otp
          && !state.otp.usedAt
          && Date.now() - state.otp.createdAt < 60_000;
        const userId = Number(values[0]);
        if (!userId || !state.user || state.user.id !== userId || coolingDown) {
          return { rows: [], rowCount: 0 };
        }
        state.otp = {
          id: 1,
          userId,
          otpHash: values[1],
          createdAt: Date.now(),
          expiresAt: new Date(Date.now() + Number(values[2]) * 60_000),
          attempts: 0,
          usedAt: null,
        };
        return { rows: [{ id: state.otp.id }], rowCount: 1 };
      }
      if (statement.startsWith('SELECT otp.id, otp.user_id, otp.otp_hash')) {
        const valid = state.otp
          && !state.otp.usedAt
          && values[0] === state.user.email;
        return {
          rows: valid ? [{
            id: state.otp.id,
            user_id: state.otp.userId,
            otp_hash: state.otp.otpHash,
            expires_at: state.otp.expiresAt,
            attempts: state.otp.attempts,
            status: state.user.status,
          }] : [],
          rowCount: valid ? 1 : 0,
        };
      }
      if (statement.includes('UPDATE password_reset_otps') && statement.includes('SET attempts')) {
        if (state.otp && values[1] === state.otp.id) {
          state.otp.attempts = values[0];
          if (state.otp.attempts >= 5) state.otp.usedAt = new Date();
        }
        return { rows: [], rowCount: 1 };
      }
      if (statement.startsWith('UPDATE password_reset_otps SET used_at = NOW() WHERE id')) {
        if (state.otp && values[0] === state.otp.id) state.otp.usedAt = new Date();
        return { rows: [], rowCount: 1 };
      }
      if (statement.startsWith('INSERT INTO password_reset_sessions')) {
        state.resetSession = {
          userId: values[0],
          tokenHash: values[1],
          usedAt: null,
        };
        return { rows: [], rowCount: 1 };
      }
      if (statement.startsWith('SELECT reset.id AS reset_session_id')) {
        const valid = state.resetSession
          && !state.resetSession.usedAt
          && state.resetSession.tokenHash === values[0]
          && state.user.email === values[1];
        return {
          rows: valid ? [{
            reset_session_id: 1,
            user_id: state.user.id,
            email: state.user.email,
            full_name: state.user.full_name,
            password_hash: state.user.password_hash,
            status: state.user.status,
            preferred_language: state.user.preferred_language,
          }] : [],
          rowCount: valid ? 1 : 0,
        };
      }
      if (statement.startsWith('UPDATE users SET password_hash')) {
        if (state.user.id === values[1]) state.user.password_hash = values[0];
        return { rows: [], rowCount: 1 };
      }
      if (statement.startsWith('UPDATE password_reset_sessions SET used_at')) {
        if (state.resetSession && state.resetSession.userId === values[0]) {
          state.resetSession.usedAt = new Date();
        }
        return { rows: [], rowCount: 1 };
      }
      if (statement.startsWith('DELETE FROM password_reset_otp_challenges')
        || statement.startsWith('DELETE FROM password_reset_tokens')) {
        return { rows: [], rowCount: 0 };
      }
      if (statement.startsWith('DELETE FROM user_sessions')) {
        state.userSessionsDeleted += 1;
        return { rows: [], rowCount: 1 };
      }
      if (statement.startsWith('DELETE FROM admin_sessions')) {
        state.adminSessionsDeleted += 1;
        return { rows: [], rowCount: 1 };
      }
      if (statement.startsWith('INSERT INTO audit_logs')) {
        state.auditEntries += 1;
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`Unexpected PostgreSQL query in password reset test: ${statement}`);
    },
    async inTransaction(work) {
      return work({ query: this.query.bind(this) });
    },
  };

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/platform', createPostgresAuthRouter({
    database,
    otpHmacSecret,
    otpExpiryMinutes: '5',
    emailConfiguration: emailConfigured ? { test: true } : null,
    resetOtpEmailSender: async (message) => {
      state.emailCount += 1;
      state.sentEmail = message;
    },
    passwordChangedEmailSender: async () => {},
  }));
  return { app, state };
}

async function withServer(harness, run) {
  const server = harness.app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await run(`http://127.0.0.1:${server.address().port}/api/platform/account/password`, harness.state);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
}

function post(baseUrl, route, body) {
  return fetch(`${baseUrl}/${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function waitForEmailCount(state, count) {
  for (let attempt = 0; attempt < 50 && state.emailCount < count; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  assert.equal(state.emailCount, count);
}

test('PostgreSQL password reset verifies OTP, enforces policy, updates the hash, and invalidates sessions', async () => {
  const harness = createHarness();
  await withServer(harness, async (baseUrl, state) => {
    const request = await post(baseUrl, 'forgot', { email: state.user.email });
    assert.equal(request.status, 202);
    await waitForEmailCount(state, 1);
    assert.match(state.sentEmail.otp, /^\d{6}$/);

    const verification = await post(baseUrl, 'verify-otp', {
      email: state.user.email,
      code: state.sentEmail.otp,
    });
    assert.equal(verification.status, 200);
    const { resetSessionToken } = await verification.json();
    assert.equal(typeof resetSessionToken, 'string');
    assert.equal((await post(baseUrl, 'verify-otp', {
      email: state.user.email,
      code: state.sentEmail.otp,
    })).status, 400);

    const invalidPassword = await post(baseUrl, 'reset', {
      email: state.user.email,
      resetSessionToken,
      newPassword: 'weak',
      confirmPassword: 'weak',
    });
    assert.equal(invalidPassword.status, 400);
    assert.equal(state.userSessionsDeleted, 0);

    const reset = await post(baseUrl, 'reset', {
      email: state.user.email,
      resetSessionToken,
      newPassword: 'NewStrongPass456!',
      confirmPassword: 'NewStrongPass456!',
    });
    assert.equal(reset.status, 200);
    assert.equal(await bcrypt.compare('NewStrongPass456!', state.user.password_hash), true);
    assert.equal(state.userSessionsDeleted, 1);
    assert.equal(state.adminSessionsDeleted, 1);
    assert.equal(state.auditEntries, 1);
    assert.equal((await post(baseUrl, 'reset', {
      email: state.user.email,
      resetSessionToken,
      newPassword: 'AnotherStrongPass789',
      confirmPassword: 'AnotherStrongPass789',
    })).status, 400);
  });
});

test('password reset responds generically for unknown accounts and does not send email', async () => {
  const harness = createHarness();
  await withServer(harness, async (baseUrl, state) => {
    const known = await post(baseUrl, 'forgot', { email: state.user.email });
    const unknown = await post(baseUrl, 'forgot', { email: 'missing@example.test' });

    assert.equal(known.status, 202);
    assert.deepEqual(await unknown.json(), await known.json());
    await waitForEmailCount(state, 1);
    assert.equal(state.emailCount, 1);
    assert.equal(state.userLookupCount, 2);
  });
});

test('incorrect and expired password reset codes cannot authorize a reset', async () => {
  const harness = createHarness();
  await withServer(harness, async (baseUrl, state) => {
    assert.equal((await post(baseUrl, 'forgot', { email: state.user.email })).status, 202);
    await waitForEmailCount(state, 1);

    const incorrect = await post(baseUrl, 'verify-otp', {
      email: state.user.email,
      code: '000000',
    });
    assert.equal(incorrect.status, 400);
    assert.equal(state.otp.attempts, 1);

    state.otp.expiresAt = new Date(Date.now() - 1000);
    const expired = await post(baseUrl, 'verify-otp', {
      email: state.user.email,
      code: state.sentEmail.otp,
    });
    assert.equal(expired.status, 400);
    assert.equal(state.resetSession, null);
  });
});

test('password reset is unavailable without email configuration and respects resend cooldown', async () => {
  const unavailable = createHarness({ emailConfigured: false });
  await withServer(unavailable, async (baseUrl, state) => {
    const response = await post(baseUrl, 'forgot', { email: state.user.email });
    assert.equal(response.status, 503);
    assert.equal(state.userLookupCount, 0);
    assert.equal(state.emailCount, 0);
  });

  const configured = createHarness();
  await withServer(configured, async (baseUrl, state) => {
    assert.equal((await post(baseUrl, 'forgot', { email: state.user.email })).status, 202);
    await waitForEmailCount(state, 1);
    assert.equal((await post(baseUrl, 'forgot', { email: state.user.email })).status, 202);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(state.emailCount, 1);
  });
});
