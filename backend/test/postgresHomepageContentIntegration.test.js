import assert from 'node:assert/strict';
import express from 'express';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { loadNeonTestEnvironment } from '../src/lib/neonTestEnvironment.js';
import { createPostgresHomepageContentRouters } from '../src/routes/postgresHomepageContent.js';
import { createPostgresDatabase } from '../src/postgresDb.js';

const integrationEnabled = process.env.RUN_NEON_INTEGRATION === 'true';
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function contentForm({ suffix, status, description }) {
  const form = new FormData();
  form.set('title', `Homepage integration ${suffix}`);
  form.set('shortDescription', description);
  form.set('fullDescription', `${description} with integration test details.`);
  form.set('category', 'vendor');
  form.set('eventDate', '');
  form.set('eventLocation', '');
  form.set('displayPosition', '0');
  form.set('status', status);
  form.set('isFeatured', status === 'published' ? 'true' : 'false');
  form.set('publishedAt', '');
  form.set('removeImage', 'false');
  form.set('idempotencyKey', suffix);
  form.set('image', new Blob([png], { type: 'image/png' }), 'integration.png');
  return form;
}

test('homepage content create and status updates work on isolated Neon PostgreSQL', {
  skip: integrationEnabled ? false : 'Set RUN_NEON_INTEGRATION=true to use backend/.env.neon-test.',
}, async () => {
  const environment = await loadNeonTestEnvironment();
  const database = createPostgresDatabase(environment);
  const suffix = randomUUID();
  let server;
  let contentId;

  try {
    const identity = await database.verifyRuntimeConnection();
    assert.match(identity.server_version, /^PostgreSQL 18\b/);
    assert.equal(identity.database_name, 'eventhub');

    const schema = await database.runtimeAdapter.query(
      `SELECT to_regclass('public.homepage_content') AS homepage_content,
              EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'homepage_content'
                  AND column_name = 'is_featured') AS has_featured_column`,
    );
    assert.ok(schema.rows[0].homepage_content, 'homepage content migration must be applied');
    assert.equal(schema.rows[0].has_featured_column, true, 'featured-content migration must be applied');

    const admin = await database.runtimeAdapter.query(
      `SELECT u.id FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id
       WHERE u.status = 'active' AND r.is_active = TRUE
         AND (r.is_admin = TRUE OR LOWER(r.name) IN ('admin', 'administrator'))
       LIMIT 1`,
    );
    assert.ok(admin.rows[0], 'an active administrator must exist in the isolated test database');

    const routers = createPostgresHomepageContentRouters({ database: database.runtimeAdapter });
    const app = express();
    app.use(express.json());
    app.use('/api/admin', (req, _res, next) => {
      req.admin = { id: admin.rows[0].id, permissions: ['posts.create', 'posts.edit', 'posts.delete', 'posts.publish'] };
      next();
    }, routers.adminRouter);
    app.use('/api', routers.publicRouter);
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const baseUrl = `http://127.0.0.1:${server.address().port}/api`;

    const createResponse = await fetch(`${baseUrl}/admin/homepage-content`, {
      method: 'POST',
      body: contentForm({ suffix, status: 'draft', description: 'Draft integration description' }),
    });
    const created = await createResponse.json();
    assert.equal(createResponse.status, 201, JSON.stringify(created));
    contentId = created.data.id;
    assert.equal(created.data.status, 'draft');

    const updateResponse = await fetch(`${baseUrl}/admin/homepage-content/${contentId}`, {
      method: 'PUT',
      body: contentForm({ suffix, status: 'published', description: 'Published integration description' }),
    });
    const updated = await updateResponse.json();
    assert.equal(updateResponse.status, 200, JSON.stringify(updated));
    assert.equal(updated.data.status, 'published');
    assert.equal(updated.data.isFeatured, true);
    assert.equal(updated.data.category, 'vendor');

    const publicResponse = await fetch(`${baseUrl}/homepage-content`);
    const publicPayload = await publicResponse.json();
    assert.equal(publicResponse.status, 200);
    assert.ok(publicPayload.data.some((item) => item.id === contentId && item.isFeatured && item.category === 'vendor'));

    const archiveResponse = await fetch(`${baseUrl}/admin/homepage-content/${contentId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'archived' }),
    });
    assert.equal(archiveResponse.status, 200);
    assert.equal((await archiveResponse.json()).data.status, 'archived');
    assert.equal((await fetch(`${baseUrl}/homepage-content/${contentId}`)).status, 404);
  } finally {
    if (server?.listening) {
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
    if (contentId) {
      await database.runtimeAdapter.inTransaction(async (transaction) => {
        await transaction.query(
          "DELETE FROM audit_logs WHERE entity_type = 'homepage_content' AND entity_id = $1",
          [String(contentId)],
        );
        await transaction.query('DELETE FROM homepage_content WHERE id = $1', [contentId]);
      });
    }
    await database.close();
  }
});
