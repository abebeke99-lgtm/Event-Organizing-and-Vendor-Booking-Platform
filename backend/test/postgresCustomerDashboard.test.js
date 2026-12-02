import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import test from 'node:test';
import { createPostgresBookingRouters } from '../src/routes/postgresBookings.js';

function createCustomerDashboardServer() {
  const statements = [];
  const tasks = [
    { id: 1, user_id: 7, title: 'Choose a photographer', status: 'open', created_at: '2026-12-01T10:00:00Z' },
    { id: 2, user_id: 8, title: 'Another customer task', status: 'open', created_at: '2026-12-01T11:00:00Z' },
  ];
  let nextTaskId = 3;
  const database = {
    async query(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes('WITH booking_summary AS')) {
        return {
          rows: [{
            total_bookings: 4,
            pending_bookings: 1,
            confirmed_bookings: 1,
            completed_bookings: 2,
            completed_events: 1,
            upcoming_events: 2,
            pending_quotations: 0,
            unread_messages: 0,
            unread_notifications: 0,
            outstanding_payments: '0',
            paid_payment_count: 2,
            total_paid_by_currency: [],
            wishlist_count: 3,
            open_task_count: 1,
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM customer_dashboard_tasks') && sql.includes('ORDER BY')) {
        const rows = tasks
          .filter((task) => task.user_id === Number(values[0]))
          .sort((first, second) => second.id - first.id)
          .map(({ user_id, ...task }) => task);
        return { rows, rowCount: rows.length };
      }
      if (sql.includes('INSERT INTO customer_dashboard_tasks')) {
        const row = {
          id: nextTaskId++,
          title: values[1],
          status: 'open',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        tasks.push({ ...row, user_id: Number(values[0]) });
        return { rows: [row], rowCount: 1 };
      }
      if (sql.includes('UPDATE customer_dashboard_tasks')) {
        const task = tasks.find((item) => item.id === Number(values[1]) && item.user_id === Number(values[2]));
        if (!task) return { rows: [], rowCount: 0 };
        task.status = values[0];
        task.updated_at = new Date().toISOString();
        const { user_id, ...row } = task;
        return { rows: [row], rowCount: 1 };
      }
      if (sql.includes('DELETE FROM customer_dashboard_tasks')) {
        const index = tasks.findIndex((item) => item.id === Number(values[0]) && item.user_id === Number(values[1]));
        if (index < 0) return { rows: [], rowCount: 0 };
        const [deleted] = tasks.splice(index, 1);
        return { rows: [{ id: deleted.id }], rowCount: 1 };
      }
      throw new Error(`Unexpected dashboard query: ${sql}`);
    },
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (req.get('x-no-session') !== 'true') {
      req.cookies = { platform_session: 'test-session' };
      req.platformUser = {
        id: Number(req.get('x-customer-id') || 7),
        role: req.get('x-test-role') || 'customer',
        email_verified: true,
      };
    }
    next();
  });
  app.use('/api/customer', createPostgresBookingRouters({ database }).customer);
  const server = app.listen(0, '127.0.0.1');
  return { app, server, statements };
}

test('customer dashboard tasks persist and remain scoped to the signed-in customer', async () => {
  const { server, statements } = createCustomerDashboardServer();
  await once(server, 'listening');
  const root = `http://127.0.0.1:${server.address().port}/api/customer`;
  try {
    const listed = await fetch(`${root}/tasks`);
    assert.equal(listed.status, 200);
    assert.deepEqual((await listed.json()).data.map((task) => task.title), ['Choose a photographer']);
    assert.deepEqual(statements[0].values, [7]);

    const invalid = await fetch(`${root}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '   ' }),
    });
    assert.equal(invalid.status, 400);

    const created = await fetch(`${root}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '  Confirm the venue  ' }),
    });
    assert.equal(created.status, 201);
    const createdTask = (await created.json()).data;
    assert.equal(createdTask.title, 'Confirm the venue');

    const foreignUpdate = await fetch(`${root}/tasks/2`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed' }),
    });
    assert.equal(foreignUpdate.status, 404);
    assert.deepEqual(statements.at(-1).values, ['completed', 2, 7]);

    const completed = await fetch(`${root}/tasks/1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed' }),
    });
    assert.equal(completed.status, 200);
    assert.equal((await completed.json()).data.status, 'completed');
    assert.equal((await fetch(`${root}/tasks/2`, { method: 'DELETE' })).status, 404);
    assert.equal((await fetch(`${root}/tasks/${createdTask.id}`, { method: 'DELETE' })).status, 204);
    assert.equal((await fetch(`${root}/tasks`, { headers: { 'x-test-role': 'provider' } })).status, 403);
    assert.equal((await fetch(`${root}/tasks`, { headers: { 'x-no-session': 'true' } })).status, 401);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
});

test('customer overview reports persisted wishlist, paid-item, and open-task counts', async () => {
  const { server, statements } = createCustomerDashboardServer();
  await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/customer/overview`);
    assert.equal(response.status, 200);
    const overview = (await response.json()).data;
    assert.equal(overview.totalBookings, 4);
    assert.equal(overview.paidPaymentCount, 2);
    assert.equal(overview.wishlistCount, 3);
    assert.equal(overview.openTasks, 1);
    assert.deepEqual(statements[0].values, [7]);
    assert.match(statements[0].sql, /FROM customer_dashboard_tasks WHERE user_id = \$1/);
    assert.match(statements[0].sql, /FROM favorites WHERE user_id = \$1/);
    assert.match(statements[0].sql, /FROM customer_service_favorites WHERE user_id = \$1/);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
});
