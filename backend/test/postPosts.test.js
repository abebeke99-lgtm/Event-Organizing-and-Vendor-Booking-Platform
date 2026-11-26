import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import express from 'express';
import cookieParser from 'cookie-parser';
import { createServer } from 'node:http';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createPostRouters, POST_UPLOADS_DIRECTORY } from '../src/routes/postPosts.js';
import { requireAdmin } from '../src/middleware/requireAdmin.js';
import { requirePlatformRole } from '../src/middleware/requirePlatformUser.js';
import { hashToken } from '../src/lib/security.js';

const publishedPost = {
  id: 9,
  title: 'A published update',
  description: 'Full post text',
  summary: 'Short summary',
  category: 'News',
  image_url: null,
  status: 'published',
  is_featured: true,
  author_id: null,
  published_at: '2026-11-25T10:00:00.000Z',
  created_at: '2026-11-25T09:00:00.000Z',
  updated_at: '2026-11-25T09:00:00.000Z',
};

let server;
let origin;
let calls;
let storedPost;
let auditActions;

before(async () => {
  calls = [];
  auditActions = [];
  const database = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.startsWith('INSERT INTO audit_logs')) {
        auditActions.push(values[1]);
        return { rows: [] };
      }
      if (sql.includes('FROM users u')) {
        return values.includes(hashToken('admin-session'))
          ? { rows: [{ id: 1, full_name: 'Administrator', email: 'admin@example.invalid', status: 'active', roles: 'admin' }] }
          : { rows: [] };
      }
      if (sql.includes('AND NOT (r.is_admin')) return { rows: [{ id: 21 }] };
      if (sql.includes('FROM user_sessions s')) {
        return { rows: [{ id: 21, full_name: 'Customer', role: 'customer', permission_keys: [] }] };
      }
      if (sql.includes('COUNT(*)')) return { rows: [{ total: 1 }] };
      if (sql.startsWith('INSERT INTO posts')) {
        storedPost = {
          ...publishedPost,
          id: 10,
          title: values[0],
          description: values[1],
          summary: values[2] || values[1].slice(0, 197),
          category: values[3],
          image_url: values[4],
          status: values[5],
          is_featured: values[6],
          author_id: values[7],
          published_at: values[5] === 'published' ? new Date().toISOString() : null,
        };
        return { rows: [storedPost] };
      }
      if (sql.startsWith('SELECT status, category, is_featured, image_url')) {
        return { rows: storedPost ? [{
          status: storedPost.status,
          category: storedPost.category,
          is_featured: storedPost.is_featured,
          image_url: storedPost.image_url,
        }] : [] };
      }
      if (sql.startsWith('SELECT status FROM posts')) {
        return { rows: storedPost ? [{ status: storedPost.status }] : [] };
      }
      if (sql.startsWith('UPDATE posts SET title')) {
        storedPost = {
          ...storedPost,
          title: values[0],
          description: values[1],
          summary: values[2] || values[1].slice(0, 197),
          category: values[3],
          image_url: values[4] || storedPost.image_url,
          status: values[5],
          is_featured: values[6],
          published_at: values[5] === 'published' ? storedPost.published_at || new Date().toISOString() : null,
        };
        return { rows: [storedPost] };
      }
      if (sql.startsWith('UPDATE posts SET status')) {
        storedPost = { ...storedPost, status: values[0], published_at: values[0] === 'published' ? new Date().toISOString() : null };
        return { rows: [storedPost] };
      }
      if (sql.startsWith('UPDATE posts SET is_featured')) {
        storedPost = { ...storedPost, is_featured: !storedPost.is_featured };
        return { rows: [storedPost] };
      }
      if (sql.startsWith('DELETE FROM posts')) {
        const deleted = storedPost;
        storedPost = null;
        return { rows: deleted ? [{
          id: deleted.id,
          image_url: deleted.image_url,
          status: deleted.status,
          category: deleted.category,
        }] : [] };
      }
      return { rows: storedPost ? [storedPost] : [publishedPost] };
    },
    async inTransaction(work) {
      return work({ query: this.query.bind(this) });
    },
  };
  const routers = createPostRouters({ database });
  const app = express();
  app.use(cookieParser());
  app.locals.databaseDialect = 'postgres';
  app.locals.database = database;
  app.use('/api/public', routers.publicRouter);
  app.use('/api/customer/posts', requirePlatformRole('customer'), routers.customerRouter);
  app.use('/api/admin', requireAdmin, routers.adminRouter);
  server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server?.listening) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test('public feed returns published, featured-filtered posts with PostgreSQL pagination', async () => {
  const response = await fetch(`${origin}/api/public/posts?featured=true&category=News&page=2&limit=4`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.data[0].id, 9);
  assert.equal(body.data[0].isFeatured, true);
  assert.deepEqual(body.pagination, { page: 2, limit: 4, total: 1, totalPages: 1 });
  assert.equal(calls.length, 2);
  assert.match(calls[0].sql, /status = 'published'/);
  assert.match(calls[0].sql, /is_featured DESC, published_at DESC/);
  assert.deepEqual(calls[0].values, ['News', 4, 4]);
});

