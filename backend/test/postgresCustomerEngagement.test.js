import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { after, before, test } from 'node:test';
import { createPostgresCustomerEngagementRouter } from '../src/routes/postgresCustomerEngagement.js';

const queries = [];
const database = {
  async query(sql, values = []) {
    queries.push({ sql, values });
    if (sql.includes('FROM saved JOIN public_items p')) {
      return { rows: [{
        item_type: 'provider',
        id: '13',
        title: 'Studio One',
        provider_id: '13',
        provider_name: 'Studio One',
        provider_verified: true,
        service_id: null,
        rating: '4.8',
        review_count: '6',
        price: '1200',
        image_url: null,
        event_date: null,
        saved_at: '2026-03-10T00:00:00Z',
      }] };
    }
    if (sql.includes('FROM bookings b JOIN events e ON e.id = b.event_id') && sql.includes('FOR UPDATE')) {
      if (Number(values[0]) === 22) {
        return { rows: [{ id: 22, status: 'pending', organizer_id: 8, event_title: 'Birthday', vendor_user_id: 14 }] };
      }
      if (Number(values[0]) === 23) {
        return { rows: [{ id: 23, status: 'completed', organizer_id: 9, event_title: 'Birthday', vendor_user_id: 14 }] };
      }
      if (Number(values[0]) !== 21) return { rows: [] };
      return { rows: [{ id: 21, status: 'completed', organizer_id: 8, event_title: 'Birthday', vendor_user_id: 14 }] };
    }
    if (sql.startsWith('SELECT id FROM reviews WHERE booking_id')) return { rows: [] };
    if (sql.startsWith('INSERT INTO reviews')) {
      return { rows: [{ id: 31, booking_id: 21, rating: 5, comment: 'Great', photos: [], status: 'published', created_at: '2026-03-10T00:00:00Z' }] };
    }
    if (sql.startsWith('INSERT INTO messages')) {
      return { rows: [{ id: 41, sender_id: 8, recipient_id: 14, body: values[4], created_at: '2026-03-10T00:00:00Z' }] };
    }
    if (sql.startsWith('INSERT INTO review_history') || sql.startsWith('INSERT INTO notifications')) {
      return { rows: [] };
    }
    throw new Error(`Unexpected PostgreSQL test query: ${sql}`);
  },
  async inTransaction(callback) {
    return callback({ query: this.query.bind(this) });
  },
};

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  req.cookies = { platform_session: 'test-session' };
  req.platformUser = { id: 8, role: 'customer', full_name: 'Customer One' };
  req.user = {
    permissions: req.get('x-test-permissions') === 'none'
      ? []
      : ['favorites.manage_own', 'reviews.view', 'reviews.create', 'reviews.edit', 'reviews.delete',
        'messages.view_own', 'notifications.view_own'],
  };
  next();
});
app.use('/api/customer', createPostgresCustomerEngagementRouter({ database }));
app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));
const server = app.listen(0, '127.0.0.1');
let baseUrl;

before(async () => {
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}/api/customer`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
});

function request(path, { method = 'GET', body, permissions } = {}) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(permissions ? { 'X-Test-Permissions': permissions } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test('favorites are scoped to the customer and expose provider display data', async () => {
  queries.length = 0;
  const response = await request('/favorites');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.data[0].itemKey, 'provider:13');
  assert.equal(body.data[0].providerName, 'Studio One');
  assert.equal(body.data[0].rating, 4.8);
  assert.deepEqual(queries[0].values, [8]);
  assert.match(queries[0].sql, /WHERE user_id = \$1/);
});

test('review creation validates HTTPS photo URLs and enforces booking ownership and completion', async () => {
  queries.length = 0;
  const invalid = await request('/reviews', {
    method: 'POST',
    body: { bookingId: 21, rating: 5, photos: ['not a url'] },
  });
  assert.equal(invalid.status, 400);
  assert.equal(queries.length, 0);

  const denied = await request('/reviews', {
    method: 'POST',
    body: { bookingId: 21, rating: 5, photos: ['https://images.example/review.jpg'] },
    permissions: 'none',
  });
  assert.equal(denied.status, 403);
  assert.equal(queries.length, 0);

  const incomplete = await request('/reviews', {
    method: 'POST',
    body: { bookingId: 22, rating: 5 },
  });
  assert.equal(incomplete.status, 409);

  const foreignBooking = await request('/reviews', {
    method: 'POST',
    body: { bookingId: 23, rating: 5 },
  });
  assert.equal(foreignBooking.status, 404);

  const created = await request('/reviews', {
    method: 'POST',
    body: { bookingId: 21, rating: 5, comment: 'Great', photos: ['https://images.example/review.jpg'] },
  });
  assert.equal(created.status, 201);
  assert.match(queries.find(({ sql }) => sql.startsWith('SELECT b.id, b.status')).sql, /FOR UPDATE/);
  assert.ok(queries.some(({ sql }) => sql.startsWith('INSERT INTO reviews')));
  assert.ok(queries.some(({ sql }) => sql.startsWith('INSERT INTO review_history')));
});

test('sending a conversation message creates its notification in the same transaction', async () => {
  queries.length = 0;
  const response = await request('/conversations/21/messages', {
    method: 'POST',
    body: { body: 'Can we discuss the booking?' },
  });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).data.body, 'Can we discuss the booking?');
  assert.ok(queries.some(({ sql }) => sql.startsWith('INSERT INTO messages')));
  assert.ok(queries.some(({ sql }) => sql.startsWith('INSERT INTO notifications')));

  queries.length = 0;
  const missing = await request('/conversations/24/messages', {
    method: 'POST',
    body: { body: 'Not an owned booking' },
  });
  assert.equal(missing.status, 404);
  assert.equal(queries.some(({ sql }) => sql.startsWith('INSERT INTO messages')), false);
});
