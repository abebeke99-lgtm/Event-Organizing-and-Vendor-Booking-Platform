import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import test from 'node:test';
import { createPostgresProviderBookingsRouter } from '../src/routes/postgresProviderBookings.js';

function createServer({ bookingExists = true, bookingConflict = false } = {}) {
  const statements = [];
  const providerId = 41;
  const booking = {
    id: '90',
    vendor_id: '13',
    service_id: '17',
    service_description: 'Wedding flowers',
    quoted_amount: '2500.00',
    currency: 'ETB',
    status: 'requested',
    scheduled_date: '2027-01-20T12:00:00.000Z',
    moderation_reason: null,
    created_at: '2026-12-01T10:00:00.000Z',
    start_date: '2027-01-20T12:00:00.000Z',
    event_title: 'Wedding',
    city: 'Addis Ababa',
    venue: 'City Hall',
    notes: 'Outdoor ceremony',
    organizer_id: '22',
    customer_name: 'Customer One',
    customer_email: 'customer@example.test',
    customer_phone: '+251900000000',
    vendor_user_id: String(providerId),
    vendor_verification_status: 'verified',
  };
  const database = {
    dialect: 'postgres',
    async query(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes('FROM system_settings')) return { rows: [{ setting_key: 'booking_confirmation_workflow', setting_value: 'vendor_acceptance' }] };
      if (sql.includes('AS new_requests')) return { rows: [{ new_requests: 1, confirmed: 2, completed: 3, cancelled: 1 }] };
      if (sql.includes('AS total')) return { rows: [{ total: 1 }] };
      if (sql.includes('SELECT b.id FROM bookings b')) return { rows: bookingConflict ? [{ id: '98' }] : [] };
      if (sql.includes('COALESCE(b.scheduled_date::date, e.start_date::date)')) {
        return { rows: [{ id: '90', available_date: '2027-01-20', event_title: 'Wedding', service_title: 'Florist', status: 'accepted' }] };
      }
      if (sql.includes('COALESCE(s.title, b.service_description) AS service_title')) {
        return { rows: [{ ...booking, payment_status: 'pending', service_title: 'Florist' }] };
      }
      if (sql.includes('FROM services s') && sql.includes('ORDER BY s.title')) return { rows: [{ id: '17', title: 'Florist' }] };
      if (sql.includes('FROM vendor_availability va')) return { rows: [{ available_date: '2027-01-22', status: 'blocked', note: 'Provider unavailable' }] };
      if (sql.includes('WHERE b.id = $1 AND vp.user_id = $2')) return { rows: bookingExists ? [booking] : [] };
      if (sql.includes('SELECT title FROM services')) return { rows: [{ title: 'Florist' }] };
      if (sql.includes('FROM payments WHERE booking_id')) return { rows: [{ id: '700', amount: '2500', currency: 'ETB', provider: 'Chapa', provider_reference: 'TX-700', payment_method: 'Telebirr', status: 'paid', created_at: '2026-12-03T10:00:00.000Z', verified_at: '2026-12-03T10:00:00.000Z' }] };
      if (sql.includes('FROM booking_history WHERE booking_id')) return { rows: [{ action: 'status_changed', from_status: 'requested', to_status: 'accepted', reason: '', details: {}, created_at: '2026-12-02T10:00:00.000Z' }] };
      if (sql.includes('SELECT id FROM vendor_profiles')) return { rows: [{ id: '13' }] };
      if (sql.includes('SELECT status, note FROM vendor_availability')) return { rows: [] };
      if (sql.includes('RETURNING id') && sql.includes('INSERT INTO notifications')) return { rows: [{ id: '801' }] };
      if (sql.includes('UPDATE bookings SET status')) return { rows: [] };
      if (sql.includes('INSERT INTO vendor_availability')) return { rows: [] };
      if (sql.includes('INSERT INTO booking_history')) return { rows: [] };
      if (sql.includes('INSERT INTO notification_history')) return { rows: [] };
      throw new Error(`Unexpected booking query: ${sql}`);
    },
    async inTransaction(callback) {
      return callback(this);
    },
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.platformUser = { id: providerId, role: 'provider', permissions: ['bookings.view_own', 'bookings.manage_status'] };
    next();
  });
  app.use('/api/provider/bookings', createPostgresProviderBookingsRouter({ database }));
  const server = app.listen(0, '127.0.0.1');
  return { server, statements };
}

