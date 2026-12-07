import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { test } from 'node:test';
import { requireAdminRequestPermission } from '../src/lib/rbac.js';
import { requireAdmin } from '../src/middleware/requireAdmin.js';
import { createPostgresAdminRouter } from '../src/routes/postgresAdmin.js';

function createResponse() {
  return {
    statusCode: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test('dashboard API guard denies unpermissioned Admins and allows dashboard.view and Super Administrators', () => {
  const request = {
    method: 'GET',
    originalUrl: '/api/admin/dashboard/overview',
  };

  const deniedResponse = createResponse();
  let deniedNext = false;
  requireAdminRequestPermission({
    ...request,
    admin: { id: 2, is_super_admin: false, permissions: [] },
    user: { role: 'admin', permissions: [] },
  }, deniedResponse, () => { deniedNext = true; });
  assert.equal(deniedResponse.statusCode, 403);
  assert.equal(deniedNext, false);

  let permittedNext = false;
  requireAdminRequestPermission({
    ...request,
    admin: { id: 2, is_super_admin: false, permissions: ['dashboard.view'] },
    user: { role: 'admin', permissions: ['dashboard.view'] },
  }, createResponse(), () => { permittedNext = true; });
  assert.equal(permittedNext, true);

  let superAdminNext = false;
  requireAdminRequestPermission({
    ...request,
    admin: { id: 1, is_super_admin: true, permissions: ['*'] },
    user: { role: 'admin', permissions: ['*'] },
  }, createResponse(), () => { superAdminNext = true; });
  assert.equal(superAdminNext, true);
});

test('dashboard endpoint returns 403 when an authenticated Admin lacks dashboard.view', async (context) => {
  const app = express();
  app.locals.databaseDialect = 'postgres';
  app.use((req, _res, next) => {
    req.admin = { id: 2, is_super_admin: false, permissions: [] };
    req.user = { role: 'admin', permissions: [] };
    req.permissions = [];
    next();
  });
  app.use('/api/admin', createPostgresAdminRouter({
    database: {
      async query() {
        throw new Error('dashboard queries should not run when access is denied');
      },
    },
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));

  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/admin/dashboard/overview`,
  );
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), {
    message: 'Access denied.',
    requiredPermission: 'dashboard.view',
  });
});

test('unauthenticated dashboard requests return 401', async (context) => {
  const app = express();
  app.locals.databaseDialect = 'postgres';
  app.use('/api/admin', createPostgresAdminRouter({
    database: { async query() { return { rows: [] }; } },
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));

  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/admin/dashboard/overview`,
  );
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'Authentication required.' });
});

test('Super Administrator cannot modify protected Administrator role permissions', async (context) => {
  const role = {
    id: 7,
    name: 'Admin',
    description: 'Administrator role',
    is_admin: true,
    is_super_admin: false,
    is_active: true,
    created_at: '2026-01-01T00:00:00.000Z',
  };
  const permissions = [
    { id: 1, permission_key: 'admin:*' },
    { id: 2, permission_key: 'dashboard.view' },
  ];
  let assignedPermissionKeys = ['admin:*'];

  const database = {
    async inTransaction(work) {
      return work(this);
    },
    async query(sql, values = []) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      if (statement.startsWith('SELECT pg_advisory_xact_lock')) return { rows: [] };
      if (statement.startsWith('SELECT id, name, is_admin, is_super_admin, is_active FROM roles')) {
        return { rows: [{ ...role }] };
      }
      if (statement.startsWith('SELECT id, name, description, is_admin, is_super_admin, main_role, is_active, created_at FROM roles')) {
        return { rows: [{ ...role }] };
      }
      if (statement.startsWith('UPDATE roles SET name = $1, description = $2, is_active = $3')) {
        return { rows: [], rowCount: 1 };
      }
      if (statement.includes('SELECT id, permission_key FROM permissions WHERE permission_key = ANY')) {
        return {
          rows: permissions.filter((permission) => values[0].includes(permission.permission_key)),
        };
      }
      if (statement.includes('SELECT p.permission_key FROM role_permissions rp')) {
        return { rows: assignedPermissionKeys.map((permission_key) => ({ permission_key })) };
      }
      if (statement.includes('SELECT permission_key FROM permissions WHERE permission_key NOT IN')) {
        return { rows: permissions.filter(({ permission_key }) => permission_key !== 'admin:*') };
      }
      if (statement.startsWith('DELETE FROM role_permissions')) {
        assignedPermissionKeys = [];
        return { rows: [], rowCount: 1 };
      }
      if (statement.startsWith('INSERT INTO role_permissions')) {
        const permission = permissions.find((entry) => entry.id === values[1]);
        assignedPermissionKeys.push(permission.permission_key);
        return { rows: [], rowCount: 1 };
      }
      if (statement.startsWith('INSERT INTO audit_logs')) return { rows: [], rowCount: 1 };
      throw new Error(`Unexpected permission assignment query: ${statement}`);
    },
  };

  const app = express();
  app.locals.databaseDialect = 'postgres';
  app.use(express.json());
  app.use((req, _res, next) => {
    req.admin = { id: 1, is_super_admin: true, permissions: ['*'] };
    req.user = { role: 'admin', permissions: ['*'] };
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
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/admin`;
  const permissionsUrl = `${baseUrl}/roles/7/permissions`;

  const beforeAssignment = await fetch(permissionsUrl);
  assert.equal(beforeAssignment.status, 200);
  assert.deepEqual((await beforeAssignment.json()).data.permission_keys, []);

  const assignment = await fetch(`${baseUrl}/roles/7`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: role.name,
      description: role.description,
      is_active: role.is_active,
      permission_keys: ['dashboard.view'],
    }),
  });
  assert.equal(assignment.status, 409, await assignment.text());
  assert.deepEqual(assignedPermissionKeys, ['admin:*']);

  const afterAssignment = await fetch(permissionsUrl);
  assert.equal(afterAssignment.status, 200);
  const result = (await afterAssignment.json()).data;
  assert.deepEqual(result.permission_keys, []);
  assert.ok(result.allowed_permission_keys.includes('dashboard.view'));
  assert.equal(result.allowed_permission_keys.includes('admin:*'), false);

  const wildcardAssignment = await fetch(`${baseUrl}/roles/7`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: role.name,
      description: role.description,
      is_active: role.is_active,
      permission_keys: ['admin:*'],
    }),
  });
  assert.equal(wildcardAssignment.status, 409);
  assert.deepEqual(assignedPermissionKeys, ['admin:*']);
});
