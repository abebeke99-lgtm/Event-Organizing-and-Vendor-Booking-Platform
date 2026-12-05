import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import test from 'node:test';
import { createPostgresAdminContentManagementRouter } from '../src/routes/postgresAdminContentManagement.js';

function createDatabase({ categoryUseCount = 0 } = {}) {
  const statements = [];
  const database = {
    dialect: 'postgres',
    statements,
    async query(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes('AS total_content')) {
        return { rows: [{ total_content: 12, published_content: 6, draft_content: 4, pending_review: 1, featured_content: 2 }] };
      }
      if (sql.includes('SELECT COUNT(*)::int AS total FROM content')) return { rows: [{ total: 1 }] };
      if (sql.includes('SELECT content.*, COUNT(*) OVER()')) {
        return {
          rows: [{
            id: 8,
            content_type: 'post',
            content_key: 'post:8',
            title: 'Release update',
            description: 'Details',
            category: 'News',
            author_name: 'Admin User',
            created_at: '2025-02-01T00:00:00.000Z',
            published_at: '2025-02-02T00:00:00.000Z',
            status: 'published',
            is_featured: true,
            image_url: null,
            total: 1,
          }],
        };
      }
      if (sql.includes('SELECT category.id')) {
        return { rows: [{ id: 2, name: 'News', description: null, is_active: true, content_count: 1 }] };
      }
      if (sql.includes('SELECT id, name FROM content_categories WHERE id = $1 FOR UPDATE')) {
        return { rows: [{ id: 2, name: 'News' }] };
      }
      if (sql.includes('SELECT id, name, description FROM content_categories WHERE id = $1 FOR UPDATE')) {
        return { rows: [{ id: 2, name: 'News', description: null }] };
      }
      if (sql.includes('SELECT ((SELECT COUNT(*) FROM posts')) {
        return { rows: [{ total: categoryUseCount }] };
      }
      if (sql.includes('INSERT INTO content_categories')) {
        return { rows: [{ id: 3, name: values[0], description: values[1], is_active: true }] };
      }
      if (sql.includes('RETURNING id, name, description, is_active, created_at, updated_at')) {
        return { rows: [{ id: 2, name: values[0], description: values[1], is_active: true }] };
      }
      return { rows: [], rowCount: 1 };
    },
    async inTransaction(work) {
      return work(database);
    },
  };
  return database;
}

async function createHarness(database, permissions = ['admin:*']) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { permissions };
    req.admin = { id: 99 };
    next();
  });
  const { router, publicRouter } = createPostgresAdminContentManagementRouter({ database });
  app.use('/api/admin', router);
  app.use('/api', publicRouter);
  app.use((error, _req, res, _next) => {
    res.status(error.status || 500).json({ error: error.expose ? error.message : 'Internal server error.' });
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    baseUrl: `http://127.0.0.1:${server.address().port}/api`,
    async close() {
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
    },
  };
}

test('content overview applies server-side filters, sorting, and pagination', async () => {
  const database = createDatabase();
  const harness = await createHarness(database);
  try {
    const response = await fetch(`${harness.baseUrl}/admin/content-management?page=2&pageSize=10&q=release&type=post&category=News&author=Admin&status=published&sortBy=title&sortDirection=asc`);
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.data[0].contentKey, 'post:8');
    assert.equal(payload.data[0].isFeatured, true);
    assert.deepEqual(payload.pagination, { page: 2, pageSize: 10, total: 1, totalPages: 1 });
    const query = database.statements.find(({ sql }) => sql.includes('SELECT content.*, COUNT(*) OVER()'));
    assert.match(query.sql, /content\.title ILIKE/);
    assert.match(query.sql, /content\.content_type =/);
    assert.match(query.sql, /content\.author_name ILIKE/);
    assert.match(query.sql, /ORDER BY content\.title ASC/);
    assert.deepEqual(query.values, ['%release%', 'post', 'News', '%Admin%', 'published', 10, 10]);
  } finally {
    await harness.close();
  }
});

test('content categories require permission and cannot be deleted while referenced', async () => {
  const deniedHarness = await createHarness(createDatabase(), []);
  try {
    const denied = await fetch(`${deniedHarness.baseUrl}/admin/content-categories`);
    assert.equal(denied.status, 403);
  } finally {
    await deniedHarness.close();
  }

  const harness = await createHarness(createDatabase({ categoryUseCount: 2 }));
  try {
    const response = await fetch(`${harness.baseUrl}/admin/content-categories/2`, { method: 'DELETE' });
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /used by 2 content item/);
    assert.equal(harness.server.listening, true);
  } finally {
    await harness.close();
  }
});
