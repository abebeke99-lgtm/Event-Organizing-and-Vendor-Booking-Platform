import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { hashToken } from '../src/lib/security.js';
import { loadNeonTestEnvironment } from '../src/lib/neonTestEnvironment.js';
import { createPostgresDatabase } from '../src/postgresDb.js';

const integrationEnabled = process.env.RUN_NEON_INTEGRATION === 'true';
const vendorToken = 'postgres-vendor-route-parity-session';
const restrictedVendorToken = 'postgres-vendor-without-payment-permission';
const roleTokens = new Map([
  [hashToken(vendorToken), { role: 'provider', is_vendor: true, canViewPayments: true }],
  [hashToken(restrictedVendorToken), { role: 'provider', is_vendor: true, canViewPayments: false }],
  [hashToken('postgres-customer-session'), { role: 'customer' }],
  [hashToken('postgres-organizer-session'), { role: 'provider', is_organizer: true }],
  [hashToken('postgres-admin-session'), { role: 'admin' }],
]);

function createDatabase() {
  const statements = [];
  const notifications = [
    {
      id: 11,
      user_id: 44,
      title: 'Booking updated',
      message: 'A booking changed.',
      notification_type: 'booking',
      related_entity_type: 'booking',
      related_entity_id: '81',
      status: 'sent',
      created_at: new Date('2026-01-02T00:00:00Z'),
    },
    {
      id: 12,
      user_id: 45,
      title: 'Private notification',
      message: 'Not for this provider.',
      notification_type: 'booking',
      related_entity_type: 'booking',
      related_entity_id: '82',
      status: 'sent',
      created_at: new Date('2026-01-03T00:00:00Z'),
    },
  ];
  let vendorProfileExists = true;
  let vendorProfileName = 'Postgres Test Vendor';
  let vendorProfileStatus = 'verified';
  let notificationQueryFailure = null;
  return {
    statements,
    async query(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes('FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50')) {
        if (notificationQueryFailure) throw notificationQueryFailure;
        return { rows: notifications.filter((notification) => notification.user_id === Number(values[0])) };
      }
      if (sql.startsWith("UPDATE notifications SET status = 'read'")) {
        const notification = notifications.find((item) =>
          item.id === Number(values[0]) && item.user_id === Number(values[1]) && item.status !== 'read');
        if (notification) notification.status = 'read';
        return { rows: notification ? [{ id: notification.id }] : [], rowCount: notification ? 1 : 0 };
      }
      if (sql.startsWith('SELECT id FROM notifications WHERE id = $1 AND user_id = $2')) {
        const notification = notifications.find((item) =>
          item.id === Number(values[0]) && item.user_id === Number(values[1]));
        return { rows: notification ? [{ id: notification.id }] : [], rowCount: notification ? 1 : 0 };
      }
      if (sql.startsWith('INSERT INTO notification_history')) return { rows: [], rowCount: 1 };
      if (sql.includes('WITH changed AS (') && sql.includes('UPDATE notifications SET status')) {
        const unread = notifications.filter((item) =>
          item.user_id === Number(values[0]) && item.status !== 'read');
        unread.forEach((item) => { item.status = 'read'; });
        return { rows: [{ changed: unread.length }], rowCount: 1 };
      }
      if (sql.includes('FROM user_sessions s')) {
        const identity = roleTokens.get(values[0]);
        if (!identity || identity.role === 'admin') return { rows: [] };
        return { rows: [{
          id: 44,
          full_name: 'Postgres Vendor',
          email: 'pg-vendor@example.test',
          phone: null,
          status: 'active',
          role: identity.role,
          is_vendor: identity.is_vendor || false,
          is_organizer: identity.is_organizer || false,
          permission_keys: [
            'services.manage_own',
            'bookings.view_own',
            ...(identity.canViewPayments ? ['payments.view_own'] : []),
            'support.tickets.view_own',
            'support.tickets.create_own',
            'support.tickets.reply_own',
          ],
        }] };
      }
      if (sql.includes('SELECT COUNT(*)::int AS total FROM complaints c')) {
        return { rows: [{ total: 1 }] };
      }
      if (sql.includes('COUNT(*) FILTER (WHERE c.status =') && sql.includes('FROM complaints c')) {
        return { rows: [{ open: 1, in_progress: 0, resolved: 0, closed: 0 }] };
      }
      if (sql.includes('SELECT c.id, c.booking_id, c.subject, c.details')) {
        return { rows: [{
          id: 15,
          subject: 'Provider support ticket',
          details: 'Help with a service listing that is not appearing publicly.',
          category: 'services',
          priority: 'medium',
          status: 'open',
          created_at: new Date('2026-01-03T00:00:00Z'),
          updated_at: new Date('2026-01-03T00:00:00Z'),
          event_title: 'Provider event',
        }] };
      }
      if (sql.includes('FROM bookings b')
        && sql.includes('vendor_profiles WHERE user_id = $1')) {
        return { rows: [{
          id: 81,
          event_title: 'Provider event',
          vendor_name: 'Postgres Test Vendor',
        }] };
      }
      if (sql.includes('SELECT b.id FROM bookings b') && sql.includes('WHERE b.id = $1')) {
        return { rows: values[0] === 81 && values[1] === 44 ? [{ id: 81 }] : [] };
      }
      if (sql.includes('SELECT id FROM services WHERE id = $1 AND vendor_id = $2 LIMIT 1')) {
        return { rows: values[0] === 23 && values[1] === 10 ? [{ id: 23 }] : [] };
      }
      if (sql.includes("FROM audit_logs") && sql.includes("entity_type = 'service'")) {
        return { rows: [{
          id: 81,
          action: 'service.created',
          details: { title: 'Catering' },
          created_at: new Date('2026-01-03T00:00:00Z'),
        }] };
      }
      if (sql.includes('INSERT INTO complaints')) {
        return { rows: [{
          id: 15,
          created_at: new Date('2026-01-03T00:00:00Z'),
          updated_at: new Date('2026-01-03T00:00:00Z'),
        }] };
      }
      if (sql.includes('AS total_customers') && sql.includes('FROM customer_bookings')) {
        return { rows: [{
          total_customers: 1,
          new_customers: 1,
          active_customers: 1,
          pending_verification: 0,
          total_bookings: 1,
          repeat_customers: 0,
          average_spend: '1250.00',
          currency: 'ETB',
        }] };
      }
      if (sql.includes('generate_series(0, 11)')) {
        return { rows: [{ month: '2026-01', customers: 1 }] };
      }
      if (sql.includes('SELECT b.id, e.title AS event_title, b.service_description')) {
        return { rows: [{
          id: 81,
          event_title: 'Provider event',
          service_description: 'Catering',
          status: 'accepted',
          created_at: new Date('2026-01-02T00:00:00Z'),
          customer_name: 'Customer Example',
        }] };
      }
      if (sql.includes('GROUP BY p.status, p.currency')) {
        return { rows: [
          { status: 'paid', currency: 'ETB', transaction_count: 11, amount: '13750.00' },
          { status: 'pending', currency: 'ETB', transaction_count: 1, amount: '100.00' },
        ] };
      }
      if (sql.includes('SELECT p.id, p.booking_id, p.amount, p.currency, p.status')) {
        return { rows: [{
          id: 90,
          booking_id: 81,
          amount: '1250.00',
          currency: 'ETB',
          status: 'paid',
          created_at: new Date('2026-01-02T00:00:00Z'),
          service_description: 'Catering',
          event_title: 'Provider event',
        }] };
      }
      if (sql.includes('SELECT COUNT(*)::integer AS total')
        && sql.includes('FROM customer_bookings cb')) {
        return { rows: [{ total: 1 }] };
      }
      if (sql.includes('SELECT u.id, u.full_name, u.email, u.phone')
        && sql.includes('FROM customer_bookings cb')) {
        return { rows: [{
          id: '73',
          full_name: 'Customer Example',
          email: 'customer@example.test',
          phone: '+251900000000',
          city: 'Addis Ababa',
          status: 'active',
          email_verified: true,
          created_at: new Date('2025-12-20T00:00:00Z'),
          profile_photo_url: 'https://images.example.test/customer.jpg',
          total_bookings: 1,
          active_bookings: 1,
          total_spend: '1250.00',
          currency_count: 1,
          currency: 'ETB',
          last_booking: new Date('2026-01-02T00:00:00Z'),
          average_rating: '5.0',
          rating_count: 1,
        }] };
      }
      if (sql.includes('FROM vendor_customer_notes n')) return { rows: [] };
      if (sql.includes('SELECT COUNT(*)::integer AS total')
        && sql.includes('FROM bookings b') && sql.includes('e.organizer_id = $2')) {
        return { rows: [{ total: 11 }] };
      }
      if (sql.includes('SELECT b.id, b.service_description, b.quoted_amount, b.currency, b.status')
        && sql.includes('LIMIT $3 OFFSET $4')) {
        return { rows: [{
          id: 81,
          service_description: 'Catering',
          quoted_amount: '1250.00',
          currency: 'ETB',
          status: 'cancelled',
          created_at: new Date('2026-01-02T00:00:00Z'),
          event_title: 'Provider event',
          start_date: new Date('2026-02-01T00:00:00Z'),
        }] };
      }
      if (sql.includes('SELECT 1 FROM bookings b') && sql.includes('e.organizer_id = $2')) {
        return { rows: values[0] === 10 && values[1] === 73 ? [{ exists: 1 }] : [] };
      }
      if (sql.includes('INSERT INTO vendor_customer_notes')) {
        return { rows: [{ id: 7, note: values[3], created_at: new Date('2026-01-03T00:00:00Z') }] };
      }
      if (sql.includes('DELETE FROM vendor_customer_notes')) {
        return { rows: values[0] === 7 && values[1] === 10 && values[2] === 73 ? [{ id: 7 }] : [] };
      }
      if (sql.includes('FROM vendor_profiles vp') && sql.includes('WHERE vp.user_id = $1')) {
        return { rows: vendorProfileExists ? [{
          id: 10,
          user_id: 44,
          business_name: vendorProfileName,
          category_id: null,
          category_name: null,
          city: 'Addis Ababa',
          address: null,
          service_areas: [],
          operating_hours: {},
          website: null,
          notification_preferences: {},
          booking_preferences: {},
          description: 'Fixture profile',
          verification_status: vendorProfileStatus,
          verification_reason: null,
          verified_at: new Date('2026-01-01T00:00:00Z'),
          created_at: new Date('2026-01-01T00:00:00Z'),
          full_name: 'Postgres Vendor',
          email: 'pg-vendor@example.test',
          phone: null,
          status: 'active',
        }] : [] };
      }
      if (sql.includes('FROM vendor_profiles WHERE user_id = $1')) {
        return { rows: [{ id: 10 }] };
      }
      if (sql.includes('SELECT id FROM service_categories WHERE id = $1 AND is_active = TRUE')) {
        return { rows: [{ id: Number(values[0]) }] };
      }
      if (sql.includes('SELECT id FROM users WHERE phone = $1 AND id <> $2 LIMIT 1')) {
        return { rows: [] };
      }
      if (sql.includes('INSERT INTO vendor_profiles')) {
        vendorProfileExists = true;
        vendorProfileName = values[1];
        return { rows: [{ id: 10 }] };
      }
      if (sql.includes('UPDATE users SET phone = $1 WHERE id = $2')) return { rows: [] };
      if (sql.includes('FROM service_categories WHERE is_active = TRUE')) {
        return { rows: [{ id: 5, name: 'Catering', description: 'Food services', is_active: true }] };
      }
      if (sql.includes('AS total_services') && sql.includes('AS unread_notifications')) {
        return { rows: [{
          total_services: '3',
          active_services: '2',
          inactive_services: '1',
          pending_bookings: '4',
          confirmed_bookings: '5',
          completed_bookings: '2',
          total_bookings: '11',
          total_customers: '6',
          upcoming_bookings: '3',
          upcoming_dates: '7',
          pending_quotations: '2',
          total_earnings: '1250.50',
          pending_payouts: '300.00',
          average_rating: '4.75',
          unread_messages: '2',
          unread_notifications: '4',
        }] };
      }
      if (sql.startsWith('SELECT s.id, s.title, s.description, s.price, s.currency, s.status')
        && sql.includes('FROM services s LEFT JOIN service_categories sc')) {
        return { rows: [{
          id: 23,
          title: 'Catering',
          description: 'Event catering',
          price: '1250.00',
          currency: 'ETB',
          status: 'active',
          approval_status: 'approved',
          category_id: 5,
          created_at: new Date('2026-01-03T00:00:00Z'),
          category: 'Catering',
          booking_count: 4,
          request_count: 2,
          average_rating: '5.0',
          rating_count: 1,
        }] };
      }
      if (sql.includes('AS confirmed_bookings') && sql.includes('GROUP BY b.service_description, b.currency')) {
        return { rows: [{
          service: 'Catering',
          currency: 'ETB',
          bookings: 4,
          confirmed_bookings: 3,
          quoted_value: '25000.00',
        }] };
      }
      return { rows: [] };
    },
    async inTransaction(work) {
      return work(this);
    },
    setVendorProfileExists(value) {
      vendorProfileExists = value;
    },
    setVendorProfileStatus(value) {
      vendorProfileStatus = value;
    },
    setNotificationQueryFailure(error) {
      notificationQueryFailure = error;
    },
    setNotifications(rows) {
      notifications.splice(0, notifications.length, ...rows);
    },
    getNotifications() {
      return notifications;
    },
  };
}

