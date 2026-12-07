import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import test from 'node:test';
import { createPostgresProviderEventsRouter } from '../src/routes/postgresProviderEvents.js';

function providerEventRow(overrides = {}) {
  return {
    id: 8,
    title: 'Wedding Celebration',
    event_type: 'Wedding',
    description: 'An evening celebration',
    city: 'Addis Ababa',
    venue: 'Grand Hall',
    start_date: '2027-12-28T15:00:00.000Z',
    end_date: '2027-12-28T20:00:00.000Z',
    guest_count: 145,
    capacity: 200,
    budget: 50000,
    ticket_price: 500,
    currency: 'ETB',
    cover_image_url: '',
    gallery_images: [],
    status: 'draft',
    published_at: null,
    created_at: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

function createServer() {
  const statements = [];
  let eventStatus = 'draft';
  const database = {
    async query(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes('COUNT(*) FILTER')) {
        return { rows: [{ upcoming: 2, ongoing: 1, completed: 3, drafts: 4, cancelled: 1 }] };
      }
      if (sql.includes('SELECT DISTINCT e.event_type')) return { rows: [{ event_type: 'Wedding' }] };
      if (sql.includes('SELECT COUNT(*)::int AS total FROM events')) return { rows: [{ total: 4 }] };
      if (sql.includes('booking_count') && sql.includes('WHERE e.id = $1 AND e.organizer_id = $2')) {
        return values[1] === 999 ? { rows: [] } : { rows: [providerEventRow({ booking_count: 2, booked_count: 7 })] };
      }
      if (sql.includes('booking_count')) return { rows: [providerEventRow({ booking_count: 2, booked_count: 7 })] };
      if (sql.includes('SELECT e.id') && sql.includes('FROM events e')) {
        return values[1] === 999 ? { rows: [] } : { rows: [providerEventRow({ status: eventStatus })] };
      }
      if (sql.includes('SELECT id, status, start_date, end_date FROM events')) {
        return values[1] === 999 ? { rows: [] } : {
          rows: [{ id: values[0], status: eventStatus, start_date: '2027-12-28T15:00:00.000Z', end_date: null }],
        };
      }
      if (sql.includes('SELECT id, status, start_date FROM events')) {
        return values[1] === 999 ? { rows: [] } : {
          rows: [{ id: values[0], status: eventStatus, start_date: '2027-12-28T15:00:00.000Z' }],
        };
      }
      if (sql.includes('SELECT id, title, status FROM events')) {
        return values[1] === 999 ? { rows: [] } : { rows: [{ id: 8, title: 'Wedding Celebration', status: eventStatus }] };
      }
      if (sql.includes('SELECT id FROM events')) return { rows: [{ id: values[0] }] };
      if (sql.includes('SELECT em.id')) return { rows: [{ id: values[0] }] };
      if (sql.includes('SELECT em.object_key')) return { rows: [{ object_key: 'event-media/8/image.jpg' }] };
      if (sql.includes('SELECT DISTINCT tb.customer_id')) return { rows: [{ customer_id: 21 }, { customer_id: 22 }] };
      if (sql.includes('INSERT INTO events')) return { rows: [providerEventRow({ id: 33, title: values[1] })] };
      if (sql.includes('UPDATE events') && sql.includes('RETURNING')) return { rows: [providerEventRow({ title: 'Updated event' })] };
      if (sql.includes('UPDATE events')) return { rows: [] };
      if (sql.includes('INSERT INTO event_history')) return { rows: [{ id: 1 }] };
      if (sql.includes('INSERT INTO event_media')) return { rows: [{ id: 44 }] };
      if (sql.includes('INSERT INTO notifications')) return { rows: [{ id: 90 }] };
      if (sql.includes('INSERT INTO notification_history')) return { rows: [{ id: 91 }] };
      if (sql.includes('FROM event_ticket_bookings tb') && sql.includes('attendee_name')) return { rows: [] };
      if (sql.includes('FROM event_ticket_bookings tb') && sql.includes('pending_orders')) {
        return { rows: [{ total: 0, paid_orders: 0, pending_orders: 0 }] };
      }
      if (sql.includes('FROM event_history h')) return { rows: [] };
      throw new Error(`Unexpected provider event query: ${sql}`);
    },
    async inTransaction(action) {
      return action(this);
    },
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.platformUser = {
      id: Number(req.get('x-provider-id') || 17),
      role: req.get('x-test-role') || 'provider',
      is_organizer: true,
      permissions: req.get('x-no-permission') === 'true'
        ? []
        : ['events.view_own', 'events.create', 'events.manage_own', 'events.publish', 'events.unpublish'],
    };
    next();
  });
  app.use('/api/provider/events', createPostgresProviderEventsRouter({ database }));
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));
  const server = app.listen(0, '127.0.0.1');
  return { server, statements, setEventStatus(value) { eventStatus = value; } };
}

async function withServer(run) {
  const harness = createServer();
  await once(harness.server, 'listening');
  try {
    await run(`http://127.0.0.1:${harness.server.address().port}/api/provider/events`, harness);
  } finally {
    harness.server.close();
  }
}

