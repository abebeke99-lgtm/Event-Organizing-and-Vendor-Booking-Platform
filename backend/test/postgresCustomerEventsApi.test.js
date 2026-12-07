import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import test from 'node:test';
import { createPostgresCustomerEventsRouter } from '../src/routes/postgresCustomerEvents.js';

function createServer() {
  const statements = [];
  let eventStatus = 'draft';
  let bookingCount = 0;
  const database = {
    async query(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes('COUNT(*) FILTER')) {
        return { rows: [{ upcoming: 2, past: 1, drafts: 3, cancelled: 1 }] };
      }
      if (sql.includes('JOIN events e') && sql.includes('COUNT(*)::int AS total')) {
        return { rows: [{ total: bookingCount }] };
      }
      if (sql.includes('COUNT(*)::int AS total')) return { rows: [{ total: 4 }] };
      if (sql.includes('booking_count')) return { rows: [{ id: 8, title: 'Customer event', type: 'Wedding', status: 'draft', booking_count: 1 }] };
      if (sql.includes('SELECT e.id, e.title, e.event_type AS type')) {
        return values[1] === 999 ? { rows: [] } : {
          rows: [{
            id: 8,
            title: 'Customer event',
            type: 'Wedding',
            start_date: '2027-05-01T10:00:00.000Z',
            status: eventStatus,
            services_needed: ['Catering'],
          }],
        };
      }
      if (sql.includes('SELECT id, status, start_date, end_date FROM events')) {
        if (values[1] === 999) return { rows: [] };
        return { rows: [{ id: values[0], status: eventStatus, start_date: '2027-05-01T10:00:00.000Z', end_date: null }] };
      }
      if (sql.includes('SELECT id, status FROM events')) {
        if (values[1] === 999) return { rows: [] };
        return { rows: [{ id: values[0], status: eventStatus }] };
      }
      if (sql.includes('INSERT INTO events')) {
        return { rows: [{ id: 8, title: values[1], type: values[2], status: 'draft', services_needed: JSON.parse(values[12]) }] };
      }
      if (sql.includes('UPDATE events')) return { rows: [{ id: 8, title: 'Updated event', type: 'Wedding', status: 'draft' }] };
      if (sql.includes('INSERT INTO event_history')) return { rows: [{ id: 1 }] };
      if (sql.includes('FROM bookings b')) return { rows: [] };
      if (sql.includes('FROM payments p')) return { rows: [] };
      if (sql.includes('FROM event_vendor_tasks t')) return { rows: [] };
      if (sql.includes('event_entry.id')) return { rows: [] };
      throw new Error(`Unexpected customer event query: ${sql}`);
    },
    async inTransaction(action) {
      return action(this);
    },
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.cookies = { platform_session: 'test-session' };
    req.platformUser = {
      id: Number(req.get('x-customer-id') || 17),
      role: req.get('x-test-role') || 'customer',
      email_verified: true,
      permissions: req.get('x-no-permission') === 'true'
        ? []
        : ['events.view_own', 'events.create_own', 'events.manage_own'],
    };
    next();
  });
  app.use('/api/customer/events', createPostgresCustomerEventsRouter({ database }));
  app.use((error, _req, res, _next) => {
    res.status(error.status || 500).json({ error: error.message });
  });
  const server = app.listen(0, '127.0.0.1');
  return {
    server,
    statements,
    setEventStatus(value) { eventStatus = value; },
    setBookingCount(value) { bookingCount = value; },
  };
}

test('customer event listing is paginated, filtered, and scoped to the signed-in customer', async () => {
  const { server, statements } = createServer();
  await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/customer/events?status=upcoming&page=2&pageSize=3`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.counts, { upcoming: 2, past: 1, drafts: 3, cancelled: 1 });
    assert.deepEqual(body.pagination, { page: 2, pageSize: 3, total: 4, totalPages: 2 });
    assert.equal(body.data[0].bookingCount, 1);
    assert.deepEqual(statements[2].values, [17, 3, 3]);
    assert.match(statements[2].sql, /e\.organizer_id = \$1/);
    for (const { sql } of statements) assert.doesNotMatch(sql, /\?/);
  } finally {
    server.close();
  }
});

test('customer event listing applies safe defaults to empty pagination filters', async () => {
  const { server, statements } = createServer();
  await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/customer/events?status=&page=&pageSize=`);
    assert.equal(response.status, 200);
    assert.deepEqual(statements[2].values, [17, 50, 0]);
    assert.deepEqual((await response.json()).pagination, { page: 1, pageSize: 50, total: 4, totalPages: 1 });
  } finally {
    server.close();
  }
});

