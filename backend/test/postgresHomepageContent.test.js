import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { test } from 'node:test';
import { createPostgresHomepageContentRouters } from '../src/routes/postgresHomepageContent.js';

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function formData({
  status = 'draft',
  title = 'Community update',
  description = 'Updated information',
  isFeatured = false,
} = {}) {
  const form = new FormData();
  form.set('title', title);
  form.set('shortDescription', description);
  form.set('fullDescription', `${description} with complete details.`);
  form.set('category', 'vendor');
  form.set('eventDate', '');
  form.set('eventLocation', '');
  form.set('displayPosition', '0');
  form.set('status', status);
  form.set('isFeatured', String(isFeatured));
  form.set('publishedAt', '');
  form.set('removeImage', 'false');
  form.set('idempotencyKey', '0adfbb36-28b7-4af4-95d8-6fa3bba4d3e2');
  form.set('image', new Blob([png], { type: 'image/png' }), 'community.png');
  return form;
}

function makeDatabase() {
  let content = null;
  let nextId = 1;
  let insertCount = 0;
  let auditCount = 0;
  const database = {
    dialect: 'postgres',
    async query(sql, values = []) {
      if (sql.includes('FROM content_categories')) return { rows: [{ id: 1 }] };
      if (sql.includes('INSERT INTO audit_logs')) {
        auditCount += 1;
        return { rows: [] };
      }
      if (sql.includes('INSERT INTO homepage_content')) {
        insertCount += 1;
        if (values[15] && content?.idempotency_key === values[15]) return { rows: [] };
        content = {
          id: nextId++,
          title: values[0],
          short_description: values[1],
          full_description: values[2],
          image_url: values[3] ? `/api/homepage-content/${nextId - 1}/image` : null,
          image_data: values[3],
          image_mime: values[4],
          image_original_name: values[5],
          image_size: values[6],
          image_sha256: values[7],
          category: values[8],
          event_date: values[9],
          event_location: values[10] || null,
          display_position: values[11],
          status: values[12],
          is_featured: values[13],
          published_at: values[12] === 'published' ? values[14] || new Date().toISOString() : values[14],
          idempotency_key: values[15],
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          created_by: values[16],
          updated_by: values[16],
          has_image: Boolean(values[3]),
        };
        return { rows: [content] };
      }
      if (sql.includes('WHERE idempotency_key = $1')) {
        return { rows: content?.idempotency_key === values[0] ? [content] : [] };
      }
      if (sql.includes('SET image_url =')) {
        return { rows: content?.id === Number(values[0]) ? [content] : [] };
      }
      if (sql.includes('SELECT id, status, image_data IS NOT NULL AS has_image')) {
        return { rows: content?.id === Number(values[0]) ? [{
          id: content.id,
          status: content.status,
          has_image: content.has_image,
        }] : [] };
      }
      if (sql.includes('UPDATE homepage_content') && sql.includes('SET status = $1')) {
        if (!content || content.id !== Number(values[2])) return { rows: [] };
        content.status = values[0];
        content.published_at = values[0] === 'published' ? new Date().toISOString() : content.published_at;
        content.updated_by = values[1];
        content.has_image = Boolean(content.image_data);
        return { rows: [content] };
      }
      if (sql.includes('SET is_featured = $1')) {
        if (!content || content.id !== Number(values[2])) return { rows: [] };
        content.is_featured = values[0];
        content.updated_by = values[1];
        return { rows: [content] };
      }
      if (sql.includes('UPDATE homepage_content SET')) {
        if (!content || content.id !== Number(values[16])) return { rows: [] };
        content = {
          ...content,
          title: values[0],
          short_description: values[1],
          full_description: values[2],
          image_url: values[17] ? `/api/homepage-content/${content.id}/image` : values[18] ? null : content.image_url,
          image_data: values[17] ? values[3] : values[18] ? null : content.image_data,
          image_mime: values[17] ? values[4] : values[18] ? null : content.image_mime,
          image_original_name: values[17] ? values[5] : values[18] ? null : content.image_original_name,
          image_size: values[17] ? values[6] : values[18] ? null : content.image_size,
          image_sha256: values[17] ? values[7] : values[18] ? null : content.image_sha256,
          category: values[8],
          event_date: values[9],
          event_location: values[10] || null,
          display_position: values[11],
          status: values[12],
          is_featured: values[13],
          published_at: values[12] === 'published' ? values[14] || content.published_at || new Date().toISOString() : values[14],
          updated_by: values[15],
          has_image: values[17] ? true : values[18] ? false : content.has_image,
          updated_at: new Date().toISOString(),
        };
        return { rows: [content] };
      }
      if (sql.includes('DELETE FROM homepage_content')) {
        if (!content || content.id !== Number(values[0])) return { rows: [] };
        const deleted = { id: content.id, title: content.title, status: content.status };
        content = null;
        return { rows: [deleted] };
      }
      if (sql.includes('SELECT image_data, image_mime FROM homepage_content')) {
        if (!content || content.id !== Number(values[0])) return { rows: [] };
        if (sql.includes("status = 'published'") && (content.status !== 'published' || !content.is_featured)) return { rows: [] };
        return { rows: content.has_image ? [{ image_data: content.image_data, image_mime: content.image_mime }] : [] };
      }
      if (sql.includes('COUNT(*)::int AS total')) {
        const visible = Boolean(content) && (!sql.includes("status = 'published'") || (content.status === 'published' && content.is_featured));
        return { rows: [{ total: visible ? 1 : 0 }] };
      }
      if (sql.includes('FROM homepage_content')) {
        if (!content) return { rows: [] };
        if (sql.includes("status = 'published'") && (content.status !== 'published' || !content.is_featured)) return { rows: [] };
        return { rows: [content] };
      }
      return { rows: [] };
    },
    inTransaction(work) {
      return work(database);
    },
    get content() { return content; },
    get insertCount() { return insertCount; },
    get auditCount() { return auditCount; },
  };
  return database;
}

