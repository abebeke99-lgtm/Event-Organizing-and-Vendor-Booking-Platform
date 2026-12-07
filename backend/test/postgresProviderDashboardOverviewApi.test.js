import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import test from 'node:test';
import { createPostgresProviderDashboardRouter } from '../src/routes/postgresProviderDashboard.js';

function createDashboardServer() {
  const statements = [];
  let user = { id: 41, role: 'provider', permissions: ['dashboard.view'] };
  const database = {
    dialect: 'postgres',
    async query(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes('FROM system_settings')) {
        return { rows: [{ setting_key: 'platform_currency', setting_value: 'ETB' }] };
      }
      if (sql.includes('AS total_bookings')) {
        return {
          rows: [{
            total_bookings: 6,
            pending_requests: 2,
            revenue_this_month: '15000.00',
            average_rating: '4.50',
          }],
        };
      }
      if (sql.includes('date_trunc($2')) {
        return { rows: [{ period: '2026-12-01T00:00:00.000Z', revenue: '1250.00', bookings: 2 }] };
      }
      if (sql.includes('GROUP BY b.status')) {
        return { rows: [{ status: 'accepted', count: 4 }, { status: 'requested', count: 2 }] };
      }
      if (sql.includes('AS customer_name') && sql.includes('b.quoted_amount')) {
        return {
          rows: [{
            id: '90',
            service_description: 'Wedding flowers',
            quoted_amount: '2500.00',
            currency: 'ETB',
            created_at: '2026-12-01T10:00:00.000Z',
            event_title: 'Wedding',
            start_date: '2026-12-20T12:00:00.000Z',
            customer_name: 'Customer One',
          }],
        };
      }
      if (sql.includes('FROM events e')) {
        return {
          rows: [{
            id: '91',
            title: 'Provider event',
            start_date: '2026-12-20T12:00:00.000Z',
            city: 'Addis Ababa',
            venue: 'City Hall',
            status: 'active',
          }],
        };
      }
      if (sql.includes('FROM reviews r') && sql.includes('r.comment')) {
        return {
          rows: [{
            id: '92',
            rating: 5,
            comment: 'Excellent service',
            created_at: '2026-12-02T10:00:00.000Z',
            customer_name: 'Customer One',
            service_description: 'Wedding flowers',
          }],
        };
      }
      if (sql.includes('FROM (') && sql.includes(') activity')) {
        return {
          rows: [{
            id: 'booking-90',
            type: 'booking',
            title: 'New booking request',
            description: 'Wedding flowers',
            created_at: '2026-12-02T10:00:00.000Z',
          }],
        };
      }
      throw new Error(`Unexpected dashboard query: ${sql}`);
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

test('provider dashboard overview returns scoped data using the selected range', async () => {
  const { server, statements } = createDashboardServer();
  await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/provider/dashboard/overview?range=12m`);
    assert.equal(response.status, 200);
    const body = await response.json();

    assert.equal(body.success, true);
    assert.equal(body.data.currency, 'ETB');
    assert.deepEqual(body.data.stats, {
      totalBookings: 6,
      pendingRequests: 2,
      revenueThisMonth: 15000,
      averageRating: 4.5,
    });
    assert.deepEqual(body.data.revenue, [{
      period: '2026-12-01T00:00:00.000Z',
      label: 'Dec 26',
      revenue: 1250,
      bookings: 2,
    }]);
    assert.equal(body.data.pendingRequests[0].id, 90);
    assert.equal(body.data.upcomingEvents[0].id, 91);
    assert.equal(body.data.reviews[0].rating, 5);
    assert.equal(body.data.activity[0].type, 'booking');

    assert.equal(statements.length, 8);
    const scopedQueries = statements.filter(({ sql }) => !sql.includes('FROM system_settings'));
    for (const { sql, values } of scopedQueries) {
      assert.deepEqual(values.slice(0, 1), [41]);
      assert.doesNotMatch(sql, /\?/);
      assert.match(sql, /\$1/);
    }
    assert.match(statements[1].sql, /vp\.user_id = \$1/);
    assert.match(statements[2].sql, /vp\.user_id = \$1/);
    assert.match(statements[2].sql, /WITH booking_series AS/);
    assert.match(statements[2].sql, /FULL OUTER JOIN revenue_series USING \(period\)/);
    assert.deepEqual(statements[2].values, [41, 'month', 'ETB', '12m']);
    assert.match(statements[4].sql, /vp\.user_id = \$1/);
    assert.match(statements[5].sql, /e\.organizer_id = \$1/);
    assert.match(statements[6].sql, /vp\.user_id = \$1/);
    assert.match(statements[7].sql, /vp\.user_id = \$1/);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
});

test('provider dashboard requires the dashboard permission and validates the range before querying', async () => {
  const { server, statements, setUser } = createDashboardServer();
  await once(server, 'listening');
  try {
    setUser({ id: 41, role: 'provider', permissions: [] });
    const forbidden = await fetch(`http://127.0.0.1:${server.address().port}/api/provider/dashboard/overview`);
    assert.equal(forbidden.status, 403);
    assert.equal(statements.length, 0);

    setUser({ id: 41, role: 'provider', permissions: ['dashboard.view'] });
    const invalidRange = await fetch(`http://127.0.0.1:${server.address().port}/api/provider/dashboard/overview?range=90d`);
    assert.equal(invalidRange.status, 400);
    assert.equal(statements.length, 0);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
});

test('provider dashboard rejects non-provider users without querying provider data', async () => {
  const { server, statements, setUser } = createDashboardServer();
  await once(server, 'listening');
  try {
    setUser({ id: 41, role: 'customer', permissions: ['dashboard.view'] });
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/provider/dashboard/overview`);
    assert.equal(response.status, 403);
    assert.equal(statements.length, 0);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
});