async function withServer(run) {
  const database = createDatabase();
  const app = createApp({ database, databaseDialect: 'postgres' });
  app.locals.platformSettingsCache = {
    values: { platform_status: 'open', maintenance_mode: false, maintenance_message: '' },
    expiresAt: Date.now() + 60_000,
  };
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await run(`http://127.0.0.1:${server.address().port}`, database);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
}

test('PostgreSQL vendor dashboard exposes every frontend data endpoint and profile photo route', async () => {
  await withServer(async (baseUrl, database) => {
    const cookie = `platform_session=${vendorToken}`;
    const paths = [
      '/api/vendor/notifications',
      '/api/vendor/profile',
      '/api/vendor/overview',
      '/api/vendor/pricing',
      '/api/vendor/tasks',
      '/api/vendor/history',
      '/api/vendor/verification',
      '/api/vendor/customers',
      '/api/vendor/services',
      '/api/vendor/messages',
      '/api/vendor/reports',
      '/api/vendor/reports?status=in_progress',
      '/api/vendor/categories',
      '/api/vendor/payments',
      '/api/vendor/account',
      '/api/vendor/packages',
      '/api/vendor/media',
      '/api/vendor/reviews',
      '/api/vendor/availability',
      '/api/vendor/booking-requests',
      '/api/vendor/bookings',
      '/api/vendor/quotations',
      '/api/vendor/services/23/history',
    ];

    let overviewData;
    let customerData;
    let reportData;
    let serviceData;
    let overviewSessionLookups;
    for (const path of paths) {
      const statementStart = database.statements.length;
      const response = await fetch(`${baseUrl}${path}`, { headers: { Cookie: cookie } });
      assert.equal(response.status, 200, `${path} should be routed`);
      const body = await response.json();
      assert.ok(body && typeof body === 'object', `${path} should return its JSON payload`);
      assert.ok(Object.hasOwn(body, 'data'), `${path} should preserve the frontend response envelope`);
      if (path === '/api/vendor/overview') {
        overviewData = body.data;
        overviewSessionLookups = database.statements.slice(statementStart)
          .filter(({ sql }) => sql.includes('FROM user_sessions s')).length;
      }
      if (path === '/api/vendor/services') serviceData = body.data;
      if (path === '/api/vendor/customers') customerData = body.data;
      if (path === '/api/vendor/reports') reportData = body.data;
    }
    const overviewQuery = database.statements.filter(({ sql }) => sql.includes('AS total_services'));
    assert.equal(overviewQuery.length, 1, 'vendor overview should use one aggregate query');
    assert.deepEqual(overviewQuery[0].values, [10, 44]);
    assert.equal(overviewData.totalServices, 3);
    assert.equal(overviewData.totalEarnings, 1250.5);
    assert.equal(overviewData.averageRating, 4.75);
    assert.equal(overviewData.unreadNotifications, 4);
    assert.equal(serviceData[0].requestCount, 2);
    assert.equal(serviceData[0].createdAt, '2026-01-03T00:00:00.000Z');
    assert.ok(database.statements.some(({ sql }) => sql.includes('FROM quotations q WHERE q.service_id = s.id')));
    assert.equal(overviewSessionLookups, 1, 'vendor overview should authenticate the session only once');
    assert.equal(customerData.summary.totalCustomers, 1);
    assert.equal(customerData.summary.activeCustomers, 1);
    assert.equal(customerData.summary.newCustomers, 1);
    assert.equal(customerData.summary.totalBookings, 1);
    assert.equal(customerData.growth[0].customers, 1);
    assert.equal(customerData.recentActivities[0].bookingId, 81);
    assert.equal(customerData.customers[0].id, 73);
    assert.equal(customerData.customers[0].email, 'customer@example.test');
    assert.equal(customerData.customers[0].emailVerified, true);
    assert.equal(customerData.customers[0].registeredAt, '2025-12-20T00:00:00.000Z');
    assert.equal(customerData.pagination.total, 1);
    assert.deepEqual(reportData.servicePerformance, [{
      service: 'Catering',
      currency: 'ETB',
      bookings: 4,
      confirmedBookings: 3,
      quotedValue: 25000,
    }]);

    const serviceHistory = await fetch(`${baseUrl}/api/vendor/services/23/history`, {
      headers: { Cookie: cookie },
    });
    assert.equal(serviceHistory.status, 200);
    assert.deepEqual((await serviceHistory.json()).data, [{
      id: 81,
      action: 'service.created',
      details: { title: 'Catering' },
      createdAt: '2026-01-03T00:00:00.000Z',
    }]);
    assert.ok(database.statements.some(({ sql, values }) => (
      sql.includes('SELECT id FROM services WHERE id = $1 AND vendor_id = $2 LIMIT 1')
      && values[0] === 23 && values[1] === 10
    )));

    const otherServiceHistory = await fetch(`${baseUrl}/api/vendor/services/999/history`, {
      headers: { Cookie: cookie },
    });
    assert.equal(otherServiceHistory.status, 404);

    const accountUpdate = await fetch(`${baseUrl}/api/vendor/account`, {
      method: 'PATCH',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName: 'Updated Vendor', phone: ' (098) 648-1821 ' }),
    });
    assert.equal(accountUpdate.status, 200);
    assert.equal((await accountUpdate.json()).data.phone, '+251986481821');
    const phoneUpdate = database.statements.find(({ sql }) =>
      sql.startsWith('UPDATE users SET full_name = $1, phone = $2'));
    assert.deepEqual(phoneUpdate.values, ['Updated Vendor', '+251986481821', 44]);

    const photo = await fetch(`${baseUrl}/api/platform/profile/photo`, { headers: { Cookie: cookie } });
    assert.equal(photo.status, 204);
    assert.ok(database.statements.some(({ sql }) => sql.includes('FROM users WHERE id = $1')));
    assert.ok(database.statements.length >= paths.length);
    for (const { sql } of database.statements) assert.doesNotMatch(sql, /\?/);
  });
});

