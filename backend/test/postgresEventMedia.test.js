import assert from 'node:assert/strict';
import cookieParser from 'cookie-parser';
import express from 'express';
import { once } from 'node:events';
import { test } from 'node:test';
import { createPostgresBookingRouters } from '../src/routes/postgresBookings.js';
import { hashToken } from '../src/lib/security.js';

const sessionToken = 'event-media-organizer-session';
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);

test('event image upload enforces event ownership and public reads use signed URLs', async () => {
  const statements = [];
  const database = {
    async query(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes('FROM user_sessions s')) {
        return { rows: [{
          id: 9,
          full_name: 'Event organizer',
          email: 'organizer@example.test',
          status: 'active',
          email_verified: true,
          role: 'provider',
          is_organizer: true,
          permission_keys: [],
        }] };
      }
      if (sql.includes('FROM events WHERE id = $1 AND organizer_id = $2')) {
        return { rows: values[0] === 5 && values[1] === 9 ? [{ id: 5, status: 'draft' }] : [] };
      }
      if (sql.includes('INSERT INTO event_media')) return { rows: [{ id: 18 }] };
      if (sql.includes('FROM event_media em JOIN events e')) {
        return { rows: [{
          object_key: 'event-media/5/123e4567-e89b-42d3-a456-426614174000.png',
          status: 'active',
          published_at: null,
        }] };
      }
      return { rows: [] };
    },
    async inTransaction(work) {
      return work(this);
    },
  };
  const uploads = [];
  const signedReads = [];
  const storage = {
    async putObject(input) {
      uploads.push(input);
    },
    async getReadUrl(input) {
      signedReads.push(input);
      return 'https://r2.example.test/signed-event-image';
    },
    async deleteObject() {},
  };
  const app = express();
  app.locals.database = database;
  app.locals.databaseDialect = 'postgres';
  app.use(cookieParser());
  app.use('/api/platform', createPostgresBookingRouters({ database, storage }).platform);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/platform`;

  try {
    const cookie = `platform_session=${sessionToken}`;
    const unauthorized = await fetch(`${baseUrl}/events/6/media`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'image/png' },
      body: png,
    });
    assert.equal(unauthorized.status, 404);
    assert.equal(uploads.length, 0);

    const uploaded = await fetch(`${baseUrl}/events/5/media`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'image/png' },
      body: png,
    });
    assert.equal(uploaded.status, 201);
    assert.deepEqual((await uploaded.json()).data, {
      id: 18,
      url: '/api/platform/events/5/media/18',
    });
    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].contentType, 'image/png');
    assert.ok(statements.some(({ sql }) => sql.includes('INSERT INTO event_media')));

    const image = await fetch(`${baseUrl}/events/5/media/18`, { redirect: 'manual' });
    assert.equal(image.status, 302);
    assert.equal(image.headers.get('location'), 'https://r2.example.test/signed-event-image');
    assert.deepEqual(signedReads[0], {
      key: 'event-media/5/123e4567-e89b-42d3-a456-426614174000.png',
      expiresIn: 300,
      contentDisposition: 'inline',
    });
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
});