test('customer event details hide another customer event', async () => {
  const { server, statements } = createServer();
  await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/customer/events/8`, {
      headers: { 'x-customer-id': '999' },
    });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'Event not found.' });
    assert.deepEqual(statements[0].values, [8, 999]);
    assert.match(statements[0].sql, /e\.organizer_id = \$2/);
    assert.equal(statements.length, 1);
  } finally {
    server.close();
  }
});

test('customer event details return scoped bookings, payments, tasks, and timeline', async () => {
  const { server, statements } = createServer();
  await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/customer/events/8`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.data.event.id, 8);
    assert.deepEqual(body.data.event.servicesNeeded, ['Catering']);
    assert.deepEqual(body.data.bookings, []);
    assert.deepEqual(body.data.paymentSummary, []);
    assert.deepEqual(body.data.tasks, []);
    assert.deepEqual(body.data.timeline, []);
    for (const { sql, values } of statements.slice(1)) {
      assert.deepEqual(values, [8, 17]);
      assert.match(sql, /e\.organizer_id = \$2/);
    }
  } finally {
    server.close();
  }
});

test('customer event creation validates input and persists an owned draft with needed services', async () => {
  const { server, statements } = createServer();
  await once(server, 'listening');
  try {
    const root = `http://127.0.0.1:${server.address().port}/api/customer/events`;
    const invalid = await fetch(root, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'x' }),
    });
    assert.equal(invalid.status, 400);
    assert.equal(statements.length, 0);

    const response = await fetch(root, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Launch party',
        type: 'Business event',
        startDate: '2027-05-01T10:00',
        city: 'Addis Ababa',
        servicesNeeded: ['Catering'],
      }),
    });
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.data.title, 'Launch party');
    assert.deepEqual(body.data.servicesNeeded, ['Catering']);
    assert.equal(statements[0].values[0], 17);
    assert.match(statements[0].sql, /RETURNING/);
    assert.match(statements[0].sql, /\$1/);
  } finally {
    server.close();
  }
});

test('customer event edits and cancellation enforce status and active-booking rules', async () => {
  const { server, statements, setEventStatus, setBookingCount } = createServer();
  await once(server, 'listening');
  try {
    const root = `http://127.0.0.1:${server.address().port}/api/customer/events/8`;
    setEventStatus('active');
    const edit = await fetch(root, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'New title' }),
    });
    assert.equal(edit.status, 409);
    assert.equal(statements.filter(({ sql }) => sql.includes('UPDATE events')).length, 0);

    setEventStatus('draft');
    setBookingCount(1);
    const cancel = await fetch(`${root}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Venue is unavailable.' }),
    });
    assert.equal(cancel.status, 409);
    const bookingQuery = statements.find(({ sql }) => sql.includes('JOIN events e') && sql.includes('COUNT(*)::int AS total'));
    assert.deepEqual(bookingQuery.values, [8, 17]);
    assert.match(bookingQuery.sql, /e\.organizer_id = \$2/);
  } finally {
    server.close();
  }
});

test('customer event edit and cancellation persist only for the current owner', async () => {
  const { server, statements, setEventStatus } = createServer();
  await once(server, 'listening');
  try {
    const root = `http://127.0.0.1:${server.address().port}/api/customer/events/8`;
    const edited = await fetch(root, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Updated party' }),
    });
    assert.equal(edited.status, 200);
    assert.equal((await edited.json()).data.title, 'Updated event');
    const updateQuery = statements.find(({ sql }) => sql.includes('UPDATE events'));
    assert.match(updateQuery.sql, /WHERE id = \$\d+ AND organizer_id = \$\d+/);
    assert.deepEqual(statements[0].values, [8, 17]);

    statements.length = 0;
    setEventStatus('draft');
    const cancelled = await fetch(`${root}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Venue unavailable' }),
    });
    assert.equal(cancelled.status, 200);
    assert.deepEqual((await cancelled.json()).data, { id: 8, status: 'cancelled' });
    assert.match(statements.find(({ sql }) => sql.includes('UPDATE events')).sql, /organizer_id = \$2/);
  } finally {
    server.close();
  }
});

test('customer event endpoint denies requests without the own-event permission', async () => {
  const { server, statements } = createServer();
  await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/customer/events`, {
      headers: { 'x-no-permission': 'true' },
    });
    assert.equal(response.status, 403);
    assert.equal(statements.length, 0);
  } finally {
    server.close();
  }
});