function localDateTime(daysFromNow) {
  const date = new Date(Date.now() + daysFromNow * 86400000);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

test('provider event listing applies filters, pagination, counts, and organizer ownership', async () => {
  await withServer(async (root, { statements }) => {
    const response = await fetch(`${root}?status=upcoming&search=wedding&category=Wedding&from=2027-12-01&to=2027-12-31&page=2&pageSize=5`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.counts, { upcoming: 2, ongoing: 1, completed: 3, drafts: 4, cancelled: 1 });
    assert.equal(body.data[0].bookedCount, 7);
    assert.deepEqual(body.pagination, { page: 2, pageSize: 5, total: 4, totalPages: 1 });
    const list = statements.find(({ sql }) => sql.includes('booking_count'));
    assert.deepEqual(list.values, [17, '%wedding%', 'Wedding', '2027-12-01', '2027-12-31', 5, 5]);
    assert.match(list.sql, /e\.organizer_id = \$1/);
    for (const { sql } of statements) assert.doesNotMatch(sql, /\?/);
  });
});

test('provider event listing rejects malformed date filters and missing permissions', async () => {
  await withServer(async (root, { statements }) => {
    const invalid = await fetch(`${root}?from=2026-02-31`);
    assert.equal(invalid.status, 400);
    assert.equal(statements.length, 0);

    const denied = await fetch(root, { headers: { 'x-no-permission': 'true' } });
    assert.equal(denied.status, 403);
    assert.equal(statements.length, 0);
  });
});

test('provider can create future-dated draft events, while past starts are rejected', async () => {
  await withServer(async (root, { statements }) => {
    const payload = {
      title: 'Spring Wedding',
      type: 'Wedding',
      startDate: localDateTime(10),
      city: 'Addis Ababa',
      capacity: 200,
      ticketPrice: 500,
    };
    const past = await fetch(root, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, startDate: '2020-01-01T10:00' }),
    });
    assert.equal(past.status, 400);
    assert.equal(statements.length, 0);

    const created = await fetch(root, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(created.status, 201);
    const body = await created.json();
    assert.equal(body.data.id, 33);
    const insert = statements.find(({ sql }) => sql.includes('INSERT INTO events'));
    assert.match(insert.sql, /ticket_price/);
    assert.equal(insert.values[0], 17);
  });
});

test('provider cannot read an event owned by another organizer', async () => {
  await withServer(async (root, { statements }) => {
    const response = await fetch(`${root}/8`, { headers: { 'x-provider-id': '999' } });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'Event not found.' });
    assert.deepEqual(statements[0].values, [8, 999]);
    assert.match(statements[0].sql, /e\.organizer_id = \$2/);
    assert.equal(statements.length, 1);
  });
});

test('provider event details return attendee, revenue, and history data only for owned events', async () => {
  await withServer(async (root, { statements }) => {
    const response = await fetch(`${root}/8`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.data.event.ticketPrice, 500);
    assert.deepEqual(body.data.attendees, []);
    assert.equal(body.data.revenue.currency, 'ETB');
    assert.deepEqual(body.data.history, []);
    for (const { sql, values } of statements.slice(0, 4)) {
      assert.deepEqual(values, [8, 17]);
      assert.match(sql, /organizer_id = \$2/);
    }
  });
});

test('provider cannot attach another organizer event image during an edit', async () => {
  await withServer(async (root, { statements }) => {
    const response = await fetch(`${root}/8`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coverImageUrl: '/api/platform/events/999/media/2' }),
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'An event image does not belong to this event.' });
    assert.equal(statements.some(({ sql }) => sql.includes('UPDATE events SET')), false);
  });
});

test('provider edits and publishes only owned events with valid state and history', async () => {
  await withServer(async (root, { statements, setEventStatus }) => {
    const updated = await fetch(`${root}/8`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Updated event' }),
    });
    assert.equal(updated.status, 200);
    assert.equal((await updated.json()).data.title, 'Updated event');
    assert.match(statements.find(({ sql }) => sql.includes('UPDATE events SET')).sql, /WHERE id = \$2 AND organizer_id = \$3/);

    setEventStatus('active');
    const publish = await fetch(`${root}/8/publish`, { method: 'POST' });
    assert.equal(publish.status, 409);
  });
});

test('event cancellation records a reason and notifies the event ticket customers', async () => {
  await withServer(async (root, { statements }) => {
    const response = await fetch(`${root}/8/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Venue unavailable' }),
    });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.equal(statements.filter(({ sql }) => sql.includes('INSERT INTO notifications')).length, 2);
    assert.equal(statements.filter(({ sql }) => sql.includes('INSERT INTO notification_history')).length, 2);
    const cancelHistory = statements.find(({ sql }) => sql.includes('event.cancelled'));
    assert.equal(cancelHistory.values[3], 'Venue unavailable');
    assert.match(statements.find(({ sql }) => sql.includes('UPDATE events SET status')).sql, /organizer_id = \$2/);
  });
});