test('PostgreSQL vendor dashboard denies unauthenticated and non-vendor roles', async () => {
  await withServer(async (baseUrl) => {
    const unauthenticated = await fetch(`${baseUrl}/api/vendor/notifications`);
    assert.equal(unauthenticated.status, 401);

    for (const token of ['postgres-customer-session', 'postgres-organizer-session']) {
      const response = await fetch(`${baseUrl}/api/vendor/notifications`, {
        headers: { Cookie: `platform_session=${token}` },
      });
      assert.equal(response.status, 403);
    }

    const administrator = await fetch(`${baseUrl}/api/vendor/overview`, {
      headers: { Cookie: 'platform_session=postgres-admin-session' },
    });
    assert.equal(administrator.status, 401);
  });
});

test('provider accounts without a business profile can finish setup without hidden defaults', async () => {
  await withServer(async (baseUrl, database) => {
    database.setVendorProfileExists(false);
    const cookie = `platform_session=${vendorToken}`;
    const profile = await fetch(`${baseUrl}/api/vendor/profile`, { headers: { Cookie: cookie } });
    assert.equal(profile.status, 200);
    assert.deepEqual(await profile.json(), { data: null, profileRequired: true });

    const categories = await fetch(`${baseUrl}/api/vendor/categories`, { headers: { Cookie: cookie } });
    assert.equal(categories.status, 200);
    assert.equal((await categories.json()).data[0].name, 'Catering');

    const account = await fetch(`${baseUrl}/api/vendor/account`, { headers: { Cookie: cookie } });
    assert.equal(account.status, 200);

    const blockedServiceRead = await fetch(`${baseUrl}/api/vendor/services`, { headers: { Cookie: cookie } });
    assert.equal(blockedServiceRead.status, 409);
    assert.equal((await blockedServiceRead.json()).code, 'VENDOR_PROFILE_REQUIRED');

    const created = await fetch(`${baseUrl}/api/vendor/profile`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        businessName: 'North Star Catering',
        categoryId: 5,
        city: 'Bahir Dar',
        description: 'Catering services for local events.',
      }),
    });
    assert.equal(created.status, 201);
    assert.equal((await created.json()).data.businessName, 'North Star Catering');
    assert.ok(database.statements.some(({ sql, values }) => (
      sql.includes('INSERT INTO vendor_profiles') && values[0] === 44 && values[1] === 'North Star Catering'
    )));
  });
});

