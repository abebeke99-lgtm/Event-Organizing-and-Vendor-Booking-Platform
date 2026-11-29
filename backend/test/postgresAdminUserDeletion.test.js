import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { once } from 'node:events';
import { createPostgresAdminRouter } from '../src/routes/postgresAdmin.js';

test('PostgreSQL admin deletion authorizes, soft-deletes, and revokes sessions', async () => {
  const statements = [];
  let target = { id: 2, status: 'active', is_super_admin: false };
  let permissions = ['users.delete'];
  const database = {
    async query(sql, values = []) {
      statements.push({ sql, values });
      return { rows: [] };
    },
    async inTransaction(work) {
      return work({
        async query(sql, values = []) {
          statements.push({ sql, values });
          if (sql.includes('SELECT u.id, u.status')) return { rows: target ? [target] : [] };
          return { rows: [], rowCount: 1 };
        },
      });
    },
  };
  const app = express();
  app.use('/api/admin', (req, _res, next) => {
    req.admin = { id: 1 };
    req.user = { id: 1, permissions };
    next();
  }, createPostgresAdminRouter({ database }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');

  async function removeUser(id) {
    return fetch(`http://127.0.0.1:${server.address().port}/api/admin/users/${id}`, { method: 'DELETE' });
  }

  try {
    permissions = [];
    assert.equal((await removeUser(2)).status, 403);

    permissions = ['users.delete'];
    assert.equal((await removeUser(1)).status, 409);

    target = { id: 2, status: 'active', is_super_admin: true };
    assert.equal((await removeUser(2)).status, 409);

    target = { id: 2, status: 'active', is_super_admin: false };
    const response = await removeUser(2);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { data: { id: 2, deleted: true } });
    const softDelete = statements.find(({ sql }) => sql.includes("SET status = 'suspended', deleted_at = NOW()"));
    assert.deepEqual(softDelete?.values, [2]);
    assert.ok(statements.some(({ sql }) => sql.includes('DELETE FROM user_sessions WHERE user_id = $1')));
    assert.ok(statements.some(({ sql }) => sql.includes('DELETE FROM admin_sessions WHERE user_id = $1')));
    assert.ok(statements.some(({ sql }) => sql.includes("INSERT INTO audit_logs")));
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
});
