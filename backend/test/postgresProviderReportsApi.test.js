import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import test from 'node:test';
import { createPostgresProviderDashboardRouter } from '../src/routes/postgresProviderDashboard.js';

const reportPermissions = [
  'dashboard.reports',
  'events.view_own',
  'services.view',
  'services.manage_own',
  'bookings.view_own',
  'payments.view_own',
];

function createReportsServer(initialPermissions = reportPermissions) {
  const statements = [];
  let user = { id: 41, role: 'provider', permissions: initialPermissions };
  const database = {
    dialect: 'postgres',
    async query(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes('SELECT customer_id, COUNT(*)::int AS bookings')) {
        return {
          rows: [{
            customer_id: '51',
            bookings: 3,
            last_activity: '2026-03-20T12:00:00.000Z',
            full_name: 'Private Customer',
            email: 'private@example.test',
          }],
        };
      }
      if (sql.includes('AS repeat_customers')) {
        return { rows: [{ total: 2, new_customers: 1, active_customers: 2, repeat_customers: 1 }] };
      }
      if (sql.includes('COUNT(DISTINCT e.organizer_id)::int AS total,')) {
        return { rows: [{ total: 1, new_customers: 0, active: 1 }] };
      }
      if (sql.includes('AS total_events')) {
        return {
          rows: [{
            total_events: 8,
            published_events: 5,
            draft_events: 1,
            completed_events: 2,
            event_registrations: 31,
            event_attendance: 18,
          }],
        };
      }
      if (sql.includes('AS total_services')) {
        return { rows: [{ total_services: 4, active_services: 3 }] };
      }
      if (sql.includes('AS total_bookings')) {
        return {
          rows: [{
            total_bookings: 6,
            pending_bookings: 2,
            confirmed_bookings: 3,
            completed_bookings: 1,
            total_customers: 2,
            new_customers: 1,
            active_customers: 2,
            booking_success_rate: '66.7',
          }],
        };
      }
      if (sql.includes('AS total_products')) {
        return { rows: [{ total_products: 3, product_orders: 4, product_requests: 7 }] };
      }
      if (sql.includes('AS gross_revenue')) {
        return {
          rows: [{
            currency: 'ETB',
            gross_revenue: '2500.00',
            net_revenue: '2250.00',
            refunds: '250.00',
            successful_payments: 4,
            pending_payments: 1,
            failed_payments: 1,
          }],
        };
      }
      if (sql.includes('AS event_categories')) {
        return {
          rows: [{
            event_categories: [],
            service_categories: [],
            products: [],
            customers: [],
            vendors: [],
          }],
        };
      }
      return { rows: [] };
    },
  };
  const app = express();
  app.use((req, _res, next) => {
    req.platformUser = user;
    next();
  });
  app.use('/api/provider/dashboard', createPostgresProviderDashboardRouter({ database }));
  const server = app.listen(0, '127.0.0.1');
  return {
    server,
    statements,
    setUser(value) { user = value; },
  };
}

async function closeServer(server) {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
}