test('vendor media and verification reads preserve profile gating and existing profile states', async () => {
  await withServer(async (baseUrl, database) => {
    const cookie = `platform_session=${vendorToken}`;
    const mediaResponse = await fetch(`${baseUrl}/api/vendor/media`, { headers: { Cookie: cookie } });
    assert.equal(mediaResponse.status, 200);
    assert.deepEqual((await mediaResponse.json()).data, []);
    assert.ok(database.statements.some(({ sql, values }) => (
      sql.includes('FROM vendor_media WHERE vendor_id = $1') && values[0] === 10
    )));

    for (const status of ['pending', 'under_review', 'information_requested', 'verified', 'rejected', 'suspended']) {
      database.setVendorProfileStatus(status);
      const response = await fetch(`${baseUrl}/api/vendor/verification`, { headers: { Cookie: cookie } });
      assert.equal(response.status, 200, `verification reads should work while status is ${status}`);
      const body = await response.json();
      assert.equal(body.data.status, status);
      assert.deepEqual(body.data.documents, []);
      assert.deepEqual(body.data.history, []);
    }

    database.setVendorProfileExists(false);
    for (const path of ['/api/vendor/media', '/api/vendor/verification']) {
      const response = await fetch(`${baseUrl}${path}`, { headers: { Cookie: cookie } });
      assert.equal(response.status, 409);
      assert.deepEqual(await response.json(), {
        error: 'Complete your business profile before using this provider feature.',
        code: 'VENDOR_PROFILE_REQUIRED',
      });
    }
  });
});

test('provider support uses provider permissions and validates related bookings against the provider account', async () => {
  await withServer(async (baseUrl, database) => {
    const cookie = `platform_session=${vendorToken}`;
    const faqResponse = await fetch(`${baseUrl}/api/provider/support/faqs`, {
      headers: { Cookie: cookie },
    });
    assert.equal(faqResponse.status, 200);
    const faqs = await faqResponse.json();
    assert.ok(faqs.data.some((faq) => faq.category === 'Services'));

    const ticketResponse = await fetch(`${baseUrl}/api/provider/support/tickets`, {
      headers: { Cookie: cookie },
    });
    assert.equal(ticketResponse.status, 200);
    const tickets = await ticketResponse.json();
    assert.equal(tickets.data[0].subject, 'Provider support ticket');
    assert.equal(tickets.bookings[0].id, 81);
    assert.ok(database.statements.some(({ sql, values }) => (
      sql.includes('vendor_profiles WHERE user_id = $1') && values[0] === 44
    )));

    const customerResponse = await fetch(`${baseUrl}/api/provider/support/faqs`, {
      headers: { Cookie: 'platform_session=postgres-customer-session' },
    });
    assert.equal(customerResponse.status, 403);

    const createResponse = await fetch(`${baseUrl}/api/provider/support/tickets`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: 'services',
        bookingId: 81,
        subject: 'Service listing not visible',
        description: 'My service listing is approved but not appearing in search results.',
      }),
    });
    assert.equal(createResponse.status, 201);
    assert.equal((await createResponse.json()).data.status, 'open');
    assert.ok(database.statements.some(({ sql, values }) => (
      sql.includes('SELECT b.id FROM bookings b')
      && sql.includes('vendor_profiles WHERE user_id = $2')
      && values[0] === 81 && values[1] === 44
    )));

    const unrelatedBookingResponse = await fetch(`${baseUrl}/api/provider/support/tickets`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: 'services',
        bookingId: 82,
        subject: 'Unrelated booking support',
        description: 'This booking does not belong to the authenticated provider.',
      }),
    });
    assert.equal(unrelatedBookingResponse.status, 404);
  });
});

