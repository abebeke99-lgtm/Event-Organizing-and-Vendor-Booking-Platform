import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import { test } from 'node:test';
import {
  createPostgresEventGuestsRouter,
  createPublicGuestRsvpRouter,
} from '../src/routes/postgresEventGuests.js';

function createDatabase() {
  const event = {
    id: 12,
    organizer_id: 7,
    title: 'Integration Celebration',
    start_date: new Date(Date.now() + 24 * 60 * 60 * 1000),
    city: 'Addis Ababa',
    venue: 'Test Venue',
    status: 'draft',
  };
  const guests = [];
  const auditLogs = [];
  const history = [];
  const notifications = [];
  const notificationHistory = [];
  let nextId = 1;

  async function query(sql, values = []) {
    if (sql.includes('FROM events WHERE id = $1 AND organizer_id = $2')) {
      return { rows: Number(values[0]) === event.id && Number(values[1]) === event.organizer_id ? [event] : [] };
    }
    if (sql.startsWith('INSERT INTO event_guests')) {
      const guest = {
        id: nextId++,
        event_id: Number(values[0]),
        organizer_id: Number(values[1]),
        full_name: values[2],
        email: values[3],
        phone: values[4],
        invited_party_size: values[5],
        invitation_token_hash: values[6],
        invitation_expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        invitation_delivery_status: 'pending',
        invited_at: null,
        responded_at: null,
        attending_party_size: null,
        rsvp_status: 'invited',
        notes: values[8],
        dietary_requirements: values[9],
        created_at: new Date(),
        updated_at: new Date(),
        deleted_at: null,
      };
      guests.push(guest);
      return { rows: [guest] };
    }
    if (sql.startsWith('INSERT INTO audit_logs')) {
      auditLogs.push({ action: values[1], entity_id: values[2] });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("SET invitation_delivery_status = 'sent'")) {
      const guest = guests.find((row) => row.id === Number(values[0]));
      guest.invitation_delivery_status = 'sent';
      guest.invited_at = new Date();
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("SET invitation_delivery_status = 'failed'")) {
      const guest = guests.find((row) => row.id === Number(values[0]));
      guest.invitation_delivery_status = 'failed';
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('SELECT COUNT(*)::int AS total')) {
      const activeGuests = guests.filter((row) => row.event_id === Number(values[0]) && row.deleted_at === null);
      return { rows: [{
        total: activeGuests.length,
        invited: activeGuests.filter((row) => row.rsvp_status === 'invited').length,
        attending: activeGuests.filter((row) => row.rsvp_status === 'attending').length,
        declined: activeGuests.filter((row) => row.rsvp_status === 'declined').length,
        attendee_count: activeGuests.reduce((sum, row) => sum + (row.attending_party_size || 0), 0),
      }] };
    }
    if (sql.includes('FROM event_guests') && sql.includes('invitation_token_hash = $1')) {
      const guest = guests.find((row) => row.invitation_token_hash === values[0] && row.deleted_at === null);
      if (!guest) return { rows: [] };
      return { rows: [{
        id: guest.id,
        event_id: guest.event_id,
        organizer_id: guest.organizer_id,
        full_name: guest.full_name,
        rsvp_status: guest.rsvp_status,
        invited_party_size: guest.invited_party_size,
        event_title: event.title,
        full_name: guest.full_name,
        attending_party_size: guest.attending_party_size,
        event_title: event.title,
        start_date: event.start_date,
        city: event.city,
        venue: event.venue,
      }] };
    }
    if (sql.startsWith('UPDATE event_guests') && sql.includes('SET rsvp_status = $1')) {
      const guest = guests.find((row) => row.id === Number(values[2]));
      guest.rsvp_status = values[0];
      guest.attending_party_size = values[1];
      guest.responded_at = new Date();
      return { rows: [{ rsvp_status: guest.rsvp_status, attending_party_size: guest.attending_party_size }] };
    }
    if (sql.startsWith('INSERT INTO event_guest_rsvp_history')) {
      history.push(values);
      return { rows: [{ id: history.length }], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO notifications')) {
      notifications.push(values);
      return { rows: [{ id: notifications.length }], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO notification_history')) {
      notificationHistory.push(values);
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE event_guests SET deleted_at')) {
      const guest = guests.find((row) => row.id === Number(values[0])
        && row.event_id === Number(values[1]) && row.organizer_id === Number(values[2])
        && row.deleted_at === null);
      if (!guest) return { rows: [] };
      guest.deleted_at = new Date();
      return { rows: [{ id: guest.id }] };
    }
    if (sql.includes('FROM event_guests') && sql.includes('id = $1')) {
      const guest = guests.find((row) => row.id === Number(values[0])
        && row.organizer_id === Number(values[1]) && row.deleted_at === null);
      return { rows: guest ? [guest] : [] };
    }
    if (sql.includes('FROM event_guests') && sql.includes('event_id = $1')) {
      return { rows: guests.filter((row) => row.event_id === Number(values[0])
        && row.organizer_id === Number(values[1]) && row.deleted_at === null) };
    }
    throw new Error(`Unexpected SQL in guest route test: ${sql}`);
  }

  return {
    event,
    guests,
    auditLogs,
    history,
    notifications,
    notificationHistory,
    async query(...args) {
      return query(...args);
    },
    async inTransaction(work) {
      return work(this);
    },
  };
}

async function startServer(database, emailSender) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.platformUser = { id: Number(req.header('x-user-id') || 7), role: 'organizer' };
    req.requestId = '00000000-0000-4000-8000-000000000001';
    next();
  });
  app.use('/api/platform/event-planning',
    createPostgresEventGuestsRouter({ database, emailSender, frontendUrl: 'https://eventhub.test' }));
  app.use('/api/public', createPublicGuestRsvpRouter({ database }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}/api`,
    async close() {
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
    },
  };
}

test('guest invitations are owner-scoped, RSVP tokens are hashed, and attendance is bounded', async () => {
  const database = createDatabase();
  let invitationUrl;
  const server = await startServer(database, async ({ message }) => {
    invitationUrl = message.match(/https:\/\/eventhub\.test\/rsvp\/[a-f0-9]{64}/)?.[0];
  });

  try {
    const createResponse = await fetch(`${server.baseUrl}/platform/event-planning/events/12/guests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': '7' },
      body: JSON.stringify({
        fullName: 'Test Guest',
        email: 'guest@example.invalid',
        invitedPartySize: 2,
      }),
    });
    assert.equal(createResponse.status, 201);
    const created = await createResponse.json();
    assert.equal(created.data.invitationDeliveryStatus, 'sent');
    assert.ok(invitationUrl);
    const token = new URL(invitationUrl).pathname.split('/').pop();
    assert.notEqual(database.guests[0].invitation_token_hash, token);
    assert.equal(database.guests[0].invitation_token_hash,
      createHash('sha256').update(token).digest('hex'));
    assert.equal(database.auditLogs[0].action, 'event_guest.created');

    const unauthorizedList = await fetch(`${server.baseUrl}/platform/event-planning/events/12/guests`, {
      headers: { 'x-user-id': '88' },
    });
    assert.equal(unauthorizedList.status, 404);

    const invitationResponse = await fetch(`${server.baseUrl}/public/rsvp/${token}`);
    assert.equal(invitationResponse.status, 200);
    assert.equal((await invitationResponse.json()).data.guestName, 'Test Guest');

    const invalidRsvp = await fetch(`${server.baseUrl}/public/rsvp/${token}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'attending', attendingPartySize: 3 }),
    });
    assert.equal(invalidRsvp.status, 400);
    assert.equal(database.history.length, 0);

    const validRsvp = await fetch(`${server.baseUrl}/public/rsvp/${token}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'attending', attendingPartySize: 2 }),
    });
    assert.equal(validRsvp.status, 200);
    assert.deepEqual((await validRsvp.json()).data, { status: 'attending', attendingPartySize: 2 });
    assert.equal(database.history.length, 1);
    assert.equal(database.history[0][2], 'attending');
    assert.equal(database.notifications.length, 1);
    assert.match(database.notifications[0][2], /accepted \(2 attending\)/);
    assert.equal(database.notificationHistory.length, 1);
  } finally {
    await server.close();
  }
});

test('guest is persisted and delivery failure is explicitly returned when email is unavailable', async () => {
  const database = createDatabase();
  const server = await startServer(database, async () => {
    throw Object.assign(new Error('SMTP unavailable'), { code: 'ECONNECTION' });
  });

  try {
    const response = await fetch(`${server.baseUrl}/platform/event-planning/events/12/guests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'No Email Guest',
        email: 'no-email@example.invalid',
      }),
    });
    assert.equal(response.status, 201);
    const result = await response.json();
    assert.equal(result.data.invitationDeliveryStatus, 'failed');
    assert.match(result.warning, /could not be delivered/);
    assert.equal(database.guests.length, 1);
  } finally {
    await server.close();
  }
});
