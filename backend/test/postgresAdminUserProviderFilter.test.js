import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { test } from 'node:test';
import { createPostgresAdminRouter } from '../src/routes/postgresAdmin.js';

test('provider user filters include custom role names with the canonical provider main role', async (context) => {
  const statements = [];
  const database = {
    async query(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes('SELECT COUNT(*) AS total FROM users u')) return { rows: [{ total: '2' }] };
      if (sql.includes('COUNT(*)::int AS total_users')) {
        return { rows: [{
          total_users: 2,
          active_users: 2,
          suspended_users: 0,
          pending_users: 0,
          new_this_month: 0,
          customer_users: 12,
          organizer_users: 7,
          vendor_users: 3,
          admin_users: 1,
        }] };
      }
      if (sql.includes('SELECT u.id, u.full_name')) {
        return { rows: [{ id: 21, full_name: 'Event Organizer' }, { id: 22, full_name: 'Vendor' }] };
      }
      throw new Error(`Unexpected admin users query: ${sql}`);
    },
  };
  const app = express();
  app.locals.databaseDialect = 'postgres';
  app.use((req, _res, next) => {
    req.admin = { id: 1, is_super_admin: false, permissions: ['users.view'] };
    req.user = { id: 1, role: 'admin', permissions: ['users.view'] };
    req.permissions = ['users.view'];
    next();
  });

  await context.test('administrator user listing accepts exact pagination and sorting requests', async (context) => {
    const statements = [];
    const database = {
      async query(sql, values = []) {
        statements.push({ sql, values });
        if (sql.includes('SELECT COUNT(*) AS total FROM users u')) {
          return { rows: [{ total: '0' }] };
        }
        if (sql.includes('COUNT(*)::int AS total_users')) {
          return { rows: [{ total_users: 0, active_users: 0, suspended_users: 0, pending_users: 0, new_this_month: 0 }] };
        }
        if (sql.includes('STRING_AGG(DISTINCT r.name')) {
          return { rows: [] };
        }
        throw new Error(`Unexpected admin users query: ${sql}`);
      },
    };
    const app = express();
    app.locals.databaseDialect = 'postgres';
    app.use((req, _res, next) => {
      req.admin = { id: 1, is_super_admin: true, permissions: ['*'] };
      req.user = { id: 1, role: 'admin', permissions: ['*'] };
      req.permissions = ['*'];
      next();
    });
    app.use('/api/admin', createPostgresAdminRouter({ database }));
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    context.after(() => new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    }));
    const baseUrl = `http://127.0.0.1:${server.address().port}/api/admin/users`;

    for (const request of [
      '?page=1&pageSize=20&sortBy=created_at&sortDirection=desc',
      '?page=1&pageSize=10&sortBy=created_at&sortDirection=asc',
      '?page=2&pageSize=20&sortBy=created_at&sortDirection=desc',
    ]) {
      const response = await fetch(`${baseUrl}${request}`);
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.success, true);
      assert.deepEqual(body.data, []);
      assert.equal(body.pagination.total, 0);
    }

    const invalidSort = await fetch(`${baseUrl}?sortBy=password_hash&sortDirection=desc`);
    assert.equal(invalidSort.status, 400);
  });
  app.use('/api/admin', createPostgresAdminRouter({ database }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));

  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/admin/users?role=provider&verificationStatus=approved`,
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.data.map(({ id }) => id), [21, 22]);
  assert.deepEqual(body.roleCounts, { customer: 12, organizer: 7, vendor: 3, admin: 1 });

  const listingQuery = statements.find(({ sql }) => sql.includes('SELECT u.id, u.full_name'));
  assert.match(listingQuery.sql, /GROUP BY u\.id, vp\.id, sc\.id/);

  const countQuery = statements.find(({ sql }) => sql.includes('SELECT COUNT(*) AS total FROM users u'));
  assert.match(countQuery.sql, /LOWER\(TRIM\(filter_r\.name\)\) IN \([\s\S]*\) OR filter_r\.main_role = \$\d+/);
  assert.match(countQuery.sql, /EXISTS \([\s\S]*FROM vendor_profiles filter_vp/);
  assert.ok(countQuery.values.includes('provider'));
  assert.ok(countQuery.values.includes('verified'));

  const vendorResponse = await fetch(
    `http://127.0.0.1:${server.address().port}/api/admin/users?userType=vendor`,
  );
  assert.equal(vendorResponse.status, 200);
  const vendorTypeQuery = statements.find(({ sql }) => (
    sql.includes('SELECT COUNT(*) AS total FROM users u') && sql.includes('type_vp.user_id = u.id')
  ));
  assert.ok(vendorTypeQuery);
});
