import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { test } from 'node:test';
import { requirePlatformUser, requireProviderCapability } from '../src/middleware/requirePlatformUser.js';
import { createPostgresBookingRouters } from '../src/routes/postgresBookings.js';
import legacyPlatformRouter from '../src/routes/platform.js';

async function createAppServer(context, router, databaseDialect = 'postgres') {
  const app = express();
  app.locals.databaseDialect = databaseDialect;
  app.use(express.json());
  app.use((req, _res, next) => {
    req.cookies = { platform_session: 'test-session' };
    req.platformUser = {
      id: 8,
      role: 'provider',
      is_organizer: true,
      email_verified: true,
    };
    next();
  });
  app.use('/api/platform', router);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  return `http://127.0.0.1:${server.address().port}/api/platform/bookings`;
}

test('Provider event-management capability grants booking creation in PostgreSQL routes', async (context) => {
  let databaseCalled = false;
  const url = await createAppServer(context, createPostgresBookingRouters({
    database: {
      async query() {
        return [];
      },
      async inTransaction(callback) {
        databaseCalled = true;
        return callback({
          async query() {
            throw new Error('database reached');
          },
        });
      },
    },
  }).platform);
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ eventId: 1, serviceId: 1 }),
  });
  assert.equal(response.status, 500);
  assert.equal(databaseCalled, true);
});

test('Provider event-management capability grants booking creation in legacy routes', async (context) => {
  const url = await createAppServer(context, legacyPlatformRouter, 'mysql');
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ eventId: 1, serviceId: 1 }),
  });
  assert.equal(response.status, 500);
});

test('an unauthenticated booking request remains rejected', async (context) => {
  const app = express();
  app.use((req, _res, next) => {
    req.cookies = {};
    next();
  });
  app.post('/bookings', requirePlatformUser, (_req, res) => res.status(201).end());
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/bookings`, { method: 'POST' });
  assert.equal(response.status, 401);
});

test('a direct Provider role grants the same capabilities as the platform session', async (context) => {
  const queries = [];
  const app = express();
  app.locals.databaseDialect = 'postgres';
  app.locals.database = {
    async query(sql) {
      queries.push(sql);
      if (sql.includes("to_regclass('public.provider_role_migration_history')")) {
        return { rows: [{ history_table_exists: true }] };
      }
      if (sql.includes('FROM user_sessions s')) {
        const includesDirectProviderCapability = sql.includes(
          "LOWER(provider_assignment_role.name) = 'provider'",
        ) && sql.includes('history.provider_assignment_preexisting = TRUE');
        return {
          rows: [{
            id: 8,
            full_name: 'Benchmark Provider',
            email: 'provider@example.test',
            role: 'provider',
            status: 'active',
            email_verified: true,
            permission_keys: [],
            is_vendor: includesDirectProviderCapability,
            is_organizer: includesDirectProviderCapability,
          }],
        };
      }
      throw new Error('Unexpected database query.');
    },
  };
  app.use((req, _res, next) => {
    req.cookies = { platform_session: 'provider-session' };
    next();
  });
  app.get('/events', requireProviderCapability('events'), (_req, res) => res.sendStatus(200));
  app.get('/services', requireProviderCapability('services'), (_req, res) => res.sendStatus(200));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  assert.equal((await fetch(`${baseUrl}/events`)).status, 200);
  assert.equal((await fetch(`${baseUrl}/services`)).status, 200);
  assert.ok(queries.some((sql) => sql.includes(
    "LOWER(provider_assignment_role.name) = 'provider'",
  )));
});

test('unexpected platform database failures reach the error handler instead of becoming 401', () => {
  const appDatabase = {
    async query() {
      throw Object.assign(new Error('unexpected database failure'), { code: 'XX000' });
    },
  };
  const req = {
    app: {
      locals: {
        databaseDialect: 'postgres',
        database: appDatabase,
      },
    },
    cookies: { platform_session: 'test-session' },
  };
  const res = {
    clearCookie() {},
  };
  let nextError;
  return requirePlatformUser(req, res, (error) => {
    nextError = error;
  }).then(() => {
    assert.ok(nextError);
    assert.equal(nextError.code, 'XX000');
  });
});