async function listen(app) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

test('homepage content API supports draft, publish, edit, archive, and delete workflows', async () => {
  const database = makeDatabase();
  const routers = createPostgresHomepageContentRouters({ database });
  const app = express();
  app.use(express.json());
  app.use('/api', routers.publicRouter);
  app.use('/api/admin', (req, _res, next) => {
    req.admin = {
      id: 7,
      permissions: req.headers['x-test-permissions']
        ? req.headers['x-test-permissions'].split(',')
        : ['posts.create', 'posts.edit', 'posts.delete', 'posts.publish'],
    };
    next();
  }, routers.adminRouter);
  const { server, baseUrl } = await listen(app);

  try {
    const createResponse = await fetch(`${baseUrl}/api/admin/homepage-content`, {
      method: 'POST',
      body: formData({ isFeatured: true }),
    });
    assert.equal(createResponse.status, 201);
    const draft = (await createResponse.json()).data;
    assert.equal(draft.status, 'draft');
    assert.equal(draft.isFeatured, true);
    assert.equal(draft.category, 'vendor');
    assert.equal(draft.imageUrl, '/api/admin/homepage-content/1/image');

    const duplicateResponse = await fetch(`${baseUrl}/api/admin/homepage-content`, {
      method: 'POST',
      body: formData(),
    });
    assert.equal(duplicateResponse.status, 201);
    assert.equal((await duplicateResponse.json()).data.id, draft.id);
    assert.equal(database.insertCount, 2);
    assert.equal(database.auditCount, 1);

    const publicDrafts = await fetch(`${baseUrl}/api/homepage-content`);
    assert.equal((await publicDrafts.json()).data.length, 0);
    const hiddenDetail = await fetch(`${baseUrl}/api/homepage-content/${draft.id}`);
    assert.equal(hiddenDetail.status, 404);

    const publishOnCreate = await fetch(`${baseUrl}/api/admin/homepage-content`, {
      method: 'POST',
      headers: { 'x-test-permissions': 'posts.create' },
      body: formData({ status: 'published' }),
    });
    assert.equal(publishOnCreate.status, 403);
    assert.equal(database.insertCount, 2);

    const publishOnEdit = formData({ status: 'published' });
    publishOnEdit.delete('idempotencyKey');
    const unauthorizedPublish = await fetch(`${baseUrl}/api/admin/homepage-content/${draft.id}`, {
      method: 'PUT',
      headers: { 'x-test-permissions': 'posts.edit' },
      body: publishOnEdit,
    });
    assert.equal(unauthorizedPublish.status, 403);
    assert.equal(database.content.status, 'draft');

    const publishResponse = await fetch(`${baseUrl}/api/admin/homepage-content/${draft.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'published' }),
    });
    assert.equal(publishResponse.status, 200);
    assert.equal((await publishResponse.json()).data.status, 'published');

    const publicList = await fetch(`${baseUrl}/api/homepage-content?page=1&limit=2`);
    const publicPayload = await publicList.json();
    assert.equal(publicPayload.data.length, 1);
    assert.equal(publicList.headers.get('cache-control'), 'no-store');
    assert.equal(publicPayload.data[0].fullDescription, undefined);
    assert.equal(publicPayload.data[0].imageUrl, '/api/homepage-content/1/image');
    assert.equal(publicPayload.data[0].isFeatured, true);
    assert.equal(publicPayload.data[0].category, 'vendor');
    assert.equal(publicPayload.pagination.total, 1);
    const publicDetail = await fetch(`${baseUrl}/api/homepage-content/${draft.id}`);
    assert.equal(publicDetail.status, 200);
    assert.equal(publicDetail.headers.get('cache-control'), 'no-store');

    const unfeatureResponse = await fetch(`${baseUrl}/api/admin/homepage-content/${draft.id}/featured`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isFeatured: false }),
    });
    assert.equal(unfeatureResponse.status, 200);
    assert.equal((await unfeatureResponse.json()).data.isFeatured, false);
    assert.equal((await (await fetch(`${baseUrl}/api/homepage-content`)).json()).pagination.total, 0);
    const featureResponse = await fetch(`${baseUrl}/api/admin/homepage-content/${draft.id}/featured`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isFeatured: true }),
    });
    assert.equal(featureResponse.status, 200);
    assert.equal((await (await fetch(`${baseUrl}/api/homepage-content`)).json()).pagination.total, 1);
    const imageResponse = await fetch(`${baseUrl}/api/homepage-content/${draft.id}/image`);
    assert.equal(imageResponse.status, 200);
    assert.equal(imageResponse.headers.get('cache-control'), 'no-store');
    assert.equal(imageResponse.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await imageResponse.arrayBuffer()), png);
    const adminImageResponse = await fetch(`${baseUrl}/api/admin/homepage-content/${draft.id}/image`);
    assert.equal(adminImageResponse.status, 200);
    assert.equal(adminImageResponse.headers.get('cache-control'), 'private, no-store');

    const updateForm = formData({ status: 'published', description: 'Updated and visible information', isFeatured: true });
    updateForm.delete('idempotencyKey');
    updateForm.set('image', new Blob([png], { type: 'image/png' }), 'replacement.png');
    const updateResponse = await fetch(`${baseUrl}/api/admin/homepage-content/${draft.id}`, {
      method: 'PUT',
      body: updateForm,
    });
    assert.equal(updateResponse.status, 200);
    assert.equal((await updateResponse.json()).data.shortDescription, 'Updated and visible information');
    assert.equal(database.content.image_original_name, 'replacement.png');

    const removeForm = formData({ status: 'draft', description: 'This image will be removed' });
    removeForm.delete('image');
    removeForm.delete('idempotencyKey');
    removeForm.set('removeImage', 'true');
    const removeResponse = await fetch(`${baseUrl}/api/admin/homepage-content/${draft.id}`, {
      method: 'PUT',
      body: removeForm,
    });
    assert.equal(removeResponse.status, 200);
    assert.equal((await removeResponse.json()).data.imageUrl, null);
    assert.equal(database.content.image_data, null);
    const publishWithoutImage = await fetch(`${baseUrl}/api/admin/homepage-content/${draft.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'published' }),
    });
    assert.equal(publishWithoutImage.status, 400);

    const restoreForm = formData({ status: 'published', description: 'Republished with a replacement image' });
    restoreForm.delete('idempotencyKey');
    const restoreResponse = await fetch(`${baseUrl}/api/admin/homepage-content/${draft.id}`, {
      method: 'PUT',
      body: restoreForm,
    });
    assert.equal(restoreResponse.status, 200);
    assert.equal((await restoreResponse.json()).data.status, 'published');

    const archiveResponse = await fetch(`${baseUrl}/api/admin/homepage-content/${draft.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'archived' }),
    });
    assert.equal(archiveResponse.status, 200);
    assert.equal((await (await fetch(`${baseUrl}/api/homepage-content`)).json()).data.length, 0);
    assert.equal((await fetch(`${baseUrl}/api/homepage-content/${draft.id}`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/homepage-content/${draft.id}/image`)).status, 404);

    const deleteResponse = await fetch(`${baseUrl}/api/admin/homepage-content/${draft.id}`, { method: 'DELETE' });
    assert.equal(deleteResponse.status, 204);
    assert.equal(database.content, null);
    assert.ok(database.auditCount >= 4);
  } finally {
    server.close();
    server.closeAllConnections();
    await once(server, 'close');
  }
});