test('provider customer details and private notes are scoped to the current vendor', async () => {
  await withServer(async (baseUrl, database) => {
    const cookie = `platform_session=${vendorToken}`;
    const directoryResponse = await fetch(
      `${baseUrl}/api/vendor/customers?status=active&verification=verified&registeredFrom=2025-12-01&registeredTo=2026-01-03&sort=newest`,
      { headers: { Cookie: cookie } },
    );
    assert.equal(directoryResponse.status, 200);
    const directory = await directoryResponse.json();
    assert.equal(directory.data.customers[0].status, 'active');
    assert.equal(directory.data.customers[0].profilePhotoUrl, 'https://images.example.test/customer.jpg');
    assert.equal(directory.data.customers[0].activeBookings, 1);
    const countQuery = database.statements.find(({ sql }) => (
      sql.includes('SELECT COUNT(*)::integer AS total\n') && sql.includes('FROM customer_bookings cb')
    ));
    assert.ok(countQuery.sql.includes('u.email_verified = TRUE'), countQuery.sql);
    assert.ok(countQuery.values.includes('2025-12-01'));
    assert.ok(countQuery.values.includes('2026-01-03'));
    assert.ok(countQuery.values.includes('active'));
    assert.ok(countQuery.values.includes('verified'));

    const invalidDateResponse = await fetch(
      `${baseUrl}/api/vendor/customers?registeredFrom=2026-02-31`,
      { headers: { Cookie: cookie } },
    );
    assert.equal(invalidDateResponse.status, 400);

    const detailResponse = await fetch(`${baseUrl}/api/vendor/customers/73`, {
      headers: { Cookie: cookie },
    });
    assert.equal(detailResponse.status, 200);
    const detail = await detailResponse.json();
    assert.equal(detail.data.customer.id, 73);
    assert.deepEqual(detail.data.notes, []);
    assert.equal(detail.data.bookingsPagination.total, 11);
    assert.equal(detail.data.bookings[0].status, 'Cancelled');
    assert.ok(database.statements.some(({ sql, values }) => (
      sql.includes('WHERE cb.customer_id = $2') && values[0] === 10 && values[1] === 73
    )));
    assert.ok(database.statements.some(({ sql, values }) => (
      sql.includes('WHERE n.vendor_id = $1 AND n.customer_id = $2')
      && values[0] === 10 && values[1] === 73
    )));

    const secondBookingPageResponse = await fetch(`${baseUrl}/api/vendor/customers/73?page=2&pageSize=10`, {
      headers: { Cookie: cookie },
    });
    assert.equal(secondBookingPageResponse.status, 200);
    const secondBookingPage = await secondBookingPageResponse.json();
    assert.equal(secondBookingPage.data.bookingsPagination.page, 2);
    assert.ok(database.statements.some(({ sql, values }) => (
      sql.includes('LIMIT $3 OFFSET $4') && values[0] === 10 && values[1] === 73 && values[3] === 10
    )));

    const paymentsResponse = await fetch(`${baseUrl}/api/vendor/customers/73/payments`, {
      headers: { Cookie: cookie },
    });
    assert.equal(paymentsResponse.status, 200);
    const payments = await paymentsResponse.json();
    assert.equal(payments.data.summary.totalPayments, 12);
    assert.equal(payments.data.summary.successfulPayments, 11);
    assert.equal(payments.data.summary.pendingPayments, 1);
    assert.equal(payments.data.pagination.totalPages, 2);
    assert.equal(payments.data.transactions[0].id, 90);
    assert.equal(Object.hasOwn(payments.data.transactions[0], 'providerReference'), false);
    const secondPaymentPageResponse = await fetch(
      `${baseUrl}/api/vendor/customers/73/payments?page=2&pageSize=10`,
      { headers: { Cookie: cookie } },
    );
    assert.equal(secondPaymentPageResponse.status, 200);
    const secondPaymentPage = await secondPaymentPageResponse.json();
    assert.equal(secondPaymentPage.data.pagination.page, 2);
    assert.ok(database.statements.some(({ sql, values }) => (
      sql.includes('LIMIT $3 OFFSET $4') && values[0] === 10 && values[1] === 73 && values[3] === 10
    )));

    const restrictedPaymentsResponse = await fetch(`${baseUrl}/api/vendor/customers/73/payments`, {
      headers: { Cookie: `platform_session=${restrictedVendorToken}` },
    });
    assert.equal(restrictedPaymentsResponse.status, 403);

    const noteResponse = await fetch(`${baseUrl}/api/vendor/customers/73/notes`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: 'Follow up next week.' }),
    });
    assert.equal(noteResponse.status, 201);
    assert.equal((await noteResponse.json()).data.note, 'Follow up next week.');
    assert.ok(database.statements.some(({ sql, values }) => (
      sql.includes('INSERT INTO vendor_customer_notes')
      && values[0] === 10 && values[1] === 73 && values[2] === 44
    )));

    const deleteResponse = await fetch(`${baseUrl}/api/vendor/customers/73/notes/7`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    assert.equal(deleteResponse.status, 204);
    assert.ok(database.statements.some(({ sql, values }) => (
      sql.includes('DELETE FROM vendor_customer_notes')
      && values[0] === 7 && values[1] === 10 && values[2] === 73
    )));
  });
});

test('provider notifications are account-scoped and available without a vendor profile', async () => {
  await withServer(async (baseUrl, database) => {
    database.setVendorProfileExists(false);
    const headers = { Cookie: `platform_session=${vendorToken}` };

    const response = await fetch(`${baseUrl}/api/vendor/notifications`, { headers });
    assert.equal(response.status, 200, await response.clone().text());
    const body = await response.json();
    assert.deepEqual(body.data.map(({ id }) => id), [11]);
    assert.equal(body.data[0].read, false);
    assert.equal(body.data[0].createdAt, '2026-01-02T00:00:00.000Z');

    const otherOwnerRead = await fetch(`${baseUrl}/api/vendor/notifications/12/read`, {
      method: 'POST',
      headers,
    });
    assert.equal(otherOwnerRead.status, 404);
    assert.equal(database.getNotifications().find(({ id }) => id === 12).status, 'sent');

    const markedRead = await fetch(`${baseUrl}/api/vendor/notifications/11/read`, {
      method: 'POST',
      headers,
    });
    assert.equal(markedRead.status, 200);
    assert.equal(database.getNotifications().find(({ id }) => id === 11).status, 'read');

    database.setNotifications([{
      id: 13,
      user_id: 44,
      title: 'Unread',
      message: 'Read all.',
      notification_type: 'system',
      related_entity_type: null,
      related_entity_id: null,
      status: 'queued',
      created_at: new Date('2026-01-04T00:00:00Z'),
    }]);
    const markedAllRead = await fetch(`${baseUrl}/api/vendor/notifications/read-all`, {
      method: 'POST',
      headers,
    });
    assert.equal(markedAllRead.status, 200);
    assert.equal((await markedAllRead.json()).data.changed, 1);

    database.setNotifications([]);
    const empty = await fetch(`${baseUrl}/api/vendor/notifications`, { headers });
    assert.equal(empty.status, 200);
    assert.deepEqual((await empty.json()).data, []);

    database.setNotificationQueryFailure(new Error('notification database failure'));
    const failed = await fetch(`${baseUrl}/api/vendor/notifications`, { headers });
    assert.equal(failed.status, 500);
    assert.deepEqual(await failed.json(), {
      message: 'The request could not be completed.',
      code: 'INTERNAL_SERVER_ERROR',
    });
  });
});

