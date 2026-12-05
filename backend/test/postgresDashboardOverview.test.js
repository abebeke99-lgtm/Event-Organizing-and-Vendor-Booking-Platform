import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createPostgresAdminRouter } from '../src/routes/postgresAdmin.js';

test('overview route validates ranges and uses centralized error handling on query failure', async (context) => {
  const app = express();
  app.locals.databaseDialect = 'postgres';
  app.use((req, res, next) => {
    req.admin = { id: 1, role: 'admin' };
    req.user = { role: 'admin', permissions: ['dashboard.view'] };
    req.permissions = ['dashboard.view'];
    next();
  });
  app.use('/api/admin', createPostgresAdminRouter({
    database: {
      async query() {
        throw new Error('database unavailable');
      },
    },
  }));
  app.use((error, _req, res, _next) => {
    res.status(500).json({ message: 'The request could not be completed.' });
  });
  const server = app.listen(0);
  context.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}/api/admin/dashboard/overview`;

  const invalidRange = await fetch(`${baseUrl}?range=custom&from=2026-10-30`);
  assert.equal(invalidRange.status, 400);

  const failedQuery = await fetch(`${baseUrl}?range=today`);
  assert.equal(failedQuery.status, 500);
  assert.deepEqual(await failedQuery.json(), { message: 'The request could not be completed.' });
});

test('overview route supports 7, 30, and 90 day presets for authenticated administrators', async (context) => {
  const app = express();
  app.locals.databaseDialect = 'postgres';
  app.use((req, res, next) => {
    req.admin = { id: 1, role: 'admin' };
    req.user = { role: 'admin', permissions: ['dashboard.view'] };
    req.permissions = ['dashboard.view'];
    next();
  });
  app.use('/api/admin', createPostgresAdminRouter({
    database: {
      async query(sql) {
        if (/FROM (?:payments|refund_requests)/i.test(sql)) {
          throw new Error('Financial data must not be queried without payments.view.');
        }
        if (sql.includes('FROM system_settings')) return { rows: [] };
        if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
        if (sql.includes('AS administrators')) {
          return { rows: [{ total: 4, administrators: 1, customers: 1, providers: 2 }] };
        }
        if (sql.includes('FROM visible_vendor_profiles') && sql.includes('AS pending')) {
          return { rows: [{ total: 2, verified: 1, pending: 1 }] };
        }
        if (sql.includes('FROM events') && sql.includes('AS published')) {
          return { rows: [{ total: 1, published: 1, upcoming: 1 }] };
        }
        if (sql.includes('FROM visible_bookings') && sql.includes('AS pending')) {
          return { rows: [{ total: 1, pending: 0, confirmed: 1, completed: 0, cancelled: 0 }] };
        }
        if (sql.includes('FROM visible_services')) return { rows: [{ total: 0, pending: 0 }] };
        if (sql.includes('AS events') && sql.includes('AS bookings') && sql.includes('AS users')
          && !sql.includes('LEFT JOIN event_totals')) {
          return { rows: [{ events: 0, bookings: 0, users: 0 }] };
        }
        if (sql.includes('AS period')) return { rows: [] };
        if (sql.includes('FROM (') && sql.includes('activity')) return { rows: [] };
        if (sql.includes('AS payment_status')) return { rows: [] };
        if (sql.includes('WHERE start_date >= CURRENT_DATE')) return { rows: [] };
        throw new Error(`Unexpected dashboard query: ${sql}`);
      },
    },
  }));
  const server = app.listen(0);
  context.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}/api/admin/dashboard/overview`;

  const heartbeat = await fetch(`http://127.0.0.1:${address.port}/api/admin/dashboard/heartbeat`, {
    method: 'POST',
  });
  assert.equal(heartbeat.status, 200);

  for (const range of ['7days', '30days', '90days', 'year']) {
    const response = await fetch(`${baseUrl}?range=${range}`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.ok(body.data);
    assert.ok(body.data.users);
    assert.equal(body.data.systemStatus.backend.status, 'connected');
    assert.equal(body.data.systemStatus.database.status, 'connected');
    assert.equal(body.data.systemStatus.frontend.status, 'connected');
    assert.equal(Object.hasOwn(body.data, 'payments'), false);
    assert.equal(Object.hasOwn(body.data, 'revenue'), false);
    assert.equal(Object.hasOwn(body.data.charts, 'revenue'), false);
  }

  const cachedResponse = await fetch(`${baseUrl}?range=7days`);
  assert.equal(cachedResponse.status, 200);
  const cachedBody = await cachedResponse.json();
  assert.equal(cachedBody.data.systemStatus.database.status, 'connected');
  assert.equal(cachedBody.data.systemStatus.frontend.status, 'connected');
});

test('dashboard heartbeat requires dashboard.view and returns a server timestamp', async (context) => {
  const app = express();
  app.locals.databaseDialect = 'postgres';
  app.use((req, res, next) => {
    req.admin = { id: 1, role: 'admin' };
    req.user = { role: 'admin', permissions: ['dashboard.view'] };
    req.permissions = ['dashboard.view'];
    next();
  });
  app.use('/api/admin', createPostgresAdminRouter({
    database: {
      async query() {
        throw new Error('Heartbeat should not query the database.');
      },
    },
  }));
  const server = app.listen(0, '127.0.0.1');
  context.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  await new Promise((resolve) => server.once('listening', resolve));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/dashboard/heartbeat`, {
    method: 'POST',
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.data.status, 'connected');
  assert.ok(Number.isFinite(Date.parse(body.data.lastCheck)));
  assert.equal(app.locals.dashboardFrontendHeartbeat, body.data.lastCheck);
});
