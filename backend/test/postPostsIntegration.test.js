import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { hashToken } from '../src/lib/security.js';
import { loadNeonTestEnvironment } from '../src/lib/neonTestEnvironment.js';
import { createPostgresDatabase } from '../src/postgresDb.js';

const integrationEnabled = process.env.RUN_NEON_INTEGRATION === 'true';

test('Neon posts remain hidden until an authorized Admin publishes them', {
  skip: integrationEnabled ? false : 'Set RUN_NEON_INTEGRATION=true to use backend/.env.neon-test.',
  timeout: 120000,
}, async () => {
  const environment = await loadNeonTestEnvironment();
  const database = createPostgresDatabase(environment);
  const server = createApp({ database: database.runtimeAdapter, databaseDialect: 'postgres' })
    .listen(0, '127.0.0.1');
  const suffix = randomUUID();
  const emailSuffix = `${suffix}@example.invalid`;
  const providerToken = randomUUID() + randomUUID();
  const customerToken = randomUUID() + randomUUID();
  const adminToken = randomUUID() + randomUUID();
  const sessionHashes = [providerToken, customerToken, adminToken].map(hashToken);
  const userIds = [];
  const postIds = [];
  let categoryId;

  try {
    await once(server, 'listening');
    const roles = await database.runtimeAdapter.query(
      `SELECT LOWER(name) AS name, id FROM roles
       WHERE LOWER(name) = ANY($1::text[]) AND is_active = TRUE`,
      [['provider', 'customer', 'admin']],
    );
    const roleIds = new Map(roles.rows.map((role) => [role.name, role.id]));
    assert.ok(roleIds.has('provider') && roleIds.has('customer') && roleIds.has('admin'));

    const users = await database.runtimeAdapter.query(
      `INSERT INTO users (full_name, email, password_hash, email_verified)
       VALUES ($1, $2, $3, TRUE), ($4, $5, $6, TRUE), ($7, $8, $9, TRUE)
       RETURNING id, email`,
      [
        'Posts integration Provider', `posts-provider-${emailSuffix}`, 'integration-only-not-a-password',
        'Posts integration Customer', `posts-customer-${emailSuffix}`, 'integration-only-not-a-password',
        'Posts integration Admin', `posts-admin-${emailSuffix}`, 'integration-only-not-a-password',
      ],
    );
    const usersByEmail = new Map(users.rows.map((user) => [user.email, user.id]));
    const providerId = usersByEmail.get(`posts-provider-${emailSuffix}`);
    const customerId = usersByEmail.get(`posts-customer-${emailSuffix}`);
    const adminId = usersByEmail.get(`posts-admin-${emailSuffix}`);
    userIds.push(providerId, customerId, adminId);

    await database.runtimeAdapter.query(
      `INSERT INTO user_roles (user_id, role_id)
       VALUES ($1, $2), ($3, $4), ($5, $6)`,
      [providerId, roleIds.get('provider'), customerId, roleIds.get('customer'), adminId, roleIds.get('admin')],
    );
    await database.runtimeAdapter.query(
      `INSERT INTO user_sessions (token_hash, user_id, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '1 hour'),
              ($3, $4, NOW() + INTERVAL '1 hour'),
              ($5, $6, NOW() + INTERVAL '1 hour')`,
      [sessionHashes[0], providerId, sessionHashes[1], customerId, sessionHashes[2], adminId],
    );
    categoryId = (await database.runtimeAdapter.query(
      'INSERT INTO service_categories (name) VALUES ($1) RETURNING id',
      [`Posts integration ${suffix}`],
    )).rows[0].id;
    await database.runtimeAdapter.query(
      `INSERT INTO vendor_profiles (user_id, business_name, category_id, verification_status)
       VALUES ($1, $2, $3, 'verified')`,
      [providerId, `Integration Business ${suffix}`, categoryId],
    );

    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const request = (path, token, options = {}) => fetch(`${baseUrl}${path}`, {
      ...options,
      headers: { Cookie: `platform_session=${token}`, ...options.headers },
    });
    const postForm = (status) => {
      const form = new FormData();
      form.set('title', `Provider offer ${suffix}`);
      form.set('description', `Provider announcement ${suffix}`);
      form.set('category', 'Promotion');
      if (status) form.set('status', status);
      return form;
    };

    const providerCreate = await request('/api/provider/posts', providerToken, {
      method: 'POST',
      body: postForm(),
    });
    assert.equal(providerCreate.status, 201);
    const pendingPost = (await providerCreate.json()).data;
    postIds.push(pendingPost.id);
    assert.equal(pendingPost.status, 'draft');
    assert.equal(pendingPost.publishedAt, null);

    const customerFeedBeforeApproval = await request('/api/customer/posts?sort=latest', customerToken);
    assert.equal(customerFeedBeforeApproval.status, 200);
    assert.equal((await customerFeedBeforeApproval.json()).data.some((post) => post.id === pendingPost.id), false);
    assert.equal((await request(`/api/customer/posts/${pendingPost.id}`, customerToken)).status, 404);
    assert.equal((await request(`/api/provider/posts/${pendingPost.id}/publish`, providerToken, {
      method: 'PATCH',
    })).status, 403);
    assert.equal((await request('/api/provider/posts', providerToken, {
      method: 'POST',
      body: postForm('published'),
    })).status, 400);

    const adminPublish = await request(`/api/admin/posts/${pendingPost.id}/publish`, adminToken, {
      method: 'PATCH',
    });
    assert.equal(adminPublish.status, 200);
    const publishedPost = (await adminPublish.json()).data;
    assert.equal(publishedPost.status, 'published');
    assert.ok(publishedPost.publishedAt);

    const storedPost = await database.runtimeAdapter.query(
      'SELECT status, author_id FROM posts WHERE id = $1',
      [pendingPost.id],
    );
    assert.equal(storedPost.rows[0].status, 'published');
    assert.equal(Number(storedPost.rows[0].author_id), Number(providerId));

    const customerFeedAfterApproval = await request('/api/customer/posts?sort=latest', customerToken);
    assert.equal(customerFeedAfterApproval.status, 200);
    const visiblePosts = (await customerFeedAfterApproval.json()).data;
    assert.equal(visiblePosts[0].id, pendingPost.id);
    assert.equal(visiblePosts[0].businessName, `Integration Business ${suffix}`);
    const customerDetail = await request(`/api/customer/posts/${pendingPost.id}`, customerToken);
    assert.equal(customerDetail.status, 200);
    assert.equal((await customerDetail.json()).data.description, `Provider announcement ${suffix}`);
  } finally {
    if (server.listening) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    if (postIds.length) {
      await database.runtimeAdapter.query(
        'DELETE FROM audit_logs WHERE entity_type = $1 AND entity_id = ANY($2::varchar[])',
        ['post', postIds.map(String)],
      );
      await database.runtimeAdapter.query('DELETE FROM posts WHERE id = ANY($1::bigint[])', [postIds]);
    }
    if (userIds.length) {
      await database.runtimeAdapter.query('DELETE FROM audit_logs WHERE actor_id = ANY($1::bigint[])', [userIds]);
      await database.runtimeAdapter.query('DELETE FROM user_sessions WHERE token_hash = ANY($1::varchar[])', [sessionHashes]);
      await database.runtimeAdapter.query('DELETE FROM user_roles WHERE user_id = ANY($1::bigint[])', [userIds]);
      await database.runtimeAdapter.query('DELETE FROM vendor_profiles WHERE user_id = ANY($1::bigint[])', [userIds]);
      await database.runtimeAdapter.query('DELETE FROM users WHERE id = ANY($1::bigint[])', [userIds]);
    }
    if (categoryId) await database.runtimeAdapter.query('DELETE FROM service_categories WHERE id = $1', [categoryId]);
    await database.close();
  }
});
