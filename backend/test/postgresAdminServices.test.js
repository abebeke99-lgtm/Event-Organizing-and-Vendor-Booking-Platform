import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { after, before, test } from 'node:test';
import { createPostgresAdminCatalogRouter } from '../src/routes/postgresAdminCatalog.js';

const queries = [];
const serviceRow = {
  id: 82,
  vendor_id: 21,
  category_id: 4,
  title: 'Wedding Catering',
  description: 'Full service catering',
  price: '1250.00',
  currency: 'ETB',
  status: 'active',
  approval_status: 'approved',
  rejection_reason: null,
  reviewed_at: '2026-01-02T00:00:00Z',
  is_featured: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-02T00:00:00Z',
  business_name: 'Test Catering',
  verification_status: 'verified',
  provider_name: 'Provider Test',
  category: 'Catering',
  image_media_id: null,
  booking_count: 2,
};
let approvalProviderVerified = true;
let serviceFeatureCategoryActive = true;
let serviceArchived = false;

const database = {
  async query(sql, values = []) {
    queries.push({ sql, values });
    if (sql.includes('SELECT vp.id, vp.business_name, vp.verification_status')) {
      return { rows: [{ id: '21', business_name: 'Test Catering', verification_status: 'verified', provider_name: 'Provider Test', email: 'provider@example.test' }] };
    }
    if (sql.includes('SELECT id, name FROM service_categories')) {
      return { rows: [{ id: '4', name: 'Catering' }] };
    }
    if (sql.includes('COUNT(*) FILTER (WHERE s.status <>')) {
      return { rows: [{ total: '4', approved: '2', pending: '1', rejected: '1', featured: '1' }] };
    }
    if (sql.includes('SELECT COUNT(*)::int AS total') && sql.includes('FROM services s')) {
      return { rows: [{ total: '1' }] };
    }
    if (sql.includes('s.id, s.vendor_id, s.category_id, s.title, s.description, s.price, s.currency')) {
      return { rows: [serviceRow] };
    }
    if (sql.includes('SELECT vp.id FROM vendor_profiles vp JOIN users u')) return { rows: [{ id: Number(values[0]) }] };
    if (sql.startsWith('INSERT INTO services')) return { rows: [{ id: 82 }] };
    if (sql.includes('SELECT s.id, s.status, s.approval_status, vp.verification_status')) {
      return { rows: [{
        id: Number(values[0]), status: 'draft', approval_status: 'pending',
        verification_status: approvalProviderVerified ? 'verified' : 'pending',
        account_status: 'active',
      }] };
    }
    if (sql.includes('SELECT s.id, s.status, s.approval_status, s.is_featured')) {
      return { rows: [{
        id: Number(values[0]), status: 'active', approval_status: 'approved', is_featured: false,
        category_id: 4, active_category_id: serviceFeatureCategoryActive ? 4 : null,
        verification_status: 'verified', account_status: 'active',
      }] };
    }
    if (sql.includes('SELECT id, status, approval_status FROM services WHERE id = $1 FOR UPDATE')) {
      return { rows: [{ id: Number(values[0]), status: 'active', approval_status: 'approved' }] };
    }
    if (sql.includes('SELECT id, status, title FROM services WHERE id = $1 FOR UPDATE')) {
      return { rows: serviceArchived ? [] : [{ id: Number(values[0]), status: 'active', title: 'Wedding Catering' }] };
    }
    if (sql.startsWith('INSERT INTO audit_logs')) return { rows: [] };
    if (sql.startsWith('UPDATE services')) return { rows: [], rowCount: 1 };
    throw new Error(`Unexpected PostgreSQL test query: ${sql}`);
  },
  async inTransaction(work) {
    return work(this);
  },
};

const permissions = [
  'services.view',
  'services.create',
  'services.edit',
  'services.delete',
  'services.approve',
  'services.reject',
  'services.publish',
];
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  req.admin = { id: 91 };
  req.user = { permissions: req.get('x-test-permissions') === 'none' ? [] : permissions };
  next();
});
app.use('/api/admin', createPostgresAdminCatalogRouter({ database }));
app.use((error, _req, res, _next) => res.status(500).json({ error: error.message }));
const server = app.listen(0, '127.0.0.1');
let baseUrl;

