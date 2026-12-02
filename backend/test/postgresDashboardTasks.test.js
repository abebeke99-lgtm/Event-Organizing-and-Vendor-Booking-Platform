import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import test from 'node:test';
import { createPostgresDashboardTasksRouter } from '../src/routes/postgresDashboardTasks.js';

function createHarness() {
  const tasks = [];
  let nextId = 1;
  const database = {
    dialect: 'postgres',
    async query(sql, values = []) {
      if (sql.startsWith('SELECT id, title, status, created_at, updated_at')) {
        return { rows: tasks.filter((task) => task.user_id === values[0]) };
      }
      if (sql.startsWith('INSERT INTO dashboard_tasks')) {
        const row = {
          id: nextId++,
          user_id: values[0],
          title: values[1],
          status: 'open',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        tasks.push(row);
        return { rows: [row], rowCount: 1 };
      }
      if (sql.startsWith('UPDATE dashboard_tasks')) {
        const row = tasks.find((task) => task.id === values[1] && task.user_id === values[2]);
        if (!row) return { rows: [], rowCount: 0 };
        row.status = values[0];
        row.updated_at = new Date().toISOString();
        return { rows: [row], rowCount: 1 };
      }
      if (sql.startsWith('DELETE FROM dashboard_tasks')) {
        const index = tasks.findIndex((task) => task.id === values[0] && task.user_id === values[1]);
        if (index < 0) return { rows: [], rowCount: 0 };
        return { rows: [tasks.splice(index, 1)[0]], rowCount: 1 };
      }
      throw new Error(`Unexpected dashboard task query: ${sql}`);
    },
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.taskOwnerId = Number(req.get('x-user-id'));
    next();
  });
  app.use(createPostgresDashboardTasksRouter({
    database,
    resolveOwnerId: (req) => req.taskOwnerId,
  }));
  app.use((error, _req, res, _next) => {
    res.status(500).json({ error: error.message });
  });
  const server = app.listen(0, '127.0.0.1');
  return {
    server,
    async start() {
      await once(server, 'listening');
      return `http://127.0.0.1:${server.address().port}`;
    },
    async stop() {
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
    },
  };
}

test('PostgreSQL dashboard tasks persist per owner and validate task changes', async () => {
  const harness = createHarness();
  const base = await harness.start();
  const request = (path, ownerId, options = {}) => fetch(`${base}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'x-user-id': String(ownerId),
      ...options.headers,
    },
  });
  try {
    const invalid = await request('/', 7, {
      method: 'POST',
      body: JSON.stringify({ title: '   ' }),
    });
    assert.equal(invalid.status, 400);

    const created = await request('/', 7, {
      method: 'POST',
      body: JSON.stringify({ title: 'Prepare event checklist' }),
    });
    assert.equal(created.status, 201);
    const task = (await created.json()).data;
    assert.equal(task.status, 'open');

    const otherOwnerList = await request('/', 8);
    assert.deepEqual((await otherOwnerList.json()).data, []);
    const crossOwnerUpdate = await request(`/${task.id}`, 8, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'completed' }),
    });
    assert.equal(crossOwnerUpdate.status, 404);
    const invalidStatus = await request(`/${task.id}`, 7, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'blocked' }),
    });
    assert.equal(invalidStatus.status, 400);

    const completed = await request(`/${task.id}`, 7, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'completed' }),
    });
    assert.equal((await completed.json()).data.status, 'completed');
    assert.equal((await request(`/${task.id}`, 8, { method: 'DELETE' })).status, 404);
    assert.equal((await request(`/${task.id}`, 7, { method: 'DELETE' })).status, 204);
  } finally {
    await harness.stop();
  }
});
