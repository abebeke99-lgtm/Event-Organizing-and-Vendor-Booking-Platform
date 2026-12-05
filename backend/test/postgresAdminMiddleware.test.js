import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../src/app.js';

test('PostgreSQL admin authorization never retries with legacy MySQL placeholders', async () => {
  const queries = [];
  const executions = [];
  const database = {
    dialect: 'postgres',
    async query(sql, values = []) {
      queries.push({ sql, values });
      return { rows: [], rowCount: 0 };
    },
    async execute(sql, values = []) {
      executions.push({ sql, values });
      return [[], []];
    },
  };
  const app = createApp({ database, databaseDialect: 'postgres' });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/settings`, {
      headers: { Cookie: 'platform_session=expired-or-unknown-token' },
    });

    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: 'Authentication required.' });
    assert.equal(executions.length, 0);
    assert.ok(queries.length > 0);
    assert.ok(queries.every(({ sql }) => !sql.includes('?')));
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
});

test('PostgreSQL admin authorization reports schema failures as server errors without clearing the session', async () => {
  const database = {
    dialect: 'postgres',
    async query(sql) {
      if (sql.includes('BOOL_OR(r.is_super_admin)')) {
        throw Object.assign(new Error('column roles.is_super_admin does not exist'), { code: '42703' });
      }
      return { rows: [], rowCount: 0 };
    },
  };
  const app = createApp({ database, databaseDialect: 'postgres' });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/settings`, {
      headers: { Cookie: 'admin_session=potentially-valid-session' },
    });

    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), {
      message: 'The request could not be completed.',
      code: '42703',
    });
    assert.equal(response.headers.get('set-cookie'), null);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
});
