import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { test } from 'node:test';
import { createPostgresProductMarketplaceRouters } from '../src/routes/postgresProductMarketplace.js';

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
