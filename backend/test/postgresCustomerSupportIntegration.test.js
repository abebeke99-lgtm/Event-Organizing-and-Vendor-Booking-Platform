import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { hashToken } from '../src/lib/security.js';
import { loadNeonTestEnvironment } from '../src/lib/neonTestEnvironment.js';
import { createPostgresDatabase } from '../src/postgresDb.js';

const integrationEnabled = process.env.RUN_NEON_INTEGRATION === 'true';

test('Neon customer support FAQs and ticket list use migrated schema and customer permissions', {
  skip: integrationEnabled ? false : 'Set RUN_NEON_INTEGRATION=true to use backend/.env.neon-test.',
  timeout: 120000,
}, async () => {
  const environment = await loadNeonTestEnvironment();
  const database = createPostgresDatabase(environment);
  const token = randomUUID() + randomUUID();
  const email = `pg-customer-support-${randomUUID()}@example.invalid`;
  const userIds = [];
  let server;

  try {
    const roles = await database.runtimeAdapter.query(
      `SELECT id FROM roles
       WHERE LOWER(name) = 'customer' AND is_active = TRUE LIMIT 1`,
    );
    assert.ok(roles.rows[0], 'an active Customer role must exist');
    const user = await database.runtimeAdapter.query(
      `INSERT INTO users (full_name, email, password_hash, email_verified)
       VALUES ('Neon support test customer', $1, $2, TRUE)
       RETURNING id`,
      [email, 'integration-only-not-a-password'],
    );
    const userId = user.rows[0].id;
    userIds.push(userId);
    await database.runtimeAdapter.query(
      'INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)',
      [userId, roles.rows[0].id],
    );
    await database.runtimeAdapter.query(
      `INSERT INTO user_sessions (token_hash, user_id, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '1 hour')`,
      [hashToken(token), userId],
    );

    const app = createApp({ database: database.runtimeAdapter, databaseDialect: 'postgres' });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const request = (path) => fetch(`${baseUrl}${path}`, {
      headers: { Cookie: `platform_session=${token}` },
      signal: AbortSignal.timeout(8000),
    });

    const faqResponse = await request('/api/customer/support/faqs');
    const faqBody = await faqResponse.json();
    assert.equal(faqResponse.status, 200, JSON.stringify(faqBody));
    assert.deepEqual(
      new Set(faqBody.data.map((faq) => faq.category)),
      new Set(['Bookings', 'Payments', 'Account', 'Events']),
    );

    const ticketResponse = await request('/api/customer/support/tickets');
    const ticketBody = await ticketResponse.json();
    assert.equal(ticketResponse.status, 200, JSON.stringify(ticketBody));
    assert.deepEqual(ticketBody.data, []);
    assert.deepEqual(ticketBody.counts, { open: 0, in_progress: 0, resolved: 0, closed: 0 });
    assert.equal((await request('/api/customer/support/tickets/999999999')).status, 404);
  } finally {
    try {
      if (server) {
        await new Promise((resolve, reject) => {
          server.close((error) => error ? reject(error) : resolve());
          server.closeAllConnections();
        });
      }
    } finally {
      try {
        if (userIds.length) {
          await database.runtimeAdapter.query('DELETE FROM user_sessions WHERE user_id = ANY($1::bigint[])', [userIds]);
          await database.runtimeAdapter.query('DELETE FROM user_roles WHERE user_id = ANY($1::bigint[])', [userIds]);
          await database.runtimeAdapter.query('DELETE FROM users WHERE id = ANY($1::bigint[])', [userIds]);
        }
      } finally {
        await database.close();
      }
    }
  }
});
