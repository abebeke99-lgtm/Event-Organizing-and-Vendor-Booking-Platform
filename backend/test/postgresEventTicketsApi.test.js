import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import test from 'node:test';
import { createPostgresEventTicketsRouter } from '../src/routes/postgresEventTickets.js';

function createServer({ price = 0 } = {}) {
  const statements = [];
  let insertedBooking = null;
  const database = {
    async query(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes('starting_price') && sql.includes('organizer_name')) {
        return { rows: [{
          id: 8,
          title: 'Public event',
          event_type: 'Conference',
          description: 'Public event details',
          city: 'Addis Ababa',
          venue: 'Main Hall',
          start_date: '2099-12-01T10:00:00.000Z',
          end_date: '2099-12-01T12:00:00.000Z',
          status: 'active',
          organizer_name: 'Event organizer',
          starting_price: price,
          available_quantity: 18,
          free_available_quantity: 4,
          gallery_images: [],
        }] };
      }
      if (sql.includes('FROM event_ticket_types tt') && sql.includes('available_quantity')) {
        return { rows: [{
          id: 4,
          name: 'General Admission',
          description: '',
          price,
          capacity: 20,
          sold_quantity: 2,
          available_quantity: 18,
          sales_start: null,
          sales_end: null,
        }] };
      }
      if (sql.includes('SELECT id FROM events')) return { rows: [{ id: values[0] }] };
      if (sql.includes('SELECT id, customer_id FROM event_ticket_bookings')) return { rows: [] };
      if (sql.includes('SELECT id, status, start_date, capacity')) {
        return { rows: [{ id: 8, status: 'active', start_date: '2099-12-01T10:00:00.000Z', capacity: 20 }] };
      }
      if (sql.includes('SELECT id, name, price, capacity, sold_quantity')) {
        return { rows: [{ id: 4, name: 'General Admission', price, capacity: 20, sold_quantity: 2 }] };
      }
      if (sql.includes('SELECT COALESCE(SUM(quantity), 0)::int AS quantity')) {
        return { rows: [{ quantity: 0 }] };
      }
      if (sql.includes('COALESCE(SUM(tt.sold_quantity)')) return { rows: [{ sold: 2, reserved: 0 }] };
      if (sql.includes('SELECT id FROM event_ticket_bookings')) return { rows: [] };
      if (sql.includes('INSERT INTO event_ticket_bookings')) {
        insertedBooking = {
          id: 33,
          booking_reference: 'EVT-AB12CD',
          quantity: values[5],
          unit_price: values[6],
          total_amount: values[7],
          payment_status: values[8],
          booking_status: values[9],
          event_id: values[2],
          event_title: 'Public event',
          start_date: '2099-12-01T10:00:00.000Z',
          city: 'Addis Ababa',
          venue: 'Main Hall',
          ticket_name: 'General Admission',
          created_at: '2099-11-01T10:00:00.000Z',
        };
        return { rows: [{ id: insertedBooking.id }] };
      }
      if (sql.includes('UPDATE event_ticket_types')) return { rows: [{ id: 4 }] };
      if (sql.includes('WHERE b.id = $1 AND b.customer_id = $2')) {
        return { rows: insertedBooking ? [insertedBooking] : [] };
      }
      throw new Error(`Unexpected event ticket query: ${sql}`);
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
    };
    next();
  });
  app.use('/api/platform', createPostgresEventTicketsRouter({ database }));
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));
  const server = app.listen(0, '127.0.0.1');
  return { server, statements };
}

async function withServer(run, options) {
  const harness = createServer(options);
  await once(harness.server, 'listening');
  try {
    await run(`http://127.0.0.1:${harness.server.address().port}/api/platform`, harness);
  } finally {
    await new Promise((resolve, reject) => {
      harness.server.close((error) => error ? reject(error) : resolve());
      harness.server.closeAllConnections();
    });
  }
}

test('public event detail and ticket inventory expose only active ticket types', async () => {
  await withServer(async (root, { statements }) => {
    const event = await fetch(`${root}/events/8`);
    assert.equal(event.status, 200);
    const eventBody = await event.json();
    assert.equal(eventBody.data.title, 'Public event');
    assert.equal(eventBody.data.availableQuantity, 18);

    const tickets = await fetch(`${root}/events/8/tickets`);
    assert.equal(tickets.status, 200);
    assert.equal((await tickets.json()).data[0].availableQuantity, 18);
    assert.ok(statements.every(({ sql }) => !sql.includes('?')));
  });
});

test('free event ticket booking confirms registration and prevents non-customer bookings', async () => {
  await withServer(async (root, { statements }) => {
    const denied = await fetch(`${root}/ticket-bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-role': 'provider' },
      body: JSON.stringify({ eventId: 8, ticketTypeId: 4, quantity: 2 }),
    });
    assert.equal(denied.status, 403);

    const response = await fetch(`${root}/ticket-bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId: 8, ticketTypeId: 4, quantity: 2 }),
    });
    assert.equal(response.status, 201);
    const booking = (await response.json()).data;
    assert.equal(booking.bookingStatus, 'confirmed');
    assert.equal(booking.paymentStatus, 'paid');
    assert.equal(booking.totalAmount, 0);
    assert.deepEqual(statements.find(({ sql }) => sql.includes('INSERT INTO event_ticket_bookings')).values.slice(8), ['paid', 'confirmed']);
  });
});

test('paid event reservations remain pending payment and are not represented as confirmed attendance', async () => {
  await withServer(async (root, { statements }) => {
    const response = await fetch(`${root}/ticket-bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId: 8, ticketTypeId: 4, quantity: 1 }),
    });
    assert.equal(response.status, 201);
    const booking = (await response.json()).data;
    assert.equal(booking.bookingStatus, 'pending_payment');
    assert.equal(booking.paymentStatus, 'pending');
    assert.equal(booking.totalAmount, 100);
    assert.equal(statements.find(({ sql }) => sql.includes('INSERT INTO event_ticket_bookings')).values[9], 'pending_payment');
  }, { price: 100 });
});

