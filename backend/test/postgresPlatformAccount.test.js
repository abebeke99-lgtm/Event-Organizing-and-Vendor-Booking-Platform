import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import cookieParser from 'cookie-parser';
import express from 'express';
import { once } from 'node:events';
import test from 'node:test';
import { createPostgresPlatformAccountRouter } from '../src/routes/postgresPlatformAccount.js';

const sessionToken = 'platform-account-test-session';
const otpValue = '123456';

test('platform account supports profile updates and verified email changes', async (t) => {
  const account = {
    id: 27,
    full_name: 'Platform Account',
    email: 'account@example.test',
    phone: null,
    status: 'active',
    created_at: '2024-01-02T10:00:00.000Z',
  };
  let platformRole = 'customer';
  let passwordHash = await bcrypt.hash('CurrentAccountPassword123!', 4);
  let challenge = null;
  const audits = [];
  const sessions = [];
  const query = async (sql, values = []) => {
    if (sql.startsWith('SELECT id, full_name, email, phone, status, created_at')) {
      return { rows: [{ ...account }] };
    }
    if (sql.startsWith('SELECT id, full_name, email, password_hash FROM users')) {
      return { rows: [{ ...account, password_hash: passwordHash }] };
    }
    if (sql.startsWith('SELECT password_hash FROM users')) {
      return { rows: [{ password_hash: passwordHash }] };
    }
    if (sql.startsWith('SELECT id FROM users WHERE phone = $1')) return { rows: [] };
    if (sql.startsWith('SELECT id FROM users WHERE LOWER(email)')) return { rows: [] };
    if (sql.startsWith('SELECT last_sent_at >')) return { rows: [] };
    if (sql.startsWith('SELECT email FROM users')) return { rows: [{ email: account.email }] };
    if (sql.startsWith('SELECT id, current_email, pending_email')) {
      return { rows: challenge ? [{ ...challenge, expired: false }] : [] };
    }
    if (sql.startsWith('UPDATE users SET full_name')) {
      account.full_name = values[0];
      account.phone = values[1];
      return { rows: [{ id: account.id }] };
    }
    if (sql.startsWith('UPDATE users SET password_hash')) {
      passwordHash = values[0];
      return { rows: [] };
    }
    if (sql.startsWith('UPDATE users SET email')) {
      account.email = values[0];
      return { rows: [] };
    }
    if (sql.startsWith('DELETE FROM account_email_change_otp_challenges WHERE user_id')) {
      challenge = null;
      return { rows: [] };
    }
    if (sql.startsWith('DELETE FROM account_email_change_otp_challenges WHERE id =')) {
      challenge = null;
      return { rows: [] };
    }
    if (sql.includes('WHERE expires_at <= NOW()')) return { rows: [] };
    if (sql.startsWith('INSERT INTO account_email_change_otp_challenges')) {
      challenge = {
        id: 44,
        current_email: values[1],
        pending_email: values[2],
        otp_hash: values[3],
        otp_salt: values[4],
        failed_attempts: 0,
      };
      return { rows: [{ id: challenge.id }] };
    }
    if (sql.startsWith('UPDATE account_email_change_otp_challenges SET failed_attempts')) {
      challenge.failed_attempts = values[0];
      return { rows: [] };
    }
    if (sql.startsWith('DELETE FROM user_sessions')) {
      sessions.push(values);
      return { rows: [] };
    }
    if (sql.startsWith('INSERT INTO audit_logs')) {
      audits.push(values);
      return { rows: [] };
    }
    if (sql.startsWith('SAVEPOINT') || sql.startsWith('RELEASE SAVEPOINT')) return { rows: [] };
    throw new Error(`Unexpected SQL in platform account test: ${sql}`);
  };

  const database = {
    query,
    async inTransaction(work) {
      return work({ query });
    },
  };
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use((req, _res, next) => {
    req.platformUser = {
      id: account.id,
      role: platformRole,
      full_name: account.full_name,
      email: account.email,
      phone: account.phone,
      status: account.status,
      email_verified: true,
    };
    next();
  });
  app.locals.adminEmailChange = {
    emailConfigured: () => true,
    emailSender: async () => {},
    noticeSender: async () => {},
    otpGenerator: () => otpValue,
    otpHasher: async () => ({ hash: 'a'.repeat(128), salt: 'b'.repeat(32) }),
    otpVerifier: async (otp) => otp === otpValue,
  };
  app.use('/api/platform/account', createPostgresPlatformAccountRouter({ database }));
  app.post('/api/platform/account/verification/resend', (_req, res) => res.status(202).json({ sent: true }));
  app.use((_error, _req, res, _next) => res.status(500).json({ error: 'Request failed.' }));
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  });
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/platform/account`;
  const request = (path, options = {}) => fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      Cookie: `platform_session=${sessionToken}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });

  const profile = await request('/profile');
  assert.equal(profile.status, 200);
  assert.equal((await profile.json()).data.email, account.email);

  const missingSession = await request('/profile', { headers: { Cookie: '' } });
  assert.equal(missingSession.status, 401);

  const verificationResend = await request('/verification/resend', {
    method: 'POST',
    headers: { Cookie: '' },
  });
  assert.equal(verificationResend.status, 202);

  platformRole = 'visitor';
  const unauthorizedRole = await request('/profile');
  assert.equal(unauthorizedRole.status, 403);
  platformRole = 'customer';

  const updatedProfile = await request('/profile', {
    method: 'PATCH',
    body: JSON.stringify({ fullName: 'Updated Account', phone: '' }),
  });
  assert.equal(updatedProfile.status, 200);
  assert.equal(account.full_name, 'Updated Account');
  assert.ok(audits.some((entry) => entry[1] === 'platform.account_profile_updated'));

  const incorrectPassword = await request('/email-change', {
    method: 'POST',
    body: JSON.stringify({ email: 'new@example.test', currentPassword: 'wrong-password' }),
  });
  assert.equal(incorrectPassword.status, 400);
  assert.equal(challenge, null);

  const requestedEmail = await request('/email-change', {
    method: 'POST',
    body: JSON.stringify({ email: 'new@example.test', currentPassword: 'CurrentAccountPassword123!' }),
  });
  assert.equal(requestedEmail.status, 202);
  assert.equal(challenge.pending_email, 'new@example.test');

  const invalidOtp = await request('/email-change/verify', {
    method: 'POST',
    body: JSON.stringify({ otp: '000000' }),
  });
  assert.equal(invalidOtp.status, 400);
  assert.equal(challenge.failed_attempts, 1);

  const verifiedEmail = await request('/email-change/verify', {
    method: 'POST',
    body: JSON.stringify({ otp: otpValue }),
  });
  assert.equal(verifiedEmail.status, 200);
  assert.equal((await verifiedEmail.json()).data.email, 'new@example.test');
  assert.equal(account.email, 'new@example.test');
  assert.equal(challenge, null);
  assert.ok(audits.some((entry) => entry[1] === 'platform.account_email_changed'));
});
