import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import test from 'node:test';
import { createPostgresCustomerDashboardRouter } from '../src/routes/postgresCustomerDashboard.js';

function createDashboardServer() {
  const statements = [];
  let permissions = ['dashboard.view'];
  const database = {
    dialect: 'postgres',
    async query(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes('AS upcoming_events')) {
        return {
          rows: [{
            upcoming_events: 2,
            active_bookings: 3,
            pending_payments: [{ amount: '1250.00', currency: 'ETB' }],
            saved_items: 4,
          }],
        };
      }
      if (sql.includes('FROM events e') && sql.includes('cover_image_url')) {
        return {
          rows: [{
            id: '18',
            title: 'Customer event',
            start_date: '2026-12-20T12:00:00.000Z',
            venue: 'City Hall',
            city: 'Addis Ababa',
            status: 'active',
            cover_image_url: '/event.jpg',
          }],
        };
      }
      if (sql.includes('activity.id')) {
        return {
          rows: [{
            id: 'payment-5',
            type: 'payment',
            title: 'Payment Pending',
            description: 'Customer event',
            created_at: '2026-12-01T10:00:00.000Z',
            amount: '1250.00',
            currency: 'ETB',
          }],
        };
      }
      if (sql.includes('FROM services s')) {
        return {
          rows: [{
            id: '27',
            title: 'Catering',
            vendor_id: '42',
            business_name: 'Local caterer',
            city: 'Addis Ababa',
            category: 'Food',
            media_id: null,
            media_service_id: null,
          }],
        };
      }
      if (sql.includes('FROM posts p')) {
        return {
          rows: [{
            id: '9',
            title: 'Platform announcement',
            description: 'Announcement description',
            summary: 'Announcement summary',
            category: 'News',
            image_url: '/announcement.jpg',
            is_featured: true,
            published_at: '2026-12-01T09:00:00.000Z',
          }],
        };
      }
      throw new Error(`Unexpected dashboard query: ${sql}`);
    },
  };
  const app = express();
  app.use((req, _res, next) => {
    req.cookies = { platform_session: 'test-session' };
    req.platformUser = { id: 21, role: 'customer', email_verified: true, permissions };
    req.permissions = permissions;
    next();
  });
  app.use('/api/customer/dashboard', createPostgresCustomerDashboardRouter({ database }));
  const server = app.listen(0, '127.0.0.1');
  return { server, statements, setPermissions(value) { permissions = value; } };
}

test('customer dashboard overview returns scoped stats and all read-only sections', async () => {
  const { server, statements, setPermissions } = createDashboardServer();
  await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/customer/dashboard/overview`);
    assert.equal(response.status, 200);
    const body = await response.json();

    assert.equal(body.success, true);
    assert.deepEqual(body.data.stats, {
      upcomingEvents: 2,
      activeBookings: 3,
      pendingPayments: [{ amount: 1250, currency: 'ETB' }],
      savedItems: 4,
    });
    assert.equal(body.data.upcomingEvents[0].id, 18);
    assert.equal(body.data.activity[0].type, 'payment');
    assert.equal(body.data.recommendations[0].vendorName, 'Local caterer');
    assert.equal(body.data.announcements[0].isFeatured, true);
    assert.equal(statements.length, 5);
    for (const { sql, values } of statements.slice(0, 4)) {
      assert.deepEqual(values, [21]);
      assert.doesNotMatch(sql, /\?/);
      assert.match(sql, /\$1/);
    }
    assert.match(statements[0].sql, /e\.organizer_id = \$1/);
    assert.match(statements[1].sql, /e\.organizer_id = \$1/);
    assert.match(statements[2].sql, /m\.sender_id = \$1 OR m\.recipient_id = \$1/);
    assert.match(statements[3].sql, /saved\.user_id = \$1/);
    assert.match(statements[4].sql, /p\.status = 'published'/);

    statements.length = 0;
    setPermissions([]);
    const forbidden = await fetch(`http://127.0.0.1:${server.address().port}/api/customer/dashboard/overview`);
    assert.equal(forbidden.status, 403);
    assert.equal(statements.length, 0);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
});