test('homepage content APIs reject invalid images and unauthenticated admin access', async () => {
  const { createApp } = await import('../src/app.js');
  const database = makeDatabase();
  const routers = createPostgresHomepageContentRouters({ database });
  const app = express();
  app.use(express.json());
  app.use('/api', routers.publicRouter);
  app.use('/api/admin', (req, _res, next) => {
    req.admin = { id: 7 };
    next();
  }, routers.adminRouter);
  const { server, baseUrl } = await listen(app);

  try {
    const invalid = formData();
    invalid.set('image', new Blob(['not an image'], { type: 'image/png' }), 'wrong.png');
    const invalidResponse = await fetch(`${baseUrl}/api/admin/homepage-content`, {
      method: 'POST',
      body: invalid,
    });
    assert.equal(invalidResponse.status, 400);
    assert.equal(database.content, null);
    const oversized = formData();
    oversized.set('image', new Blob([Buffer.alloc(5 * 1024 * 1024 + 1)], { type: 'image/png' }), 'oversized.png');
    const oversizedResponse = await fetch(`${baseUrl}/api/admin/homepage-content`, {
      method: 'POST',
      body: oversized,
    });
    assert.equal(oversizedResponse.status, 413);
    assert.equal(database.content, null);
  } finally {
    server.close();
    server.closeAllConnections();
    await once(server, 'close');
  }

  const protectedApp = createApp({ database, databaseDialect: 'postgres' });
  const protectedServer = protectedApp.listen(0, '127.0.0.1');
  await once(protectedServer, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${protectedServer.address().port}/api/admin/homepage-content`);
    assert.equal(response.status, 401);
  } finally {
    protectedServer.close();
    protectedServer.closeAllConnections();
    await once(protectedServer, 'close');
  }

  const customerDatabase = {
    dialect: 'postgres',
    async query(sql) {
      return sql.includes('NOT (r.is_admin')
        ? { rows: [{ exists: 1 }] }
        : { rows: [] };
    },
  };
  const customerApp = createApp({ database: customerDatabase, databaseDialect: 'postgres' });
  const customerServer = customerApp.listen(0, '127.0.0.1');
  await once(customerServer, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${customerServer.address().port}/api/admin/homepage-content`, {
      headers: { Cookie: 'platform_session=customer-session' },
    });
    assert.equal(response.status, 403);
  } finally {
    customerServer.close();
    customerServer.closeAllConnections();
    await once(customerServer, 'close');
  }
});