test('public detail and customer GET expose only the read-only post handlers', async () => {
  const publicResponse = await fetch(`${origin}/api/public/posts/9`);
  assert.equal(publicResponse.status, 200);
  assert.equal((await publicResponse.json()).data.description, 'Full post text');

  const customerResponse = await fetch(`${origin}/api/customer/posts/9`, { headers: { Cookie: 'platform_session=customer-session' } });
  assert.equal(customerResponse.status, 200);
  assert.equal((await customerResponse.json()).data.id, 9);

  for (const [method, url] of [
    ['POST', `${origin}/api/public/posts`],
    ['POST', `${origin}/api/admin/posts`],
    ['PUT', `${origin}/api/customer/posts/9`],
    ['PATCH', `${origin}/api/customer/posts/9/publish`],
    ['DELETE', `${origin}/api/customer/posts/9`],
  ]) {
    const response = await fetch(url, {
      method,
      headers: url.includes('/api/customer/') || url.includes('/api/admin/') ? { Cookie: 'platform_session=customer-session' } : {},
    });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'Access denied.' });
  }
});

test('admin can create, edit, publish, feature, and delete an uploaded post', async () => {
  const cookie = { Cookie: 'admin_session=admin-session' };
  const makeForm = (title, filename) => {
    const form = new FormData();
    form.set('title', title);
    form.set('description', `${title} description`);
    form.set('category', 'Announcement');
    form.set('status', 'draft');
    form.set('is_featured', 'false');
    form.set('image', new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: 'image/png' }), filename);
    return form;
  };

  const createdResponse = await fetch(`${origin}/api/admin/posts`, { method: 'POST', headers: cookie, body: makeForm('First post', 'first.png') });
  assert.equal(createdResponse.status, 201);
  assert.ok(calls.some(({ sql }) => sql.startsWith('INSERT INTO posts') && sql.includes("CASE WHEN $6::varchar = 'published'")));
  assert.ok(auditActions.includes('post.created'));
  const created = (await createdResponse.json()).data;
  assert.equal(created.status, 'draft');
  const firstFile = path.join(POST_UPLOADS_DIRECTORY, path.basename(created.imageUrl));
  assert.ok((await readFile(firstFile)).length > 0);

  const editedResponse = await fetch(`${origin}/api/admin/posts/${created.id}`, { method: 'PUT', headers: cookie, body: makeForm('Updated post', 'second.png') });
  assert.equal(editedResponse.status, 200);
  assert.ok(calls.some(({ sql }) => sql.startsWith('UPDATE posts SET title') && sql.includes("CASE WHEN $6::varchar = 'published'")));
  assert.ok(auditActions.includes('post.updated'));
  const edited = (await editedResponse.json()).data;
  assert.equal(edited.title, 'Updated post');
  await assert.rejects(access(firstFile));
  const replacementFile = path.join(POST_UPLOADS_DIRECTORY, path.basename(edited.imageUrl));
  assert.ok((await readFile(replacementFile)).length > 0);

  const publishedResponse = await fetch(`${origin}/api/admin/posts/${created.id}/publish`, { method: 'PATCH', headers: cookie });
  assert.equal(publishedResponse.status, 200);
  assert.ok(calls.some(({ sql }) => sql.startsWith('UPDATE posts SET status') && sql.includes("CASE WHEN $1::varchar = 'published'")));
  assert.ok(auditActions.includes('post.published'));
  assert.equal((await publishedResponse.json()).data.status, 'published');
  const unpublishedResponse = await fetch(`${origin}/api/admin/posts/${created.id}/publish`, { method: 'PATCH', headers: cookie });
  assert.equal((await unpublishedResponse.json()).data.status, 'draft');
  assert.ok(auditActions.includes('post.unpublished'));
  const featuredResponse = await fetch(`${origin}/api/admin/posts/${created.id}/feature`, { method: 'PATCH', headers: cookie });
  assert.equal((await featuredResponse.json()).data.isFeatured, true);
  assert.ok(auditActions.includes('post.featured'));
  const unfeaturedResponse = await fetch(`${origin}/api/admin/posts/${created.id}/feature`, { method: 'PATCH', headers: cookie });
  assert.equal((await unfeaturedResponse.json()).data.isFeatured, false);
  assert.ok(auditActions.includes('post.unfeatured'));

  const deleteResponse = await fetch(`${origin}/api/admin/posts/${created.id}`, { method: 'DELETE', headers: cookie });
  assert.equal(deleteResponse.status, 204);
  assert.ok(auditActions.includes('post.deleted'));
  await assert.rejects(access(replacementFile));
});
