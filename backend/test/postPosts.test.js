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
import { ADMIN_TEST_PERMISSION_KEYS } from './adminPermissionFixture.js';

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
  author_name: 'Post Provider',
  business_name: 'EventHub Events',
  published_at: '2026-11-25T10:00:00.000Z',
  view_count: 7,
  created_at: '2026-11-25T09:00:00.000Z',
  updated_at: '2026-11-25T09:00:00.000Z',
};

let server;
let origin;
let calls;
let storedPost;
let auditActions;
let auditActors;
const storedObjects = new Map();
const postStorage = {
  async putObject({ key, body, contentType }) {
    storedObjects.set(key, { body: Buffer.from(body), contentType });
  },
  async getObject({ key }) {
    const object = storedObjects.get(key);
    if (!object) throw new Error('Stored test image not found.');
    return object;
  },
  async deleteObject({ key }) {
    storedObjects.delete(key);
  },
};

before(async () => {
  calls = [];
  auditActions = [];
  auditActors = [];
  const database = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.includes('FROM content_categories')) {
        return { rows: values[0] === 'Announcement' ? [{ id: 1 }] : [] };
      }
      if (sql.startsWith('INSERT INTO audit_logs')) {
        auditActions.push(values[1]);
        auditActors.push(values[0]);
        return { rows: [] };
      }
      if (sql.includes('information_schema.columns')) return { rows: [{ available: true }] };
      if (sql.includes('FROM users u')) {
        if (values.includes(hashToken('admin-session'))) {
          return { rows: [{
            id: 1,
            full_name: 'Administrator',
            email: 'admin@example.invalid',
            status: 'active',
            roles: 'admin',
            permission_keys: ADMIN_TEST_PERMISSION_KEYS,
          }] };
        }
        if (values.includes(hashToken('editor-session'))) {
          return { rows: [{
            id: 2,
            full_name: 'Content Editor',
            email: 'editor@example.invalid',
            status: 'active',
            roles: 'admin',
            permission_keys: ['content.view', 'content.create', 'content.edit'],
          }] };
        }
        return { rows: [] };
      }
      if (sql.includes('AND NOT (r.is_admin')) return { rows: [{ id: 21 }] };
      if (sql.includes('FROM user_sessions s')) {
        if (values.includes(hashToken('provider-session'))) {
          return { rows: [{
            id: 21,
            full_name: 'Post Provider',
            role: 'provider',
            permission_keys: ['dashboard.view', 'posts.manage_own'],
          }] };
        }
        if (values.includes(hashToken('other-provider-session'))) {
          return { rows: [{
            id: 22,
            full_name: 'Other Provider',
            role: 'provider',
            permission_keys: ['dashboard.view', 'posts.manage_own'],
          }] };
        }
        if (values.includes(hashToken('provider-without-posts-session'))) {
          return { rows: [{
            id: 23,
            full_name: 'Restricted Provider',
            role: 'provider',
            permission_keys: ['dashboard.view'],
          }] };
        }
        return {
          rows: [{
            id: 21,
            full_name: 'Customer',
            role: 'customer',
            permission_keys: [],
          }],
        };
      }
      if (sql.includes('COUNT(*)')) {
        const total = sql.includes('author_id = $1')
          ? Number(Boolean(storedPost && Number(storedPost.author_id) === Number(values[0])))
          : 1;
        return { rows: [{ total }] };
      }
      if (sql.startsWith('SELECT * FROM posts WHERE author_id = $1 AND idempotency_key = $2')) {
        return {
          rows: storedPost && Number(storedPost.author_id) === Number(values[0])
            && storedPost.idempotency_key === values[1] ? [storedPost] : [],
        };
      }
      if (sql.startsWith('SELECT * FROM posts WHERE author_id = $1')) {
        return { rows: storedPost && Number(storedPost.author_id) === Number(values[0]) ? [storedPost] : [] };
      }
      if (sql.startsWith('SELECT * FROM posts WHERE id = $1 AND author_id = $2')) {
        return {
          rows: storedPost && Number(storedPost.id) === Number(values[0])
            && Number(storedPost.author_id) === Number(values[1]) ? [storedPost] : [],
        };
      }
      if (sql.startsWith('SELECT image_object_keys FROM posts WHERE id = $1')) {
        const ownsPost = sql.includes('author_id = $2');
        return {
          rows: storedPost && Number(storedPost.id) === Number(values[0])
            && (!ownsPost || Number(storedPost.author_id) === Number(values[1]))
            ? [{ image_object_keys: storedPost.image_object_keys || [] }]
            : [],
        };
      }
      if (sql.startsWith('INSERT INTO posts')) {
        const providerInsert = sql.includes("'draft', FALSE, $5, NULL, $6");
        storedPost = {
          ...publishedPost,
          id: 10,
          title: values[0],
          description: values[1],
          summary: values[2] || values[1].slice(0, 197),
          category: values[3],
          image_url: providerInsert ? null : values[4],
          status: providerInsert ? 'draft' : values[5],
          is_featured: providerInsert ? false : values[6],
          author_id: providerInsert ? values[4] : values[7],
          post_type: providerInsert ? values[5] : 'business',
          price: providerInsert ? values[6] : null,
          currency: providerInsert ? values[7] : 'ETB',
          availability: providerInsert ? values[8] : '',
          business_contact: providerInsert ? values[9] : '',
          location: providerInsert ? values[10] : '',
          visibility: providerInsert ? values[11] : 'public',
          approval_status: providerInsert ? 'draft' : values[5] === 'published' ? 'approved' : 'draft',
          image_object_keys: providerInsert ? JSON.parse(values[12]) : [],
          idempotency_key: providerInsert ? values[13] : null,
          published_at: providerInsert ? null : values[5] === 'published' ? new Date().toISOString() : null,
          view_count: 0,
        };
        return { rows: [storedPost] };
      }
      if (sql.startsWith('SELECT status, category, is_featured, image_url')) {
        if (sql.includes('author_id = $2') && Number(storedPost?.author_id) !== Number(values[1])) {
          return { rows: [] };
        }
        return { rows: storedPost ? [{
          status: storedPost.status,
          category: storedPost.category,
          is_featured: storedPost.is_featured,
          image_url: storedPost.image_url,
          image_object_keys: storedPost.image_object_keys || [],
        }] : [] };
      }
      if (sql.startsWith('SELECT status, approval_status, promotion_status')) {
        if (Number(storedPost?.author_id) !== Number(values[1])) return { rows: [] };
        return { rows: storedPost ? [{
          status: storedPost.status,
          approval_status: storedPost.approval_status,
          promotion_status: storedPost.promotion_status || 'none',
          visibility: storedPost.visibility || 'public',
        }] : [] };
      }
      if (sql.startsWith('SELECT status, approval_status FROM posts')) {
        if (Number(storedPost?.author_id) !== Number(values[1])) return { rows: [] };
        return { rows: storedPost ? [{
          status: storedPost.status,
          approval_status: storedPost.approval_status,
        }] : [] };
      }
      if (sql.startsWith('SELECT status FROM posts')) {
        if (sql.includes('author_id = $2') && Number(storedPost?.author_id) !== Number(values[1])) {
          return { rows: [] };
        }
        return { rows: storedPost ? [{ status: storedPost.status }] : [] };
      }
      if (sql.startsWith('SELECT status, published_at FROM posts')) {
        if (sql.includes('author_id = $2') && Number(storedPost?.author_id) !== Number(values[1])) {
          return { rows: [] };
        }
        return { rows: storedPost ? [{ status: storedPost.status, published_at: storedPost.published_at }] : [] };
      }
      if (sql.startsWith('WITH visible_post AS')) {
        const current = storedPost || publishedPost;
        return {
          rows: current.status === 'published' ? [{
            ...current,
            author_name: current.author_name || 'Post Provider',
            business_name: current.business_name || 'EventHub Events',
            view_count: Number(current.view_count || 0) + 1,
          }] : [],
        };
      }
      if (sql.startsWith('UPDATE posts SET view_count = view_count + 1')) {
        const current = storedPost || publishedPost;
        const updated = { ...current, view_count: Number(current.view_count || 0) + 1 };
        if (storedPost) storedPost = updated;
        return { rows: [updated] };
      }
      if (sql.startsWith('UPDATE posts SET title')) {
        const providerUpdate = sql.includes('AND author_id = $14');
        if (providerUpdate && Number(storedPost?.author_id) !== Number(values[13])) {
          return { rows: [] };
        }
        storedPost = providerUpdate ? {
          ...storedPost,
          title: values[0],
          description: values[1],
          summary: values[2] || values[1].slice(0, 197),
          category: values[3],
          post_type: values[4],
          price: values[5],
          currency: values[6],
          availability: values[7],
          business_contact: values[8],
          location: values[9],
          visibility: values[10],
          image_object_keys: JSON.parse(values[11]),
          status: 'draft',
          approval_status: 'draft',
          published_at: null,
        } : {
          ...storedPost,
          title: values[0],
          description: values[1],
          summary: values[2] || values[1].slice(0, 197),
          category: values[3],
          image_url: values[4] || storedPost.image_url,
          status: providerUpdate ? storedPost.status : values[5],
          is_featured: sql.includes('is_featured = $7') ? values[6] : storedPost.is_featured,
          published_at: providerUpdate ? storedPost.published_at
            : values[5] === 'published' ? storedPost.published_at || new Date().toISOString() : null,
        };
        return { rows: [storedPost] };
      }
      if (sql.startsWith("UPDATE posts SET approval_status = 'pending'")) {
        if (Number(storedPost?.id) !== Number(values[0]) || Number(storedPost?.author_id) !== Number(values[1])) {
          return { rows: [] };
        }
        storedPost = { ...storedPost, approval_status: 'pending', rejection_reason: null };
        return { rows: [storedPost] };
      }
      if (sql.startsWith("UPDATE posts SET promotion_status = 'requested'")) {
        storedPost = {
          ...storedPost,
          promotion_status: 'requested',
          promotion_request_note: values[0],
        };
        return { rows: [storedPost] };
      }
      if (sql.startsWith('UPDATE posts SET status')) {
        const ownerIndex = sql.includes('AND author_id = $3') ? 2 : null;
        if (ownerIndex !== null && Number(storedPost?.author_id) !== Number(values[ownerIndex])) {
          return { rows: [] };
        }
        storedPost = {
          ...storedPost,
          status: values[0],
          approval_status: sql.includes("approval_status = CASE")
            ? values[0] === 'published' ? 'approved' : storedPost.approval_status
            : storedPost.approval_status,
          published_at: values[0] === 'published'
            ? storedPost.published_at || new Date().toISOString()
            : values[0] === 'archived' ? storedPost.published_at : null,
        };
        return { rows: [storedPost] };
      }
      if (sql.startsWith('UPDATE posts SET is_featured')) {
        storedPost = { ...storedPost, is_featured: !storedPost.is_featured };
        return { rows: [storedPost] };
      }
      if (sql.startsWith('DELETE FROM posts')) {
        if (sql.includes('author_id = $2') && Number(storedPost?.author_id) !== Number(values[1])) {
          return { rows: [] };
        }
        const deleted = storedPost;
        storedPost = null;
        return { rows: deleted ? [{
          id: deleted.id,
          image_url: deleted.image_url,
          image_object_keys: deleted.image_object_keys || [],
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
  const routers = createPostRouters({ database, storage: postStorage });
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.locals.databaseDialect = 'postgres';
  app.locals.database = database;
  app.use('/api/public', routers.publicRouter);
  app.use('/api/customer/posts', requirePlatformRole('customer'), routers.customerRouter);
  app.use('/api/provider', requirePlatformRole('provider'), routers.providerRouter);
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
  assert.equal(body.data[0].authorName, 'Post Provider');
  assert.equal(body.data[0].businessName, 'EventHub Events');
  assert.deepEqual(body.pagination, { page: 2, limit: 4, total: 1, totalPages: 1 });
  assert.equal(calls.length, 2);
  assert.match(calls[0].sql, /status = 'published'/);
  assert.match(calls[0].sql, /post\.published_at IS NOT NULL AND post\.published_at <= NOW\(\)/);
  assert.match(calls[0].sql, /post\.is_featured DESC, post\.published_at DESC/);
  assert.deepEqual(calls[0].values, ['News', 4, 4]);
});

test('customer feed stays published-only and sorts by newest publication date', async () => {
  calls.length = 0;
  const response = await fetch(`${origin}/api/customer/posts?sort=latest`, {
    headers: { Cookie: 'platform_session=customer-session' },
  });
  assert.equal(response.status, 200);
  const listQuery = calls.find(({ sql }) => sql.startsWith('SELECT post.*'));
  assert.ok(listQuery);
  assert.match(listQuery.sql, /post\.status = 'published'/);
  assert.match(listQuery.sql, /post\.published_at IS NOT NULL AND post\.published_at <= NOW\(\)/);
  assert.match(listQuery.sql, /ORDER BY post\.published_at DESC, post\.id DESC/);

  const invalidStatus = await fetch(`${origin}/api/customer/posts?status=draft`, {
    headers: { Cookie: 'platform_session=customer-session' },
  });
  assert.equal(invalidStatus.status, 400);
  const anonymousCustomerFeed = await fetch(`${origin}/api/customer/posts`);
  assert.equal(anonymousCustomerFeed.status, 401);
});

test('public detail and customer GET expose only the read-only post handlers', async () => {
  const publicResponse = await fetch(`${origin}/api/public/posts/9`);
  assert.equal(publicResponse.status, 200);
  const publicPost = (await publicResponse.json()).data;
  assert.equal(publicPost.description, 'Full post text');
  assert.equal(publicPost.viewCount, 8);
  assert.equal(publicPost.businessName, 'EventHub Events');
  assert.equal(publicPost.authorName, 'Post Provider');
  assert.ok(calls.some(({ sql }) => sql.startsWith('WITH visible_post AS') && sql.includes('UPDATE posts SET view_count = view_count + 1')));

  const customerResponse = await fetch(`${origin}/api/customer/posts/9`, { headers: { Cookie: 'platform_session=customer-session' } });
  assert.equal(customerResponse.status, 200);
  assert.equal((await customerResponse.json()).data.id, 9);

  for (const [method, url] of [
    ['POST', `${origin}/api/public/posts`],
    ['POST', `${origin}/api/admin/posts`],
    ['PUT', `${origin}/api/customer/posts/9`],
    ['PATCH', `${origin}/api/customer/posts/9/publish`],
    ['DELETE', `${origin}/api/customer/posts/9`],
    ['GET', `${origin}/api/customer/posts/manage`],
    ['POST', `${origin}/api/customer/posts/manage`],
    ['PUT', `${origin}/api/customer/posts/manage/9`],
    ['DELETE', `${origin}/api/customer/posts/manage/9`],
  ]) {
    const response = await fetch(url, {
      method,
      headers: url.includes('/api/customer/') || url.includes('/api/admin/') ? { Cookie: 'platform_session=customer-session' } : {},
    });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'Access denied.' });
  }
});

test('public details hide draft, rejected, archived, and unpublished posts', async () => {
  const originalPost = storedPost;
  for (const status of ['draft', 'rejected', 'archived']) {
    storedPost = { ...publishedPost, status, published_at: null };
    const response = await fetch(`${origin}/api/public/posts/9`);
    assert.equal(response.status, 404, `${status} posts must not be readable`);
  }
  storedPost = originalPost;
});

test('admin can create, edit, publish, feature, and delete an uploaded post', async () => {
  const cookie = { Cookie: 'admin_session=admin-session' };
  const makeForm = (title, filename, status = 'draft') => {
    const form = new FormData();
    form.set('title', title);
    form.set('description', `${title} description`);
    form.set('category', 'Announcement');
    form.set('status', status);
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

  const archivedResponse = await fetch(`${origin}/api/admin/posts/${created.id}/archive`, { method: 'PATCH', headers: cookie });
  assert.equal((await archivedResponse.json()).data.status, 'archived');
  assert.ok(auditActions.includes('post.archived'));
  const archivedListResponse = await fetch(`${origin}/api/admin/posts?status=archived`, { headers: cookie });
  assert.equal(archivedListResponse.status, 200);
  assert.deepEqual((await archivedListResponse.json()).capabilities, { archiving: true, viewCounts: true });
  assert.ok(calls.some(({ sql, values }) => sql.includes('status = $1') && values[0] === 'archived'));
  const restoredResponse = await fetch(`${origin}/api/admin/posts/${created.id}/archive`, { method: 'PATCH', headers: cookie });
  assert.equal((await restoredResponse.json()).data.status, 'draft');
  assert.ok(auditActions.includes('post.unarchived'));

  const deleteResponse = await fetch(`${origin}/api/admin/posts/${created.id}`, { method: 'DELETE', headers: cookie });
  assert.equal(deleteResponse.status, 204);
  assert.ok(auditActions.includes('post.deleted'));
  await assert.rejects(access(replacementFile));

  const publishedCreateResponse = await fetch(`${origin}/api/admin/posts`, {
    method: 'POST',
    headers: cookie,
    body: makeForm('Published post', 'published.png', 'published'),
  });
  assert.equal(publishedCreateResponse.status, 201);
  const publishedPostResult = (await publishedCreateResponse.json()).data;
  assert.equal(publishedPostResult.status, 'published');
  const publishedDeleteResponse = await fetch(`${origin}/api/admin/posts/${publishedPostResult.id}`, {
    method: 'DELETE',
    headers: cookie,
  });
  assert.equal(publishedDeleteResponse.status, 204);
  await assert.rejects(access(path.join(POST_UPLOADS_DIRECTORY, path.basename(publishedPostResult.imageUrl))));
});

test('post editors cannot publish or archive without the publish permission', async () => {
  const editorCookie = { Cookie: 'admin_session=editor-session' };
  const form = new FormData();
  form.set('title', 'Unauthorized publish');
  form.set('description', 'This post must remain unpublished.');
  form.set('category', 'Announcement');
  form.set('status', 'published');
  form.set('is_featured', 'false');
  const createResponse = await fetch(`${origin}/api/admin/posts`, {
    method: 'POST',
    headers: editorCookie,
    body: form,
  });
  assert.equal(createResponse.status, 403);
  assert.deepEqual(await createResponse.json(), {
    message: 'Access denied.',
    requiredPermission: 'posts.publish',
  });

  const archiveResponse = await fetch(`${origin}/api/admin/posts/9/archive`, {
    method: 'PATCH',
    headers: editorCookie,
  });
  assert.equal(archiveResponse.status, 403);
  assert.deepEqual(await archiveResponse.json(), {
    message: 'Access denied.',
    requiredPermission: 'posts.publish',
  });

  const publishResponse = await fetch(`${origin}/api/admin/posts/9/publish`, {
    method: 'PATCH',
    headers: editorCookie,
  });
  assert.equal(publishResponse.status, 403);
  assert.deepEqual(await publishResponse.json(), {
    message: 'Access denied.',
    requiredPermission: 'posts.publish',
  });
});

test('providers manage only their own posts and cannot feature them or bypass the posts permission', async () => {
  const providerCookie = { Cookie: 'platform_session=provider-session' };
  const makeForm = (title, featured) => {
    const form = new FormData();
    form.set('title', title);
    form.set('description', `${title} description`);
    form.set('category', 'Announcement');
    if (featured !== undefined) form.set('is_featured', String(featured));
    return form;
  };

  const createdResponse = await fetch(`${origin}/api/provider/posts`, {
    method: 'POST',
    headers: providerCookie,
    body: makeForm('Provider announcement'),
  });
  assert.equal(createdResponse.status, 201);
  const created = (await createdResponse.json()).data;
  assert.equal(created.authorId, 21);
  assert.equal(created.isFeatured, false);
  assert.equal(created.status, 'draft');
  assert.equal(created.publishedAt, null);
  assert.ok(calls.some(({ sql, values }) => sql.startsWith('INSERT INTO posts')
    && sql.includes("'draft', FALSE, $5, NULL, $6") && values[4] === 21));
  assert.equal(auditActors.at(-1), 21);

  const listResponse = await fetch(`${origin}/api/provider/posts`, { headers: providerCookie });
  assert.equal(listResponse.status, 200);
  assert.equal((await listResponse.json()).data[0].authorId, 21);
  assert.ok(calls.some(({ sql, values }) => sql.startsWith('SELECT * FROM posts WHERE author_id = $1')
    && values[0] === 21));

  const editResponse = await fetch(`${origin}/api/provider/posts/${created.id}`, {
    method: 'PUT',
    headers: providerCookie,
    body: makeForm('Updated provider announcement'),
  });
  assert.equal(editResponse.status, 200);
  const editedPost = (await editResponse.json()).data;
  assert.equal(editedPost.title, 'Updated provider announcement');
  assert.equal(editedPost.status, 'draft');

  const otherProviderCookie = { Cookie: 'platform_session=other-provider-session' };
  const otherProviderListResponse = await fetch(`${origin}/api/provider/posts`, { headers: otherProviderCookie });
  assert.equal(otherProviderListResponse.status, 200);
  assert.deepEqual((await otherProviderListResponse.json()).data, []);
  assert.ok(calls.some(({ sql, values }) => sql.startsWith('SELECT * FROM posts WHERE author_id = $1')
    && values[0] === 22));

  for (const [method, suffix, body] of [
    ['GET', `/${created.id}`],
    ['PUT', `/${created.id}`, makeForm('Unauthorized edit')],
    ['DELETE', `/${created.id}`],
  ]) {
    const response = await fetch(`${origin}/api/provider/posts${suffix}`, {
      method,
      headers: otherProviderCookie,
      ...(body ? { body } : {}),
    });
    assert.equal(response.status, 404, `${method} ${suffix} should not reveal or modify another provider's post`);
  }

  const publishResponse = await fetch(`${origin}/api/provider/posts/${created.id}/publish`, {
    method: 'PATCH',
    headers: providerCookie,
  });
  assert.equal(publishResponse.status, 403);
  assert.equal((await publishResponse.json()).error, 'Only Administrators can publish posts.');
  assert.equal(storedPost.status, 'draft');

  const maliciousPublishForm = makeForm('Provider self-publish');
  maliciousPublishForm.set('status', 'published');
  const maliciousPublishResponse = await fetch(`${origin}/api/provider/posts`, {
    method: 'POST',
    headers: providerCookie,
    body: maliciousPublishForm,
  });
  assert.equal(maliciousPublishResponse.status, 400);

  const featuredResponse = await fetch(`${origin}/api/provider/posts/${created.id}/feature`, {
    method: 'PATCH',
    headers: providerCookie,
  });
  assert.equal(featuredResponse.status, 403);

  const submitResponse = await fetch(`${origin}/api/provider/posts/${created.id}/submit`, {
    method: 'POST',
    headers: providerCookie,
  });
  assert.equal(submitResponse.status, 202);
  assert.equal((await submitResponse.json()).data.approvalStatus, 'pending');
  assert.equal(storedPost.status, 'draft');
  assert.equal(storedPost.is_featured, false);

  const otherProviderSubmit = await fetch(`${origin}/api/provider/posts/${created.id}/submit`, {
    method: 'POST',
    headers: otherProviderCookie,
  });
  assert.equal(otherProviderSubmit.status, 404);

  const adminPublish = await fetch(`${origin}/api/admin/posts/${created.id}/publish`, {
    method: 'PATCH',
    headers: { Cookie: 'admin_session=admin-session' },
  });
  assert.equal(adminPublish.status, 200);
  assert.equal((await adminPublish.json()).data.approvalStatus, 'approved');
  assert.equal(storedPost.is_featured, false);
  const promotionRequest = await fetch(`${origin}/api/provider/posts/${created.id}/promotion-requests`, {
    method: 'POST',
    headers: { ...providerCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ placement: 'featured' }),
  });
  assert.equal(promotionRequest.status, 202);
  const promotion = (await promotionRequest.json()).data;
  assert.equal(promotion.promotionStatus, 'requested');
  assert.equal(promotion.isFeatured, false, 'a promotion request must not activate placement');
  const otherProviderPromotion = await fetch(`${origin}/api/provider/posts/${created.id}/promotion-requests`, {
    method: 'POST',
    headers: { ...otherProviderCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ placement: 'featured' }),
  });
  assert.equal(otherProviderPromotion.status, 404);

  const maliciousCreateResponse = await fetch(`${origin}/api/provider/posts`, {
    method: 'POST',
    headers: providerCookie,
    body: makeForm('Provider featured post', true),
  });

  assert.equal(maliciousCreateResponse.status, 400);

  const restrictedResponse = await fetch(`${origin}/api/provider/posts`, {
    headers: { Cookie: 'platform_session=provider-without-posts-session' },
  });
  assert.equal(restrictedResponse.status, 403);

  const anonymousResponse = await fetch(`${origin}/api/provider/posts`);
  assert.equal(anonymousResponse.status, 401);
});