test('Neon PostgreSQL vendor dashboard queries, ownership, and mutations', {
  skip: integrationEnabled ? false : 'Set RUN_NEON_INTEGRATION=true to use backend/.env.neon-test.',
}, async () => {
  const environment = await loadNeonTestEnvironment();
  const database = createPostgresDatabase(environment);
  const token = randomBytes(32).toString('hex');
  const emailSuffix = randomUUID();
  let fixture;
  let server;

  try {
    const identity = await database.verifyRuntimeConnection();
    assert.match(identity.server_version, /^PostgreSQL 18\b/);
    assert.equal(identity.database_name, 'eventhub');

    fixture = await database.inTransaction(async (tx) => {
      const vendorRole = (await tx.query(
        "SELECT id FROM roles WHERE LOWER(name) = 'provider' AND is_active = TRUE LIMIT 1",
      )).rows[0];
      assert.ok(vendorRole, 'Provider role is seeded');
      const servicePermission = (await tx.query(
        "SELECT id FROM permissions WHERE permission_key = 'services.manage_own'",
      )).rows[0];
      assert.ok(servicePermission, 'vendor dashboard permissions migration is applied');

      const vendorUser = (await tx.query(
        `INSERT INTO users (full_name, email, password_hash, email_verified)
         VALUES ('Postgres Dashboard Vendor', $1, 'integration-only-not-a-login-hash', TRUE) RETURNING id`,
        [`vendor-${emailSuffix}@example.invalid`],
      )).rows[0];
      const organizer = (await tx.query(
        `INSERT INTO users (full_name, email, password_hash, email_verified)
         VALUES ('Postgres Dashboard Organizer', $1, 'integration-only-not-a-login-hash', TRUE) RETURNING id`,
        [`organizer-${emailSuffix}@example.invalid`],
      )).rows[0];
      await tx.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [vendorUser.id, vendorRole.id]);
      await tx.query(
        `INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2)
         ON CONFLICT (role_id, permission_id) DO NOTHING`,
        [vendorRole.id, servicePermission.id],
      );
      const vendor = (await tx.query(
        `INSERT INTO vendor_profiles (user_id, business_name, verification_status, city)
         VALUES ($1, 'Postgres Dashboard Vendor', 'pending', 'Addis Ababa') RETURNING id`,
        [vendorUser.id],
      )).rows[0];
      const category = (await tx.query(
        `INSERT INTO service_categories (name, description)
         VALUES ($1, 'Temporary dashboard integration category') RETURNING id`,
        [`Dashboard ${emailSuffix}`],
      )).rows[0];
      await tx.query(
        `INSERT INTO vendor_profiles (id, user_id, business_name, category_id, verification_status, city)
         VALUES ($1, $2, 'Postgres Dashboard Vendor', $3, 'pending', 'Addis Ababa')
         ON CONFLICT (id) DO UPDATE SET category_id = EXCLUDED.category_id`,
        [vendor.id, vendorUser.id, category.id],
      );
      const service = (await tx.query(
        `INSERT INTO services (vendor_id, category_id, title, description, price, currency, status)
         VALUES ($1, $2, 'Integration Service', 'Real vendor service fixture', 1250.00, 'ETB', 'active')
         RETURNING id`,
        [vendor.id, category.id],
      )).rows[0];
      const event = (await tx.query(
        `INSERT INTO events (organizer_id, title, event_type, city, start_date)
         VALUES ($1, 'Integration Event', 'Integration', 'Addis Ababa', CURRENT_TIMESTAMP + INTERVAL '30 days')
         RETURNING id`,
        [organizer.id],
      )).rows[0];
      const booking = (await tx.query(
        `INSERT INTO bookings
           (event_id, vendor_id, service_id, service_description, quoted_amount, currency, status, scheduled_date)
         VALUES ($1, $2, $3, 'Integration Service', 1250.00, 'ETB', 'accepted', CURRENT_TIMESTAMP + INTERVAL '30 days')
         RETURNING id`,
        [event.id, vendor.id, service.id],
      )).rows[0];
      const review = (await tx.query(
        `INSERT INTO reviews (booking_id, rating, comment)
         VALUES ($1, 5, 'Integration review') RETURNING id`,
        [booking.id],
      )).rows[0];
      const payment = (await tx.query(
        `INSERT INTO payments (booking_id, amount, currency, provider, status)
         VALUES ($1, 1250.00, 'ETB', 'integration', 'paid') RETURNING id`,
        [booking.id],
      )).rows[0];
      const message = (await tx.query(
        `INSERT INTO messages (sender_id, recipient_id, booking_id, subject, body)
         VALUES ($1, $2, $3, 'Integration message', 'Private vendor conversation')
         RETURNING id`,
        [organizer.id, vendorUser.id, booking.id],
      )).rows[0];
      const notification = (await tx.query(
        `INSERT INTO notifications (user_id, title, message)
         VALUES ($1, 'Integration notification', 'Unread fixture') RETURNING id`,
        [vendorUser.id],
      )).rows[0];
      const task = (await tx.query(
        `INSERT INTO event_vendor_tasks (event_id, booking_id, title, created_by)
         VALUES ($1, $2, 'Integration task', $3) RETURNING id`,
        [event.id, booking.id, organizer.id],
      )).rows[0];
      await tx.query(
        `INSERT INTO vendor_availability (vendor_id, available_date, status, note)
         VALUES ($1, CURRENT_DATE + 60, 'available', 'Integration availability')`,
        [vendor.id],
      );
      await tx.query(
        `INSERT INTO quotations (vendor_id, customer_id, event_id, service_description, amount, currency, status)
         VALUES ($1, $2, $3, 'Integration service quote', 1250.00, 'ETB', 'sent')`,
        [vendor.id, organizer.id, event.id],
      );
      await tx.query('INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL \'1 hour\')', [
        hashToken(token), vendorUser.id,
      ]);
      return {
        vendorUserId: vendorUser.id,
        organizerId: organizer.id,
        vendorId: vendor.id,
        categoryId: category.id,
        serviceId: service.id,
        eventId: event.id,
        bookingId: booking.id,
        reviewId: review.id,
        paymentId: payment.id,
        messageId: message.id,
        notificationId: notification.id,
        taskId: task.id,
      };
    });

    const app = createApp({
      database: {
        dialect: 'postgres',
        async query(sql, values = []) {
          try {
            return await database.runtimeAdapter.query(sql, values);
          } catch (error) {
            console.error('Neon vendor query failed:', sql, error.stack || error);
            throw error;
          }
        },
        inTransaction: (work) => database.inTransaction(work),
      },
      databaseDialect: 'postgres',
    });
    app.locals.platformSettingsCache = {
      values: { platform_status: 'open', maintenance_mode: false, maintenance_message: '' },
      expiresAt: Date.now() + 60_000,
    };
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const headers = { Cookie: `platform_session=${token}` };
    const request = async (path, { method = 'GET', body, contentType = 'application/json' } = {}) => {
      const requestHeaders = { ...headers };
      if (contentType) requestHeaders['Content-Type'] = contentType;
      return fetch(`${baseUrl}${path}`, {
        method,
        headers: requestHeaders,
        body: body === undefined ? undefined : contentType === 'application/json' ? JSON.stringify(body) : body,
      });
    };

    const dashboardEndpoints = [
      ['overview', '/api/vendor/overview'],
      ['requests', '/api/vendor/booking-requests'],
      ['services', '/api/vendor/services'],
      ['notifications', '/api/vendor/notifications'],
    ];
    const dashboardResults = await Promise.all(dashboardEndpoints.map(async ([name, path]) => {
      const startedAt = Date.now();
      const response = await request(path);
      return { name, response, durationMs: Date.now() - startedAt };
    }));
    const dashboardBundleDurationMs = Math.max(...dashboardResults.map(({ durationMs }) => durationMs));
    console.info(`NEON_DASHBOARD_RESPONSE_MS role=vendor ${dashboardResults
      .map(({ name, durationMs }) => `${name}=${durationMs}`)
      .join(' ')} bundle=${dashboardBundleDurationMs}`);
    assert.ok(dashboardBundleDurationMs < 15000, 'vendor dashboard must load before the 15-second client timeout');
    for (const { name, response } of dashboardResults) {
      assert.equal(response.status, 200, `vendor dashboard ${name} endpoint should load`);
    }

    const dashboardPaths = [
      '/api/vendor/notifications', '/api/vendor/profile', '/api/vendor/overview',
      '/api/vendor/pricing', '/api/vendor/tasks', '/api/vendor/history',
      '/api/vendor/verification', '/api/vendor/services', '/api/vendor/messages',
      '/api/vendor/reports', '/api/vendor/categories', '/api/vendor/payments',
      '/api/vendor/account', '/api/vendor/packages', '/api/vendor/media',
      '/api/vendor/reviews', '/api/vendor/availability', '/api/vendor/booking-requests',
      '/api/vendor/bookings', '/api/vendor/quotations',
    ];
    for (const path of dashboardPaths) {
      const response = await request(path);
      assert.equal(response.status, 200, `${path} should execute against PostgreSQL`);
      assert.ok(Object.hasOwn(await response.json(), 'data'), `${path} should preserve its response envelope`);
    }

    const overview = await (await request('/api/vendor/overview')).json();
    assert.equal(overview.data.totalServices, 1);
    assert.equal(overview.data.totalBookings, 1);
    assert.equal(overview.data.totalEarnings, 1250);
    assert.equal(overview.data.unreadNotifications, 1);
    const services = await (await request('/api/vendor/services')).json();
    assert.equal(services.data[0].id, Number(fixture.serviceId));
    assert.equal(services.data[0].categoryId, Number(fixture.categoryId));
    assert.equal(services.data[0].averageRating, 5);
    assert.equal(services.data[0].ratingCount, 1);
    assert.equal(services.data[0].approvalStatus, 'pending');
    const serviceDetails = await request(`/api/vendor/services/${fixture.serviceId}`);
    assert.equal(serviceDetails.status, 200);
    assert.equal((await serviceDetails.json()).data.ratingCount, 1);
    const payments = await (await request('/api/vendor/payments')).json();
    assert.equal(payments.data.transactions[0].status, 'paid');
    const messages = await (await request('/api/vendor/messages')).json();
    assert.equal(messages.data[0].body, 'Private vendor conversation');

    const verificationDocument = Buffer.from('%PDF-1.7\nPostgreSQL vendor verification fixture');
    const documentResponse = await request('/api/vendor/verification/documents?filename=proof.pdf', {
      method: 'POST', body: verificationDocument, contentType: 'application/pdf',
    });
    assert.equal(documentResponse.status, 201);
    const document = (await documentResponse.json()).data;
    const downloadedDocument = await request(`/api/vendor/verification/documents/${document.id}`);
    assert.equal(downloadedDocument.status, 200);
    assert.deepEqual(Buffer.from(await downloadedDocument.arrayBuffer()), verificationDocument);
    await database.runtimeAdapter.query(
      "UPDATE vendor_profiles SET verification_status = 'verified' WHERE id = $1",
      [fixture.vendorId],
    );

    const profilePatch = await request('/api/vendor/profile', {
      method: 'PATCH', body: { city: 'Bahir Dar', categoryId: Number(fixture.categoryId) },
    });
    assert.equal(profilePatch.status, 200);
    assert.equal((await (await request('/api/vendor/profile')).json()).data.serviceLocation, 'Bahir Dar');

    const taskUpdate = await request(`/api/vendor/tasks/${fixture.taskId}/status`, {
      method: 'PATCH', body: { status: 'completed' },
    });
    assert.equal(taskUpdate.status, 200);
    const messageRead = await request(`/api/vendor/messages/${fixture.messageId}/read`, { method: 'POST' });
    assert.equal(messageRead.status, 200);
    const notificationRead = await request(`/api/vendor/notifications/${fixture.notificationId}/read`, { method: 'POST' });
    assert.equal(notificationRead.status, 200);

    const serviceCreated = await request('/api/vendor/services', {
      method: 'POST',
      body: { title: 'Created integration service', categoryId: Number(fixture.categoryId), price: 99.5, currency: 'ETB', status: 'draft' },
    });
    assert.equal(serviceCreated.status, 201);
    const createdServiceId = (await serviceCreated.json()).data.id;
    const serviceUpdated = await request(`/api/vendor/services/${createdServiceId}`, {
      method: 'PUT',
      body: { title: 'Updated integration service' },
    });
    assert.equal(serviceUpdated.status, 200);
    const statusUpdated = await request(`/api/vendor/services/${createdServiceId}/status`, {
      method: 'PATCH',
      body: { status: 'active' },
    });
    assert.equal(statusUpdated.status, 200);
    const packageCreated = await request(`/api/vendor/services/${createdServiceId}/packages`, {
      method: 'POST', body: { name: 'Integration package', price: 100.25, currency: 'ETB' },
    });
    assert.equal(packageCreated.status, 201);
    const packageId = (await packageCreated.json()).data.id;
    assert.ok((await (await request('/api/vendor/packages')).json()).data.some((item) => item.id === packageId));
    assert.equal((await request(`/api/vendor/services/${createdServiceId}/packages/${packageId}`, {
      method: 'PATCH', body: { price: 125.75 },
    })).status, 200);
    assert.equal((await request(`/api/vendor/services/${createdServiceId}/packages/${packageId}`, {
      method: 'DELETE',
    })).status, 204);
    const protectedDelete = await request(`/api/vendor/services/${fixture.serviceId}`, { method: 'DELETE' });
    assert.equal(protectedDelete.status, 409);
    assert.equal((await protectedDelete.json()).code, 'SERVICE_HAS_UPCOMING_BOOKINGS');
    const deactivated = await request(`/api/vendor/services/${fixture.serviceId}/status`, {
      method: 'PATCH',
      body: { status: 'draft' },
    });
    assert.equal(deactivated.status, 200);
    assert.equal((await request(`/api/vendor/services/${createdServiceId}`, { method: 'DELETE' })).status, 204);

    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const photoSaved = await request('/api/platform/profile/photo', { method: 'PUT', body: png, contentType: 'image/png' });
    assert.equal(photoSaved.status, 200);
    const photoLoaded = await request('/api/platform/profile/photo');
    assert.equal(photoLoaded.status, 200);
    assert.deepEqual(Buffer.from(await photoLoaded.arrayBuffer()), png);
    assert.equal((await request('/api/platform/profile/photo', { method: 'DELETE', contentType: null })).status, 204);

    const persisted = await database.runtimeAdapter.query(
      'SELECT city FROM vendor_profiles WHERE id = $1',
      [fixture.vendorId],
    );
    assert.equal(persisted.rows[0].city, 'Bahir Dar');
  } finally {
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
    }
    if (fixture) {
      await database.inTransaction(async (tx) => {
        await tx.query(
          `DELETE FROM notification_history WHERE notification_id IN (
             SELECT id FROM notifications WHERE user_id = ANY($1::bigint[])
               OR related_entity_id = ANY($2::text[])
           )`,
          [
            [fixture.vendorUserId, fixture.organizerId],
            [String(fixture.eventId), String(fixture.bookingId), String(fixture.reviewId)],
          ],
        );
        await tx.query(
          `DELETE FROM notifications WHERE user_id = ANY($1::bigint[])
             OR related_entity_id = ANY($2::text[])`,
          [
            [fixture.vendorUserId, fixture.organizerId],
            [String(fixture.eventId), String(fixture.bookingId), String(fixture.reviewId)],
          ],
        );
        await tx.query(
          'DELETE FROM audit_logs WHERE actor_id = ANY($1::bigint[])',
          [[fixture.vendorUserId, fixture.organizerId]],
        );
        await tx.query('DELETE FROM vendor_media WHERE vendor_id = $1', [fixture.vendorId]);
        await tx.query('DELETE FROM vendor_verification_documents WHERE vendor_id = $1', [fixture.vendorId]);
        await tx.query('DELETE FROM vendor_verification_history WHERE vendor_id = $1', [fixture.vendorId]);
        await tx.query('DELETE FROM notification_history WHERE actor_id = ANY($1::bigint[])', [[fixture.vendorUserId, fixture.organizerId]]);
        await tx.query('DELETE FROM event_vendor_tasks WHERE event_id = $1', [fixture.eventId]);
        await tx.query('DELETE FROM messages WHERE sender_id = ANY($1::bigint[]) OR recipient_id = ANY($1::bigint[])', [[fixture.vendorUserId, fixture.organizerId]]);
        await tx.query('DELETE FROM reviews WHERE booking_id = $1', [fixture.bookingId]);
        await tx.query('DELETE FROM payments WHERE booking_id = $1', [fixture.bookingId]);
        await tx.query('DELETE FROM booking_history WHERE booking_id = $1', [fixture.bookingId]);
        await tx.query('DELETE FROM bookings WHERE id = $1', [fixture.bookingId]);
        await tx.query('DELETE FROM quotations WHERE vendor_id = $1', [fixture.vendorId]);
        await tx.query('DELETE FROM vendor_availability WHERE vendor_id = $1', [fixture.vendorId]);
        await tx.query('DELETE FROM service_packages WHERE service_id IN (SELECT id FROM services WHERE vendor_id = $1)', [fixture.vendorId]);
        await tx.query('DELETE FROM services WHERE vendor_id = $1', [fixture.vendorId]);
        await tx.query('DELETE FROM events WHERE id = $1', [fixture.eventId]);
        await tx.query('DELETE FROM vendor_profiles WHERE id = $1', [fixture.vendorId]);
        await tx.query('DELETE FROM service_categories WHERE id = $1', [fixture.categoryId]);
        await tx.query('DELETE FROM user_roles WHERE user_id = ANY($1::bigint[])', [[fixture.vendorUserId, fixture.organizerId]]);
        await tx.query('DELETE FROM users WHERE id = ANY($1::bigint[])', [[fixture.vendorUserId, fixture.organizerId]]);
      });
    }
    await database.close();
  }
});