test('provider reports return real scoped summaries and support the selected report section', async () => {
  const { server, statements } = createReportsServer();
  await once(server, 'listening');
  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/provider/dashboard/reports?section=overview&dateFrom=2026-03-01&dateTo=2026-03-31`,
    );
    assert.equal(response.status, 200);
    const body = await response.json();

    assert.equal(body.success, true);
    assert.deepEqual(body.data.summary, {
      totalEvents: 8,
      publishedEvents: 5,
      draftEvents: 1,
      completedEvents: 2,
      eventRegistrations: 31,
      eventAttendance: 18,
      totalServices: 4,
      activeServices: 3,
      totalBookings: 6,
      pendingBookings: 2,
      confirmedBookings: 3,
      completedBookings: 1,
      totalCustomers: 2,
      newCustomers: 1,
      activeCustomers: 2,
      repeatCustomers: 1,
      totalProducts: 3,
      productOrders: 4,
      productRequests: 7,
      bookingSuccessRate: 66.7,
      revenueByCurrency: [{ currency: 'ETB', amount: 2250 }],
    });
    assert.deepEqual(body.data.access, {
      events: true,
      services: true,
      bookings: true,
      finance: true,
      customers: true,
      products: true,
    });
    assert.equal(body.data.financeAvailability.commissionsConfigured, false);
    assert.equal(body.data.financeAvailability.payoutsConfigured, false);
    assert.ok(statements.length > 5);
    for (const { sql, values } of statements) {
      assert.equal(values[0], 41);
      assert.doesNotMatch(sql, /\?/);
      const parameterCount = [...sql.matchAll(/\$(\d+)/g)]
        .reduce((highest, match) => Math.max(highest, Number(match[1])), 0);
      assert.equal(values.length, parameterCount, 'SQL bind values must match the highest parameter index');
      if (values.length >= 10) {
        assert.match(sql, /report_parameters AS \(SELECT \$1::bigint AS parameter_1/);
      }
    }
    assert.ok(statements.some(({ sql }) => sql.includes('e.organizer_id = $1')));
    assert.ok(statements.some(({ sql }) => sql.includes('vp.user_id = $1')));
    assert.ok(statements.some(({ sql }) => (
      sql.includes("DATE_TRUNC('month', u.created_at)")
      && sql.includes('COUNT(DISTINCT ca.customer_id)')
    )), 'customer growth must reflect registration dates for scoped customers');
  } finally {
    await closeServer(server);
  }
});

test('provider report filters are validated before any database query', async () => {
  const { server, statements } = createReportsServer();
  await once(server, 'listening');
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/provider/dashboard/reports`;
    const invalidRange = await fetch(`${base}?dateFrom=2026-01-01&dateTo=2027-01-02`);
    const invalidStatus = await fetch(`${base}?dateFrom=2026-03-01&dateTo=2026-03-31&bookingStatus=unknown`);
    const invalidPageSize = await fetch(`${base}?dateFrom=2026-03-01&dateTo=2026-03-31&pageSize=501`);
    assert.equal(invalidRange.status, 400);
    assert.equal(invalidStatus.status, 400);
    assert.equal(invalidPageSize.status, 400);
    assert.equal(statements.length, 0);
  } finally {
    await closeServer(server);
  }
});

test('provider reports allow bounded large pages for complete exports', async () => {
  const { server } = createReportsServer();
  await once(server, 'listening');
  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/provider/dashboard/reports?dateFrom=2026-03-01&dateTo=2026-03-31&pageSize=500`,
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.data.pagination.pageSize, 500);
  } finally {
    await closeServer(server);
  }
});

test('provider report API enforces report and section permissions', async () => {
  const { server, statements, setUser } = createReportsServer([]);
  await once(server, 'listening');
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/provider/dashboard/reports`;
    const params = '?dateFrom=2026-03-01&dateTo=2026-03-31';
    const denied = await fetch(`${base}${params}`);
    assert.equal(denied.status, 403);
    assert.equal(statements.length, 0);

    setUser({ id: 41, role: 'provider', permissions: ['dashboard.reports'] });
    const deniedSection = await fetch(`${base}${params}&section=finance`);
    assert.equal(deniedSection.status, 403);
    assert.equal(statements.length, 0);

    const overview = await fetch(`${base}${params}`);
    assert.equal(overview.status, 200);
    const body = await overview.json();
    assert.equal(body.data.access.events, false);
    assert.equal(body.data.access.finance, false);
    assert.equal(body.data.summary.totalEvents, 0);
    assert.equal(statements.some(({ sql }) => sql.includes('FROM events e')), false);
    assert.equal(statements.some(({ sql }) => sql.includes('FROM payments p')), false);
  } finally {
    await closeServer(server);
  }
});

test('customer reports use anonymized rows and never return account contact details', async () => {
  const { server } = createReportsServer();
  await once(server, 'listening');
  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/provider/dashboard/reports?section=customers&dateFrom=2026-03-01&dateTo=2026-03-31`,
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.data.details.rows, [{
      label: 'Customer #51',
      bookings: 3,
      lastBooking: '2026-03-20T12:00:00.000Z',
    }]);
    assert.doesNotMatch(JSON.stringify(body), /Private Customer|private@example\.test/);
  } finally {
    await closeServer(server);
  }
});