before(async () => {
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}/api/admin`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
});

function request(path, { method = 'GET', body, permissions: permissionHeader } = {}) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(permissionHeader ? { 'X-Test-Permissions': permissionHeader } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test('administrator service routes enforce service view permission', async () => {
  queries.length = 0;
  const response = await request('/services', { permissions: 'none' });
  assert.equal(response.status, 403);
  assert.equal(queries.length, 0);
});

test('service listing validates filters and returns database rows with shared counts', async () => {
  queries.length = 0;
  const response = await request('/services?page=2&pageSize=5&status=approved&categoryId=4&q=vendor%27%20OR%201%3D1&minPrice=100&maxPrice=200&sortBy=title&sortDirection=asc');
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.items[0].title, 'Wedding Catering');
  assert.equal(result.items[0].price, 1250);
  assert.deepEqual(
    { total: result.total, page: result.page, pageSize: result.pageSize },
    { total: 1, page: 2, pageSize: 5 },
  );
  assert.deepEqual(result.summary, { total: 4, approved: 2, pending: 1, rejected: 1, featured: 1 });
  const listQuery = queries.find(({ sql }) => sql.includes('s.id, s.vendor_id, s.category_id, s.title, s.description, s.price, s.currency'));
  assert.match(listQuery.sql, /ORDER BY s\.title ASC/);
  assert.match(listQuery.sql, /s\.approval_status = \$1/);
  assert.deepEqual(listQuery.values, ['approved', 4, "%vendor' OR 1=1%", 100, 200, 5, 5]);

  queries.length = 0;
  const featured = await request('/services?featured=true');
  assert.equal(featured.status, 200);
  const featuredListQuery = queries.find(({ sql }) => sql.includes('s.id, s.vendor_id, s.category_id, s.title, s.description, s.price, s.currency'));
  assert.match(featuredListQuery.sql, /s\.is_featured = \$1/);
  assert.match(featuredListQuery.sql, /vp\.verification_status = 'verified'/);
  assert.match(featuredListQuery.sql, /u\.status = 'active'/);
  assert.deepEqual(featuredListQuery.values, [true, 10, 0]);

  queries.length = 0;
  const invalid = await request('/services?minPrice=500&maxPrice=20');
  assert.equal(invalid.status, 400);
  assert.equal(queries.length, 0);
});

test('service options expose supported statuses, categories, and providers', async () => {
  const response = await request('/services/options');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    statuses: ['pending', 'approved', 'rejected', 'archived'],
    providers: [{
      id: 21,
      business_name: 'Test Catering',
      verification_status: 'verified',
      provider_name: 'Provider Test',
      email: 'provider@example.test',
    }],
    categories: [{ id: 4, name: 'Catering' }],
  });
});

test('service creation requires a valid provider and creates a pending review record', async () => {
  queries.length = 0;
  const response = await request('/services', {
    method: 'POST',
    body: { title: 'Wedding Catering', vendorId: 21, categoryId: null, price: 1250, currency: 'etb' },
  });
  assert.equal(response.status, 201);
  assert.deepEqual((await response.json()).data, { id: 82 });
  const insert = queries.find(({ sql }) => sql.startsWith('INSERT INTO services'));
  assert.match(insert.sql, /'draft', 'pending'/);
  assert.deepEqual(insert.values, [21, null, 'Wedding Catering', '', 1250, 'ETB']);
  assert.ok(queries.some(({ sql }) => sql.startsWith('INSERT INTO audit_logs')));

  queries.length = 0;
  const invalid = await request('/services', { method: 'POST', body: { title: 'X', vendorId: 21 } });
  assert.equal(invalid.status, 400);
  assert.equal(queries.length, 0);
});

test('service approval requires a verified active provider and is audited', async () => {
  queries.length = 0;
  approvalProviderVerified = false;
  try {
    const denied = await request('/services/82/approve', { method: 'POST' });
    assert.equal(denied.status, 409);
    assert.equal(queries.some(({ sql }) => sql.startsWith('UPDATE services')), false);

    approvalProviderVerified = true;
    const approved = await request('/services/82/approve', { method: 'POST' });
    assert.equal(approved.status, 200);
    assert.equal((await approved.json()).data.status, 'approved');
    assert.ok(queries.some(({ sql }) => sql.includes("approval_status = 'approved'")));
    assert.ok(queries.some(({ sql }) => sql.startsWith('INSERT INTO audit_logs')));
  } finally {
    approvalProviderVerified = true;
  }
});

test('service rejection requires a reason and archive uses a soft status change', async () => {
  queries.length = 0;
  const invalidReason = await request('/services/82/reject', { method: 'POST', body: { reason: 'no' } });
  assert.equal(invalidReason.status, 400);
  assert.equal(queries.length, 0);

  const rejected = await request('/services/82/reject', { method: 'POST', body: { reason: 'Please provide a clearer service description.' } });
  assert.equal(rejected.status, 200);
  assert.ok(queries.some(({ sql }) => sql.includes("approval_status = 'rejected'")));

  queries.length = 0;
  serviceArchived = false;
  const archived = await request('/services/82', { method: 'DELETE' });
  assert.equal(archived.status, 204);
  assert.ok(queries.some(({ sql }) => sql.includes("status = 'archived'")));
  assert.equal(queries.some(({ sql }) => sql.startsWith('DELETE FROM services')), false);
});

test('featured services require an active category and can be unfeatured', async () => {
  queries.length = 0;
  serviceFeatureCategoryActive = false;
  const denied = await request('/services/82/featured', {
    method: 'PATCH',
    body: { is_featured: true },
  });
  assert.equal(denied.status, 409);
  assert.equal(queries.some(({ sql }) => sql.startsWith('UPDATE services SET is_featured')), false);

  serviceFeatureCategoryActive = true;
  const featured = await request('/services/82/featured', {
    method: 'PATCH',
    body: { is_featured: true },
  });
  assert.equal(featured.status, 200);
  assert.ok(queries.some(({ sql }) => sql.startsWith('UPDATE services SET is_featured')));
});
