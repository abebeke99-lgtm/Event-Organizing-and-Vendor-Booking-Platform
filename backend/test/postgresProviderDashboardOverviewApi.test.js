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
            total_events: 8,
            published_events: 5,
            total_services: 4,
            active_services: 3,
            total_products: 3,
            total_bookings: 6,
            pending_requests: 2,
            revenue_this_month: '15000.00',
            average_rating: '4.50',
            confirmed_bookings: 3,
            completed_bookings: 1,
          }],
        };
      }
      if (sql.includes('date_trunc($2')) {
        return { rows: [{ period: '2026-12-01T00:00:00.000Z', revenue: '1250.00', bookings: 2, events: 1 }] };
      }
      if (sql.includes('GROUP BY b.status')) {
        return { rows: [{ status: 'accepted', count: 4 }, { status: 'requested', count: 2 }] };
      }
      if (sql.includes('LEFT JOIN events e')) {
        return {
          rows: [{
            id: '93',
            service_description: 'Wedding flowers',
            status: 'confirmed',
            created_at: '2026-12-02T10:00:00.000Z',
            quoted_amount: '2500.00',
            currency: 'ETB',
            event_title: 'Wedding',
            start_date: '2026-12-20T12:00:00.000Z',
            customer_name: 'Customer One',
          }],
        };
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
      if (sql.includes('FROM services s')) {
        return {
          rows: [{
            id: '94',
            title: 'Wedding flowers',
            category: 'Florist',
            price: '2500.00',
            currency: 'ETB',
            status: 'active',
            created_at: '2026-12-03T10:00:00.000Z',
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
      totalEvents: 8,
      publishedEvents: 5,
      totalServices: 4,
      activeServices: 3,
      totalProducts: 3,
      totalBookings: 6,
      pendingRequests: 2,
      confirmedBookings: 3,
      completedBookings: 1,
      revenueThisMonth: 15000,
      averageRating: 4.5,
    });
    assert.deepEqual(body.data.revenue, [{
      period: '2026-12-01T00:00:00.000Z',
      label: 'Dec 26',
      revenue: 1250,
      bookings: 2,
      events: 1,
    }]);
    assert.equal(body.data.pendingRequests[0].id, 90);
    assert.equal(body.data.recentBookings[0].id, 93);
    assert.equal(body.data.recentBookings[0].status, 'confirmed');
    assert.equal(body.data.upcomingEvents[0].id, 91);
    assert.equal(body.data.reviews[0].rating, 5);
    assert.equal(body.data.activity[0].type, 'booking');
    assert.equal(body.data.recentServices[0].id, 94);
    assert.equal(body.data.recentServices[0].category, 'Florist');

    assert.equal(statements.length, 10);
    const scopedQueries = statements.filter(({ sql }) => !sql.includes('FROM system_settings'));
    for (const { sql, values } of scopedQueries) {
      assert.deepEqual(values.slice(0, 1), [41]);
      assert.doesNotMatch(sql, /\?/);
      assert.match(sql, /\$1/);
    }
    assert.match(statements[1].sql, /vp\.user_id = \$1/);
    assert.match(statements[2].sql, /vp\.user_id = \$1/);
    assert.match(statements[2].sql, /booking_series AS/);
    assert.match(statements[2].sql, /WITH event_series AS/);
    assert.match(statements[2].sql, /FULL OUTER JOIN revenue_series/);
    assert.deepEqual(statements[2].values, [41, 'month', 'ETB', '12m']);
    assert.match(statements[4].sql, /vp\.user_id = \$1/);
    assert.match(statements[5].sql, /vp\.user_id = \$1/);
    assert.match(statements[6].sql, /e\.organizer_id = \$1/);
    assert.match(statements[7].sql, /vp\.user_id = \$1/);
    assert.match(statements[8].sql, /vp\.user_id = \$1/);
    assert.match(statements[9].sql, /vp\.user_id = \$1/);
    assert.match(statements[9].sql, /service_categories sc/);
    assert.match(statements[1].sql, /s\.status <> 'archived'/);
    assert.match(statements[1].sql, /AS published_events/);
    assert.match(statements[1].sql, /AS active_services/);
    assert.match(statements[1].sql, /AS completed_bookings/);
    assert.match(statements[1].sql, /p\.status <> 'archived'/);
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