test('provider booking list returns own records and builds all filter queries with PostgreSQL placeholders', async () => {
  const { server, statements } = createServer();
  await once(server, 'listening');
  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/provider/bookings?status=confirmed&search=BK-000090&serviceId=17&paymentStatus=paid&page=2&pageSize=5&sort=amount&order=desc`,
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.data.bookings[0].reference, 'BK-000090');
    assert.equal(body.data.bookings[0].paymentStatus, 'pending');
    assert.equal(body.data.stats.confirmed, 2);
    assert.deepEqual(body.data.calendar[0], {
      date: '2027-01-20',
      status: 'booked',
      bookings: [{ id: 90, reference: 'BK-000090', event: 'Wedding', service: 'Florist' }],
    });
    const listQuery = statements.find(({ sql }) => sql.includes('COALESCE(s.title, b.service_description) AS service_title'));
    assert.ok(listQuery);
    assert.match(listQuery.sql, /vp\.user_id = \$1/);
    assert.match(listQuery.sql, /'BK-' \|\| LPAD\(b\.id::text, 6, '0'\)/);
    assert.deepEqual(listQuery.values.slice(0, 4), [41, ['accepted', 'confirmed', 'in_progress'], '%BK-000090%', 17]);
    assert.doesNotMatch(listQuery.sql, /\?/);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
});

test('provider booking router mounts without a transaction adapter for read-only app routes', () => {
  const router = createPostgresProviderBookingsRouter({
    database: { dialect: 'postgres', async query() { return { rows: [] }; } },
  });
  assert.ok(router);
});

test('provider booking details are scoped and include customer, payment, and timeline information', async () => {
  const { server, statements } = createServer();
  await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/provider/bookings/90`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.data.customerEmail, 'customer@example.test');
    assert.equal(body.data.payment.reference, 'TX-700');
    assert.equal(body.data.timeline[1].label, 'Accepted');
    assert.ok(statements.every(({ sql }) => !sql.includes('?')));
    assert.deepEqual(statements[0].values, [90, 41]);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
});

test('provider booking actions require a reason and use transactional ownership checks', async () => {
  const { server, statements } = createServer();
  await once(server, 'listening');
  try {
    const invalid = await fetch(`http://127.0.0.1:${server.address().port}/api/provider/bookings/90/decline`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reason: 'No' }),
    });
    assert.equal(invalid.status, 400);
    assert.equal(statements.length, 0);

    const accepted = await fetch(`http://127.0.0.1:${server.address().port}/api/provider/bookings/90/accept`, { method: 'POST' });
    assert.equal(accepted.status, 200);
    assert.equal((await accepted.json()).data.status, 'accepted');
    const ownershipQuery = statements.find(({ sql }) => sql.includes('WHERE b.id = $1 AND vp.user_id = $2'));
    assert.deepEqual(ownershipQuery.values, [90, 41]);
    assert.ok(statements.some(({ sql }) => sql.includes('INSERT INTO booking_history')));
    assert.ok(statements.some(({ sql }) => sql.includes('INSERT INTO notifications')));
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
});

test('provider cannot access another provider booking', async () => {
  const { server, statements } = createServer({ bookingExists: false });
  await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/provider/bookings/90`);
    assert.equal(response.status, 404);
    assert.deepEqual(statements[0].values, [90, 41]);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
});

test('provider accept rejects a booked date before changing status', async () => {
  const { server, statements } = createServer({ bookingConflict: true });
  await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/provider/bookings/90/accept`, { method: 'POST' });
    assert.equal(response.status, 409);
    assert.ok(statements.some(({ sql }) => sql.includes('SELECT b.id FROM bookings b')));
    assert.equal(statements.some(({ sql }) => sql.includes('UPDATE bookings SET status')), false);
    assert.equal(statements.some(({ sql }) => sql.includes('INSERT INTO notifications')), false);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
});
