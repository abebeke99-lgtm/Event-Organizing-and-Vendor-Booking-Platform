import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { hashToken } from '../src/lib/security.js';
import { loadNeonTestEnvironment } from '../src/lib/neonTestEnvironment.js';
import { createPostgresDatabase } from '../src/postgresDb.js';

const integrationEnabled = process.env.RUN_NEON_INTEGRATION === 'true';

test('Neon guest invitations and RSVP persist with owner isolation and history', {
  skip: integrationEnabled ? false : 'Set RUN_NEON_INTEGRATION=true to use backend/.env.neon-test.',
}, async () => {
  const environment = await loadNeonTestEnvironment();
  const database = createPostgresDatabase(environment);
  const suffix = randomUUID();
  const ownerEmail = `pg-event-guest-${suffix}@example.invalid`;
  const otherEmail = `pg-event-guest-other-${suffix}@example.invalid`;
  const ownerToken = randomBytes(32).toString('hex');
  const otherToken = randomBytes(32).toString('hex');
  const emails = [ownerEmail, otherEmail];
  const eventIds = [];
  let ownerId;
  let otherId;
  let eventId;
  let customerEventId;
  let server;
  let invitationUrl;

  async function cleanup() {
    await database.inTransaction(async (tx) => {
      const users = await tx.query('SELECT id FROM users WHERE email = ANY($1::varchar[])', [emails]);
      const ids = users.rows.map((row) => row.id);
      if (!ids.length) return;
      const notifications = await tx.query(
        `SELECT id FROM notifications
         WHERE user_id = ANY($1::bigint[]) AND idempotency_key LIKE 'event-guest-rsvp:%'`,
        [ids],
      );
      const notificationIds = notifications.rows.map((row) => row.id);
      if (notificationIds.length) {
        await tx.query('DELETE FROM notification_history WHERE notification_id = ANY($1::bigint[])', [notificationIds]);
        await tx.query('DELETE FROM notifications WHERE id = ANY($1::bigint[])', [notificationIds]);
      }
      await tx.query('DELETE FROM audit_logs WHERE actor_id = ANY($1::bigint[])', [ids]);
      await tx.query('DELETE FROM user_sessions WHERE user_id = ANY($1::bigint[])', [ids]);
      if (eventIds.length) await tx.query('DELETE FROM events WHERE id = ANY($1::bigint[])', [eventIds]);
      await tx.query('DELETE FROM user_roles WHERE user_id = ANY($1::bigint[])', [ids]);
      await tx.query('DELETE FROM users WHERE id = ANY($1::bigint[])', [ids]);
    });
  }

  try {
    const identity = await database.verifyRuntimeConnection();
    assert.match(identity.server_version, /^PostgreSQL 18\b/);
    assert.equal(identity.database_name, 'eventhub');
    const schema = await database.runtimeAdapter.query(
      `SELECT to_regclass('public.event_guests') AS guests,
              to_regclass('public.event_guest_rsvp_history') AS history`,
    );
    assert.ok(schema.rows[0].guests, 'guest migration must be applied to the isolated Neon test database');
    assert.ok(schema.rows[0].history, 'RSVP history migration must be applied to the isolated Neon test database');

    const roles = await database.runtimeAdapter.query(
      `SELECT LOWER(name) AS name, id FROM roles
       WHERE LOWER(name) IN ('provider', 'customer') AND is_active = TRUE AND is_admin = FALSE`,
    );
    const roleIds = new Map(roles.rows.map((row) => [row.name, row.id]));
    assert.ok(roleIds.has('provider'), 'an active Provider role must exist');
    assert.ok(roleIds.has('customer'), 'an active customer role must exist');
    const owner = await database.runtimeAdapter.query(
      `INSERT INTO users (full_name, email, password_hash, status, email_verified)
       VALUES ($1, $2, $3, 'active', TRUE) RETURNING id`,
      ['Neon Guest Test Owner', ownerEmail, 'integration-only-not-a-login-hash'],
    );
    ownerId = owner.rows[0].id;
    const other = await database.runtimeAdapter.query(
      `INSERT INTO users (full_name, email, password_hash, status, email_verified)
       VALUES ($1, $2, $3, 'active', TRUE) RETURNING id`,
      ['Neon Guest Test Other', otherEmail, 'integration-only-not-a-login-hash'],
    );
    otherId = other.rows[0].id;
    for (const [userId, role] of [[ownerId, 'provider'], [otherId, 'customer']]) {
      await database.runtimeAdapter.query(
        'INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)',
        [userId, roleIds.get(role)],
      );
    }
    await database.runtimeAdapter.query(
      `INSERT INTO user_sessions (token_hash, user_id, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '1 hour'), ($3, $4, NOW() + INTERVAL '1 hour')`,
      [hashToken(ownerToken), ownerId, hashToken(otherToken), otherId],
    );
    const event = await database.runtimeAdapter.query(
      `INSERT INTO events (organizer_id, title, event_type, city, start_date)
       VALUES ($1, $2, 'Integration', 'Addis Ababa', NOW() + INTERVAL '2 days')
       RETURNING id`,
      [ownerId, 'Neon Guest RSVP Integration'],
    );
    eventId = event.rows[0].id;
    eventIds.push(eventId);
    const customerEvent = await database.runtimeAdapter.query(
      `INSERT INTO events (organizer_id, title, event_type, city, start_date)
       VALUES ($1, $2, 'Integration', 'Addis Ababa', NOW() + INTERVAL '2 days')
       RETURNING id`,
      [otherId, 'Neon Customer Guest Integration'],
    );
    customerEventId = customerEvent.rows[0].id;
    eventIds.push(customerEventId);

    const app = createApp({
      database: database.runtimeAdapter,
      databaseDialect: 'postgres',
      guestInvitationFrontendUrl: 'https://eventhub.test',
      notificationEmailSender: async ({ message }) => {
        invitationUrl = message.match(/https:\/\/eventhub\.test\/rsvp\/[a-f0-9]{64}/)?.[0];
      },
    });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const baseUrl = `http://127.0.0.1:${server.address().port}/api`;
    const ownerHeaders = {
      Cookie: `platform_session=${ownerToken}`,
      'Content-Type': 'application/json',
    };

    const createResponse = await fetch(`${baseUrl}/platform/event-planning/events/${eventId}/guests`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        fullName: 'Neon RSVP Guest',
        email: `invitee-${suffix}@example.invalid`,
        invitedPartySize: 2,
      }),
    });
    assert.equal(createResponse.status, 201);
    assert.equal((await createResponse.json()).data.invitationDeliveryStatus, 'sent');
    assert.ok(invitationUrl);
    const token = new URL(invitationUrl).pathname.split('/').pop();

    const otherResponse = await fetch(`${baseUrl}/platform/event-planning/events/${eventId}/guests`, {
      headers: { Cookie: `platform_session=${otherToken}` },
    });
    assert.equal(otherResponse.status, 404);

    const customerEventResponse = await fetch(`${baseUrl}/customer/events`, {
      headers: { Cookie: `platform_session=${otherToken}` },
    });
    assert.equal(customerEventResponse.status, 200);
    const customerEvents = await customerEventResponse.json();
    assert.ok(JSON.stringify(customerEvents).includes('Neon Customer Guest Integration'));

    const customerGuestResponse = await fetch(
      `${baseUrl}/platform/event-planning/events/${customerEventId}/guests`,
      {
        method: 'POST',
        headers: {
          Cookie: `platform_session=${otherToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fullName: 'Neon Customer Guest',
          email: `customer-invitee-${suffix}@example.invalid`,
        }),
      },
    );
    assert.equal(customerGuestResponse.status, 201);
    assert.equal((await customerGuestResponse.json()).data.invitationDeliveryStatus, 'sent');

    const guest = await database.runtimeAdapter.query(
      `SELECT id, invitation_token_hash, rsvp_status
       FROM event_guests WHERE event_id = $1 AND email = $2 AND deleted_at IS NULL`,
      [eventId, `invitee-${suffix}@example.invalid`],
    );
    assert.equal(guest.rows.length, 1);
    assert.equal(guest.rows[0].invitation_token_hash, hashToken(token));
    assert.notEqual(guest.rows[0].invitation_token_hash, token);

    const publicResponse = await fetch(`${baseUrl}/public/rsvp/${token}`);
    assert.equal(publicResponse.status, 200);
    assert.equal((await publicResponse.json()).data.event.title, 'Neon Guest RSVP Integration');
    const rsvpResponse = await fetch(`${baseUrl}/public/rsvp/${token}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'attending', attendingPartySize: 2 }),
    });
    assert.equal(rsvpResponse.status, 200);
    const persistedRsvp = await database.runtimeAdapter.query(
      `SELECT g.rsvp_status, g.attending_party_size, COUNT(h.id)::int AS history_count
       FROM event_guests g
       LEFT JOIN event_guest_rsvp_history h ON h.event_guest_id = g.id
       WHERE g.id = $1
       GROUP BY g.id`,
      [guest.rows[0].id],
    );
    assert.equal(persistedRsvp.rows[0].rsvp_status, 'attending');
    assert.equal(Number(persistedRsvp.rows[0].attending_party_size), 2);
    assert.equal(persistedRsvp.rows[0].history_count, 1);
    const ownerNotification = await database.runtimeAdapter.query(
      `SELECT n.id, n.message, nh.actor_id
       FROM notifications n
       LEFT JOIN notification_history nh ON nh.notification_id = n.id
       WHERE n.user_id = $1 AND n.notification_type = 'event_guest_rsvp'
         AND n.related_entity_id = $2`,
      [ownerId, String(eventId)],
    );
    assert.equal(ownerNotification.rows.length, 1);
    assert.match(ownerNotification.rows[0].message, /accepted \(2 attending\)/);
    assert.equal(ownerNotification.rows[0].actor_id, null);

    const removalResponse = await fetch(
      `${baseUrl}/platform/event-planning/events/${eventId}/guests/${guest.rows[0].id}`,
      { method: 'DELETE', headers: ownerHeaders },
    );
    assert.equal(removalResponse.status, 204);
    const removed = await database.runtimeAdapter.query(
      'SELECT deleted_at FROM event_guests WHERE id = $1',
      [guest.rows[0].id],
    );
    assert.ok(removed.rows[0].deleted_at);
    const removedRsvpResponse = await fetch(`${baseUrl}/public/rsvp/${token}`);
    assert.equal(removedRsvpResponse.status, 404);
  } finally {
    if (server?.listening) {
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
    }
    try {
      await cleanup();
    } finally {
      await database.close();
    }
  }
});
