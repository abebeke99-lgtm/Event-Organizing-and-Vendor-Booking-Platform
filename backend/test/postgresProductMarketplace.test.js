import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import express from 'express';
import { test } from 'node:test';
import { createPostgresProductMarketplaceRouters } from '../src/routes/postgresProductMarketplace.js';

async function withCustomerRouter(database, run, role = 'customer') {
  const routers = createPostgresProductMarketplaceRouters({ database });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.cookies = { platform_session: 'test-session' };
    req.platformUser = { id: 5, role, email_verified: true };
    next();
  });
  app.use('/api/customer', routers.customerRouter);
  app.use((error, _req, res, _next) => {
    res.status(error.status || 500).json({ error: error.message });
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('product marketplace public routes expose published-only database listings', async () => {
  const queries = [];
  const database = {
    async query(sql, values = []) {
      queries.push({ sql, values });
      if (sql.includes('COUNT(DISTINCT p.id)::int')) return { rows: [{ total: 0 }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
  };
  const routers = createPostgresProductMarketplaceRouters({ database });
  const app = express();
  app.use(express.json());
  app.use('/api/platform', routers.publicRouter);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/platform/products?limit=12`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      success: true,
      data: [],
      pagination: { page: 1, limit: 12, total: 0, totalPages: 0 },
    });
    assert.ok(queries.every(({ sql }) => !sql.includes('?')));
    assert.ok(queries.some(({ sql }) => sql.includes("p.status = 'published'")
      && sql.includes("p.approval_status = 'approved'")
      && sql.includes("vp.verification_status = 'verified'")));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('customer product routes enforce ownership, role, and server-side filtering', async () => {
  const queries = [];
  const database = {
    async query(sql, values = []) {
      queries.push({ sql, values });
      if (sql.includes('COUNT(*) FILTER')) {
        return { rows: [{ total: 3, active: 1, inactive: 1, pending: 1 }], rowCount: 1 };
      }
      if (sql.includes('SELECT COUNT(*)::int AS total FROM products')) {
        return { rows: [{ total: 6 }], rowCount: 1 };
      }
      if (sql.includes('ORDER BY v.price ASC NULLS LAST')) {
        return {
          rows: [{
            id: 17,
            category_id: 8,
            category: 'Decor',
            name: 'Table centerpiece',
            description: 'Seasonal centerpiece',
            price: '125.50',
            currency: 'ETB',
            availability_status: 'available',
            customer_status: 'active',
            image_url: null,
            created_at: '2025-03-01T00:00:00.000Z',
            updated_at: '2025-03-02T00:00:00.000Z',
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM service_categories c')) {
        return {
          rows: [{ id: 8, name: 'Decor', description: 'Event decor items', product_count: 2 }],
          rowCount: 1,
        };
      }
      if (sql.includes('WHERE p.id = $1 AND p.customer_id = $2')) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  await withCustomerRouter(database, async (baseUrl) => {
    const listing = await fetch(`${baseUrl}/api/customer/products?q=centerpiece&categoryId=8&status=active&sort=price-asc&page=2&pageSize=5`);
    assert.equal(listing.status, 200);
    const result = await listing.json();
    assert.deepEqual(result.stats, { total: 3, active: 1, inactive: 1, pending: 1 });
    assert.equal(result.data[0].name, 'Table centerpiece');
    assert.equal(result.data[0].price, 125.5);
    assert.deepEqual(result.pagination, { page: 2, pageSize: 5, total: 6, totalPages: 2 });
    const listQuery = queries.find(({ sql }) => sql.includes('ORDER BY v.price ASC NULLS LAST'));
    assert.ok(listQuery.sql.includes('p.customer_id = $1'));
    assert.deepEqual(listQuery.values, [5, 8, 'active', '%centerpiece%', 5, 5]);

    const privateProduct = await fetch(`${baseUrl}/api/customer/products/17`);
    assert.equal(privateProduct.status, 404);
    assert.deepEqual(queries.at(-1).values, [17, 5]);

    const categories = await fetch(`${baseUrl}/api/customer/product-categories`);
    assert.equal(categories.status, 200);
    assert.deepEqual((await categories.json()).data, [{
      id: 8,
      name: 'Decor',
      description: 'Event decor items',
      productCount: 2,
    }]);
  });

  await withCustomerRouter(database, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/customer/product-categories`);
    assert.equal(response.status, 403);
  }, 'provider');
});

test('customer product creation is database-backed and idempotent', async () => {
  const key = '6bd81a2b-6e8a-4a2d-b75a-8d6a8742fc7b';
  const queries = [];
  let saved = null;
  let variantInsertCount = 0;
  const transaction = {
    async query(sql, values = []) {
      queries.push({ sql, values });
      if (sql.includes('SELECT p.id') && sql.includes('customer_create_key')) {
        return { rows: saved ? [saved] : [], rowCount: saved ? 1 : 0 };
      }
      if (sql.includes('FROM service_categories')) return { rows: [{ id: values[0] }], rowCount: 1 };
      if (sql.includes('INSERT INTO products')) {
        saved = {
          id: 71,
          category_id: values[1],
          name: values[2],
          description: values[3],
          price: '42.25',
          availability_status: 'available',
          customer_status: 'pending',
        };
        return { rows: [{ id: 71 }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO product_variants')) {
        variantInsertCount += 1;
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`Unexpected transactional query: ${sql}`);
    },
  };
  const database = {
    inTransaction: (callback) => callback(transaction),
    async query(sql) {
      if (sql.includes('LEFT JOIN service_categories')) {
        return {
          rows: [{
            ...saved,
            category: 'Decor',
            currency: 'ETB',
            image_url: null,
            created_at: '2025-03-01T00:00:00.000Z',
            updated_at: '2025-03-01T00:00:00.000Z',
          }],
          rowCount: 1,
        };
      }
      throw new Error(`Unexpected database query: ${sql}`);
    },
  };
  await withCustomerRouter(database, async (baseUrl) => {
    const body = {
      name: 'Table centerpiece',
      description: 'Seasonal centerpiece',
      categoryId: 8,
      price: '42.25',
      availability: 'available',
      status: 'pending',
      idempotencyKey: key,
    };
    const created = await fetch(`${baseUrl}/api/customer/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(created.status, 201);
    assert.equal((await created.json()).data.id, 71);
    assert.equal(variantInsertCount, 1);
    assert.ok(queries.some(({ sql, values }) => sql.includes('vendor_id, customer_id')
      && values[0] === 5 && values[6] === key));

    const retried = await fetch(`${baseUrl}/api/customer/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(retried.status, 200);
    assert.equal((await retried.json()).data.id, 71);
    assert.equal(variantInsertCount, 1);

    const mismatch = await fetch(`${baseUrl}/api/customer/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, name: 'Different product' }),
    });
    assert.equal(mismatch.status, 409);
  });
});

test('customer product image upload validates ownership and image signatures', async () => {
  const queries = [];
  const database = {
    async query(sql, values = []) {
      queries.push({ sql, values });
      if (sql.includes('SELECT id FROM products')) {
        return values[0] === 19
          ? { rows: [{ id: 19 }], rowCount: 1 }
          : { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  await withCustomerRouter(database, async (baseUrl) => {
    const invalidImage = await fetch(`${baseUrl}/api/customer/products/19/image`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: Buffer.from('not an image'),
    });
    assert.equal(invalidImage.status, 400);
    const privateProduct = await fetch(`${baseUrl}/api/customer/products/20/image`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: Buffer.from('not an image'),
    });
    assert.equal(privateProduct.status, 404);
    assert.deepEqual(queries.map(({ values }) => values), [[19, 5], [20, 5]]);
  });
});

test('customer product updates and deletes remain owner-scoped', async () => {
  const queries = [];
  const transaction = {
    async query(sql, values = []) {
      queries.push({ sql, values });
      if (sql.includes('FROM service_categories')) return { rows: [{ id: 8 }], rowCount: 1 };
      if (sql.startsWith('UPDATE products')) return { rows: [{ id: 41 }], rowCount: 1 };
      if (sql.includes('SELECT id FROM product_variants')) return { rows: [{ id: 9 }], rowCount: 1 };
      if (sql.startsWith('UPDATE product_variants')) return { rows: [], rowCount: 1 };
      throw new Error(`Unexpected transactional query: ${sql}`);
    },
  };
  const database = {
    inTransaction: (callback) => callback(transaction),
    async query(sql, values = []) {
      queries.push({ sql, values });
      if (sql.includes('LEFT JOIN service_categories')) {
        return {
          rows: [{
            id: 41,
            category_id: 8,
            category: 'Decor',
            name: 'Updated centerpiece',
            description: 'Updated description',
            price: '65.00',
            currency: 'ETB',
            availability_status: 'unavailable',
            customer_status: 'active',
            image_url: null,
            created_at: '2025-03-01T00:00:00.000Z',
            updated_at: '2025-03-02T00:00:00.000Z',
          }],
          rowCount: 1,
        };
      }
      if (sql.startsWith('UPDATE products')) {
        return values[0] === 41 && values[1] === 5
          ? { rows: [{ id: 41 }], rowCount: 1 }
          : { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  await withCustomerRouter(database, async (baseUrl) => {
    const updated = await fetch(`${baseUrl}/api/customer/products/41`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Updated centerpiece',
        description: 'Updated description',
        categoryId: 8,
        price: '65.00',
        availability: 'unavailable',
        status: 'active',
      }),
    });
    assert.equal(updated.status, 200);
    assert.equal((await updated.json()).data.status, 'active');
    assert.ok(queries.some(({ sql, values }) => sql.startsWith('UPDATE products')
      && sql.includes('customer_id = $7') && values[6] === 5));

    const deleted = await fetch(`${baseUrl}/api/customer/products/41`, { method: 'DELETE' });
    assert.equal(deleted.status, 204);
    const deleteQuery = queries.find(({ sql }) => sql.includes("status = 'archived'"));
    assert.match(deleteQuery.sql, /status = 'archived'/);
    assert.match(deleteQuery.sql, /customer_id = \$2/);

    const privateDelete = await fetch(`${baseUrl}/api/customer/products/42`, { method: 'DELETE' });
    assert.equal(privateDelete.status, 404);
  });
});

test('customer product migration adds ownership and private image storage without dropping data', async () => {
  const migration = await readFile(
    new URL('../src/database/migrations/090_customer_owned_products.sql', import.meta.url),
    'utf8',
  );
  const migrationScript = await readFile(
    new URL('../../scripts/database/migrate-neon-test.js', import.meta.url),
    'utf8',
  );
  const databaseChecker = await readFile(
    new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url),
    'utf8',
  );

  assert.match(migration, /ALTER COLUMN vendor_id DROP NOT NULL/);
  assert.match(migration, /customer_id BIGINT REFERENCES users\(id\) ON DELETE RESTRICT/);
  assert.match(migration, /products_exactly_one_owner/);
  assert.match(migration, /customer_create_key/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS customer_product_images/);
  assert.match(migration, /REFERENCES products\(id, customer_id\) ON DELETE CASCADE/);
  assert.match(migrationScript, /'090_customer_owned_products\.sql'/);
  assert.match(migrationScript, /has_customer_owner/);
  assert.match(databaseChecker, /'090_customer_owned_products\.sql'/);
  assert.match(databaseChecker, /has_customer_owner/);
  assert.doesNotMatch(migration, /\bDROP\s+(?:TABLE|SCHEMA)\b/i);
});

test('product marketplace public detail route rejects invalid IDs', async () => {
  const routers = createPostgresProductMarketplaceRouters({
    database: { query: async () => ({ rows: [], rowCount: 0 }) },
  });
  const app = express();
  app.use('/api/platform', routers.publicRouter);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/platform/products/not-an-id`);
    assert.equal(response.status, 400);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
