import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { after, before, test } from 'node:test';
import { createPostgresCustomerDiscoverRouter } from '../src/routes/postgresCustomerDiscover.js';

const queries = [];
const database = {
  async query(sql, values = []) {
    queries.push({ sql, values });
    if (sql.includes('AS data') && sql.includes('AS total')) {
      return { rows: [{
        data: [{
          item_type: 'service',
          id: '41',
          title: 'Wedding Catering',
          provider_id: '13',
          provider_name: 'Test Provider',
          provider_verified: true,
          price: '1200',
          rating: '4.8',
          review_count: '6',
          popularity: '8',
          is_favorite: false,
          available: true,
          vendor_id: '13',
          service_id: '41',
          images: ['/api/platform/services/41/media/22'],
        }],
        total: 1,
      }] };
    }
    if (sql.startsWith('SELECT category FROM')) return { rows: [{ category: 'Catering' }] };
    if (sql.startsWith('SELECT r.rating')) {
      return { rows: [{ rating: 5, comment: 'Great service', reviewer: 'Customer One', created_at: '2026-01-02T00:00:00Z' }] };
    }
    if (sql.startsWith('SELECT va.available_date')) {
      return { rows: [{ available_date: '2026-08-03' }] };
    }
    if (sql.startsWith('SELECT s.id FROM services')) return { rows: [{ id: Number(values[0]) }] };
    if (sql.startsWith('INSERT INTO customer_discover_favorites')) return { rows: [], rowCount: 0 };
    if (sql.startsWith('WITH discovered AS')) return { rows: [{ deleted: 1 }], rowCount: 1 };
    throw new Error(`Unexpected PostgreSQL test query: ${sql}`);
  },
};

const app = express();
app.use((req, _res, next) => {
  req.cookies = { platform_session: 'test-session' };
  req.platformUser = { id: 8, role: 'customer' };
  req.user = { permissions: req.get('x-test-permissions') === 'none'
    ? []
    : ['events.view_own', 'favorites.manage_own'] };
  next();
});
app.use('/api/customer', createPostgresCustomerDiscoverRouter({ database }));
app.use((error, _req, res, _next) => res.status(500).json({ error: error.message }));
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

function request(path, { method = 'GET', permissions } = {}) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: permissions ? { 'X-Test-Permissions': permissions } : {},
  });
}

test('discover validates filters and applies parameterized public-only search with pagination', async () => {
  queries.length = 0;
  const response = await request('/discover?type=services&q=wedding&category=Catering&location=Addis%20Ababa&minPrice=100&maxPrice=2000&minRating=4&page=2&pageSize=6&sort=popular');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.data[0].id, 41);
  assert.equal(body.data[0].providerId, 13);
  assert.equal(body.data[0].isFavorite, false);
  assert.deepEqual(body.categories, ['Catering']);
  assert.deepEqual(body.pagination, { page: 2, pageSize: 6, total: 1, totalPages: 1 });
  const listing = queries.find(({ sql }) => sql.includes('AS data') && sql.includes('AS total'));
  assert.match(listing.sql, /s\.approval_status = 'approved'/);
  assert.match(listing.sql, /vp\.verification_status = 'verified'/);
  assert.match(listing.sql, /e\.status IN \('active', 'published', 'upcoming'/);
  assert.match(listing.sql, /LIMIT \$10 OFFSET \$11/);
  assert.match(listing.sql, /SELECT COUNT\(\*\)::int FROM filtered/);
  assert.doesNotMatch(listing.sql, /wedding/i);
  assert.deepEqual(listing.values, [
    'services', 'wedding', 'Catering', 'Addis Ababa', null, null, 100, 2000, 4, 6, 6, 8,
  ]);
});

test('discover rejects invalid ranges and missing permission', async () => {
  const invalid = await request('/discover?minPrice=90&maxPrice=20');
  assert.equal(invalid.status, 400);
  const denied = await request('/discover', { permissions: 'none' });
  assert.equal(denied.status, 403);
});

test('detail includes reviews and available dates', async () => {
  queries.length = 0;
  const response = await request('/discover/services/41');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.data.reviews[0].reviewer, 'Customer One');
  assert.deepEqual(body.data.availability, ['2026-08-03']);
});

test('favorites only accept published item keys and are idempotent', async () => {
  queries.length = 0;
  const legacy = await request('/favorites/41', { method: 'POST' });
  assert.equal(legacy.status, 404);
  const invalid = await request('/favorites/invalid:41', { method: 'POST' });
  assert.equal(invalid.status, 400);
  const oversized = await request('/favorites/service:9007199254740992', { method: 'POST' });
  assert.equal(oversized.status, 400);
  const saved = await request('/favorites/service:41', { method: 'POST' });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).data.isFavorite, true);
  const deletion = await request('/favorites/service:41', { method: 'DELETE' });
  assert.equal(deletion.status, 200);
  assert.equal((await deletion.json()).data.isFavorite, false);
  const insert = queries.find(({ sql }) => sql.startsWith('INSERT INTO customer_discover_favorites'));
  assert.match(insert.sql, /ON CONFLICT \(user_id, item_type, item_id\) DO NOTHING/);
  assert.deepEqual(insert.values, [8, 'service', 41]);
  const deletionQuery = queries.find(({ sql }) => sql.startsWith('WITH discovered AS'));
  assert.match(deletionQuery.sql, /DELETE FROM favorites/);
  assert.match(deletionQuery.sql, /DELETE FROM customer_service_favorites/);
});
