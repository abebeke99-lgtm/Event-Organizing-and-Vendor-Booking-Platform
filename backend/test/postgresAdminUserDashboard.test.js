import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { test } from 'node:test';
import { createPostgresAdminRouter } from '../src/routes/postgresAdmin.js';

function createDatabase(role) {
  const statements = [];
  const auditValues = [];
  const database = {
    async query(sql, values = []) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      statements.push(statement);
      if (statement.startsWith('SELECT u.id, u.full_name')) {
        return {
          rows: [{
            id: 17,
            full_name: 'Test Account',
            email: 'account@example.test',
            phone: null,
            status: 'active',
            preferred_language: 'en',
            role,
          }],
        };
      }
      if (statement.startsWith('SELECT vp.id, vp.business_name, vp.description, vp.city, vp.address')) {
        return { rows: [{ id: 170, business_name: 'Test Provider', verification_status: 'verified' }] };
      }
      if (statement.startsWith('SELECT COUNT(*)::int AS count FROM services')) {
        return { rows: [{ count: 3 }] };
      }
      if (statement.startsWith('SELECT COUNT(*)::int AS count FROM events')) {
        return { rows: [{ count: 2 }] };
      }
      if (statement.startsWith('SELECT COUNT(*)::int AS count FROM bookings b')) {
        return { rows: [{ count: 4 }] };
      }
      if (statement.includes('COUNT(DISTINCT b.id)')) return { rows: [{ count: 4 }] };
      if (statement.includes('FROM notifications')) return { rows: [{ count: 1 }] };
      if (statement.includes('FROM reviews r')) return { rows: [{ count: 5 }] };
      if (statement.includes('FROM payments p')) return { rows: [{ total: '125.50' }] };
      if (statement.startsWith('INSERT INTO audit_logs')) {
        auditValues.push(...values);
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`Unexpected dashboard query: ${statement}`);
    },
    async inTransaction(work) {
      return work(this);
    },
  };
  return { database, statements, auditValues };
}

async function createDashboardServer(context, role, permissions = ['users.view']) {
  const state = createDatabase(role);
  const app = express();
  app.locals.databaseDialect = 'postgres';
  app.use((req, _res, next) => {
    req.admin = { id: 1, is_super_admin: false, permissions };
    req.user = { id: 1, role: 'admin', permissions };
    req.permissions = permissions;
    next();
  });
  app.use('/api/admin', createPostgresAdminRouter({ database: state.database }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  return {
    ...state,
    fetchDashboard: () => fetch(
      `http://127.0.0.1:${server.address().port}/api/admin/users/17/dashboard`,
    ),
  };
}

test('Admin can view an audited, read-only Provider dashboard snapshot', async (context) => {
  const { fetchDashboard, auditValues } = await createDashboardServer(
    context,
    'provider',
    ['users.view', 'payments.view'],
  );
  const response = await fetchDashboard();
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).data, {
    role: 'provider',
    profile: {
      id: 17,
      fullName: 'Test Account',
      email: 'account@example.test',
      phone: null,
      status: 'active',
      preferredLanguage: 'en',
    },
    providerProfile: {
      id: 170,
      business_name: 'Test Provider',
      verification_status: 'verified',
    },
    summary: {
      services: 3,
      events: 2,
      bookings: 4,
      unreadNotifications: 1,
      reviews: 5,
      earnings: '125.50',
    },
  });
  assert.equal(auditValues[0], 1);
  assert.equal(auditValues[1], 'admin.user_dashboard_viewed');
  assert.equal(auditValues[2], 'user');
  assert.equal(auditValues[3], '17');
  assert.equal(JSON.parse(auditValues[4]).role, 'provider');
});

test('Admin can view a Customer snapshot without querying Provider resources', async (context) => {
  const { fetchDashboard, statements } = await createDashboardServer(context, 'customer');
  const response = await fetchDashboard();
  assert.equal(response.status, 200);
  const data = (await response.json()).data;
  assert.equal(data.role, 'customer');
  assert.equal(data.providerProfile, null);
  assert.deepEqual(data.summary, { events: 2, bookings: 4, unreadNotifications: 1 });
  assert.equal(statements.some((statement) =>
    statement.includes('FROM vendor_profiles') || statement.includes('FROM services')), false);
});

test('Admin cannot use the selected-account dashboard endpoint for Admin accounts', async (context) => {
  const { fetchDashboard, statements } = await createDashboardServer(context, 'admin');
  const response = await fetchDashboard();
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), {
    error: 'Only Provider and Customer dashboards can be viewed.',
  });
  assert.equal(statements.some((statement) => statement.startsWith('INSERT INTO audit_logs')), false);
});

test('selected-account dashboard requests require the users.view permission', async (context) => {
  const { fetchDashboard, statements } = await createDashboardServer(context, 'provider', []);
  const response = await fetchDashboard();
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), {
    message: 'Access denied.',
    requiredPermission: 'users.view',
  });
  assert.deepEqual(statements, []);
});

test('Provider earnings are omitted unless the Admin has payments.view', async (context) => {
  const { fetchDashboard, statements } = await createDashboardServer(context, 'provider');
  const response = await fetchDashboard();
  assert.equal(response.status, 200);
  const data = (await response.json()).data;
  assert.equal(Object.hasOwn(data.summary, 'earnings'), false);
  assert.equal(statements.some((statement) => statement.includes('FROM payments p')), false);
});
