import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { once } from 'node:events';
import { createPostgresAdminRouter } from '../src/routes/postgresAdmin.js';

test('PostgreSQL Admin password reset is permission-checked, rate-limited per user, and sends no OTP in the response', async () => {
  const statements = [];
  let permissions = [];
  let emailConfigured = false;
  let targetUser = { id: 42, full_name: 'Test User', email: 'user@example.test' };
  let cooldownActive = false;
  let deliveredMessage;

  const database = {
    async query(sql, values = []) {
      statements.push({ sql, values });
      return { rows: [] };
    },
    async inTransaction(work) {
      return work({
        async query(sql, values = []) {
          statements.push({ sql, values });
          if (sql.includes('FROM users') && sql.includes('FOR UPDATE')) {
            return { rows: targetUser ? [targetUser] : [] };
          }
          if (sql.includes('last_sent_at > NOW()')) {
            return { rows: [{ cooldown_active: cooldownActive }] };
          }
          return { rows: [], rowCount: 1 };
        },
      });
    },
  };
  const app = express();
  app.use(express.json());
  app.use('/api/admin', (req, _res, next) => {
    req.admin = { id: 1 };
    req.user = { id: 1, permissions };
    next();
  }, createPostgresAdminRouter({ database }));
  app.locals.passwordReset = {
    emailConfigured: () => emailConfigured,
    otpGenerator: () => '123456',
    otpHasher: async () => ({ hash: 'a'.repeat(128), salt: 'b'.repeat(32) }),
    emailSender: async (message) => { deliveredMessage = message; },
  };

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const request = (id = 42, body = {}) => fetch(
    `http://127.0.0.1:${server.address().port}/api/admin/users/${id}/password-reset`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );

  try {
    assert.equal((await request()).status, 403);

    permissions = ['users.edit'];
    assert.equal((await request(42, { unexpected: true })).status, 400);

    assert.equal((await request()).status, 503);

    emailConfigured = true;
    targetUser = null;
    assert.equal((await request()).status, 404);

    targetUser = { id: 42, full_name: 'Test User', email: 'user@example.test' };
    cooldownActive = true;
    assert.equal((await request()).status, 409);

    cooldownActive = false;
    const response = await request();
    assert.equal(response.status, 202);
    const body = await response.json();
    assert.deepEqual(body, {
      message: 'A password reset verification code was sent to the user.',
    });
    assert.equal(JSON.stringify(body).includes('123456'), false);

    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(deliveredMessage, {
      email: 'user@example.test',
      name: 'Test User',
      otp: '123456',
    });

    const insert = statements.find(({ sql }) => sql.includes('INSERT INTO password_reset_otp_challenges'));
    assert.deepEqual(insert.values, [42, 'a'.repeat(128), 'b'.repeat(32)]);
    assert.ok(statements.some(({ sql, values }) => (
      sql.includes('DELETE FROM password_reset_tokens WHERE user_id = $1')
      && values[0] === 42
    )));
    assert.ok(statements.some(({ sql }) => sql.includes('INSERT INTO audit_logs')));
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
});