test('provider post uploads persist multiple images securely and idempotent retries reuse the post', async () => {
  const providerCookie = { Cookie: 'platform_session=provider-session' };
  const idempotencyKey = '1c153982-a946-46ba-bc00-6636bb0909c9';
  const makeForm = () => {
    const form = new FormData();
    form.set('title', 'Provider image post');
    form.set('description', 'A post with two uploaded images.');
    form.set('category', 'Announcement');
    form.set('postType', 'product');
    form.set('price', '120');
    form.set('currency', 'ETB');
    for (const [name, bytes] of [
      ['first.png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
      ['second.png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
    ]) {
      form.append('images', new Blob([Buffer.from(bytes)], { type: 'image/png' }), name);
    }
    return form;
  };
  const create = () => fetch(`${origin}/api/provider/posts`, {
    method: 'POST',
    headers: { ...providerCookie, 'Idempotency-Key': idempotencyKey },
    body: makeForm(),
  });

  const firstResponse = await create();
  assert.equal(firstResponse.status, 201);
  const firstPost = (await firstResponse.json()).data;
  assert.equal(firstPost.imageUrls.length, 2);
  assert.equal(firstPost.postType, 'product');
  assert.equal(firstPost.price, 120);
  assert.equal(storedObjects.size, 2);
  const originalKeys = [...storedPost.image_object_keys];

  const duplicateResponse = await create();
  assert.equal(duplicateResponse.status, 200);
  assert.equal((await duplicateResponse.json()).data.id, firstPost.id);
  assert.equal(storedObjects.size, 2);

  const reorderedForm = new FormData();
  reorderedForm.set('title', 'Provider image post');
  reorderedForm.set('description', 'A post with reordered images.');
  reorderedForm.set('category', 'Announcement');
  reorderedForm.set('postType', 'product');
  reorderedForm.set('price', '120');
  reorderedForm.set('currency', 'ETB');
  reorderedForm.set('imageOrder', JSON.stringify(['upload:0', 'existing:1', 'existing:0']));
  reorderedForm.append('images', new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], {
    type: 'image/png',
  }), 'new.png');
  const reorderResponse = await fetch(`${origin}/api/provider/posts/${firstPost.id}`, {
    method: 'PUT',
    headers: providerCookie,
    body: reorderedForm,
  });
  assert.equal(reorderResponse.status, 200);
  const reorderedPost = (await reorderResponse.json()).data;
  assert.equal(reorderedPost.imageUrls.length, 3);
  assert.notEqual(storedPost.image_object_keys[0], originalKeys[0]);
  assert.equal(storedPost.image_object_keys[1], originalKeys[1]);
  assert.equal(storedPost.image_object_keys[2], originalKeys[0]);
  assert.equal(storedObjects.size, 3);

  const invalidOrderForm = new FormData();
  invalidOrderForm.set('title', 'Provider image post');
  invalidOrderForm.set('description', 'An invalid image ordering request.');
  invalidOrderForm.set('category', 'Announcement');
  invalidOrderForm.set('imageOrder', JSON.stringify(['existing:0', 'existing:0']));
  const invalidOrderResponse = await fetch(`${origin}/api/provider/posts/${firstPost.id}`, {
    method: 'PUT',
    headers: providerCookie,
    body: invalidOrderForm,
  });
  assert.equal(invalidOrderResponse.status, 400);
  assert.equal(storedObjects.size, 3);

  const providerImage = await fetch(`${origin}${firstPost.imageUrls[0]}`, { headers: providerCookie });
  assert.equal(providerImage.status, 200);
  assert.equal(providerImage.headers.get('content-type'), 'image/png');
  const crossProviderImage = await fetch(`${origin}${firstPost.imageUrls[0]}`, {
    headers: { Cookie: 'platform_session=other-provider-session' },
  });
  assert.equal(crossProviderImage.status, 404);

  const deleteResponse = await fetch(`${origin}/api/provider/posts/${firstPost.id}`, {
    method: 'DELETE',
    headers: providerCookie,
  });
  assert.equal(deleteResponse.status, 204);
  assert.equal(storedObjects.size, 0);
});

test('posts migration adds persisted views and an archived lifecycle state', async () => {
  const migration = await readFile(new URL('../src/database/migrations/040_posts_archive_view_count.sql', import.meta.url), 'utf8');
  assert.match(migration, /ADD COLUMN view_count BIGINT NOT NULL DEFAULT 0/);
  assert.match(migration, /CHECK \(view_count >= 0\)/);
  assert.match(migration, /status IN \('draft', 'published', 'archived'\)/);
  assert.match(migration, /CREATE INDEX idx_posts_recommended/);
});
