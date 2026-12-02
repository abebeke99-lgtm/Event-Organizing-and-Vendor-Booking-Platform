import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { once } from 'node:events';
import { createApp } from '../src/app.js';
import { hashToken } from '../src/lib/security.js';
import { loadNeonTestEnvironment } from '../src/lib/neonTestEnvironment.js';
import { createPostgresDatabase } from '../src/postgresDb.js';

const integrationEnabled = process.env.RUN_NEON_INTEGRATION === 'true';

test('Neon PostgreSQL booking, quotation, and availability workflows persist and enforce access/conflicts', {
  skip: integrationEnabled ? false : 'Set RUN_NEON_INTEGRATION=true to use backend/.env.neon-test.',
  timeout: 480000,
}, async () => {
  const environment = await loadNeonTestEnvironment();
  const database = createPostgresDatabase(environment);
  const requestTimings = [];
  const suffix = randomUUID();
  const organizerEmail = `pg-booking-organizer-${suffix}@example.invalid`;
  const customerEmail = `pg-booking-customer-${suffix}@example.invalid`;
  const secondCustomerEmail = `pg-booking-customer-b-${suffix}@example.invalid`;
  const vendorEmail = `pg-booking-vendor-${suffix}@example.invalid`;
  const token = randomUUID() + randomUUID();
  const customerToken = randomUUID() + randomUUID();
  const secondCustomerToken = randomUUID() + randomUUID();
  const app = createApp({ database: database.runtimeAdapter, databaseDialect: 'postgres' });
  const server = app.listen(0, '127.0.0.1');
  let organizerId;
  let customerId;
  let secondCustomerId;
  let vendorUserId;
  let vendorId;
  let categoryId;
  let serviceId;
  const eventIds = [];
  const bookingIds = [];
  const quoteIds = [];
  const budgetCategoryIds = [];
  const expenseIds = [];
  const taskIds = [];
  const customerTaskIds = [];
  const complaintIds = [];
  let customerEventId;
  let customerBookingId;
  let customerPaymentId;
  let customerRefundId;
  let foreignPaymentId;

  const cleanup = async () => {
    const cleanupStartedAt = performance.now();
    const allBookingIds = [...bookingIds, customerBookingId].filter(Boolean);
    const relatedIds = [...allBookingIds, ...quoteIds, ...eventIds, ...complaintIds, customerEventId].filter(Boolean).map(String);
    if (relatedIds.length) {
      const notifications = await database.runtimeAdapter.query(
        `SELECT id FROM notifications
         WHERE related_entity_id = ANY($1::varchar[])`,
        [relatedIds],
      );
      if (notifications.rowCount) {
        await database.runtimeAdapter.query(
          'DELETE FROM notification_history WHERE notification_id = ANY($1::bigint[])',
          [notifications.rows.map((row) => row.id)],
        );
        await database.runtimeAdapter.query(
          'DELETE FROM notifications WHERE id = ANY($1::bigint[])',
          [notifications.rows.map((row) => row.id)],
        );
      }
    }
    const userIds = [organizerId, customerId, secondCustomerId, vendorUserId].filter(Boolean);
    if (customerTaskIds.length) {
      await database.runtimeAdapter.query(
        'DELETE FROM customer_dashboard_tasks WHERE id = ANY($1::bigint[])',
        [customerTaskIds],
      );
    }
    if (customerPaymentId) {
      await database.runtimeAdapter.query('DELETE FROM refund_requests WHERE payment_id = $1', [customerPaymentId]);
      await database.runtimeAdapter.query('DELETE FROM payment_history WHERE payment_id = $1', [customerPaymentId]);
      await database.runtimeAdapter.query('DELETE FROM payments WHERE id = $1', [customerPaymentId]);
    }
    if (foreignPaymentId) {
      await database.runtimeAdapter.query('DELETE FROM refund_requests WHERE payment_id = $1', [foreignPaymentId]);
      await database.runtimeAdapter.query('DELETE FROM payment_history WHERE payment_id = $1', [foreignPaymentId]);
      await database.runtimeAdapter.query('DELETE FROM payments WHERE id = $1', [foreignPaymentId]);
    }
    if (allBookingIds.length) {
      await database.runtimeAdapter.query('DELETE FROM messages WHERE booking_id = ANY($1::bigint[])', [allBookingIds]);
      await database.runtimeAdapter.query(
        `DELETE FROM review_history WHERE review_id IN
         (SELECT id FROM reviews WHERE booking_id = ANY($1::bigint[]))`,
        [allBookingIds],
      );
      await database.runtimeAdapter.query('DELETE FROM reviews WHERE booking_id = ANY($1::bigint[])', [allBookingIds]);
      await database.runtimeAdapter.query('DELETE FROM booking_history WHERE booking_id = ANY($1::bigint[])', [allBookingIds]);
    }
    if (taskIds.length) await database.runtimeAdapter.query('DELETE FROM event_vendor_tasks WHERE id = ANY($1::bigint[])', [taskIds]);
    if (expenseIds.length) await database.runtimeAdapter.query('DELETE FROM event_expenses WHERE id = ANY($1::bigint[])', [expenseIds]);
    if (budgetCategoryIds.length) {
      await database.runtimeAdapter.query('DELETE FROM event_budget_categories WHERE id = ANY($1::bigint[])', [budgetCategoryIds]);
    }
    if (allBookingIds.length) {
      await database.runtimeAdapter.inTransaction(async (transaction) => {
        await transaction.query(
          'SELECT id FROM bookings WHERE id = ANY($1::bigint[]) FOR UPDATE',
          [allBookingIds],
        );
        const complaints = await transaction.query(
          `SELECT id FROM complaints
           WHERE id = ANY($1::bigint[])
             OR booking_id = ANY($2::bigint[])
             OR user_id = ANY($3::bigint[])
           FOR UPDATE`,
          [complaintIds, allBookingIds, userIds],
        );
        const testComplaintIds = complaints.rows.map((row) => row.id);
        if (testComplaintIds.length) {
          await transaction.query(
            'DELETE FROM complaint_attachments WHERE complaint_id = ANY($1::bigint[])',
            [testComplaintIds],
          );
          await transaction.query(
            'DELETE FROM complaint_history WHERE complaint_id = ANY($1::bigint[])',
            [testComplaintIds],
          );
          const deletedComplaints = await transaction.query(
            'DELETE FROM complaints WHERE id = ANY($1::bigint[]) RETURNING id',
            [testComplaintIds],
          );
          assert.equal(deletedComplaints.rowCount, testComplaintIds.length);
        }
        const remainingComplaints = await transaction.query(
          'SELECT id FROM complaints WHERE booking_id = ANY($1::bigint[])',
          [allBookingIds],
        );
        assert.equal(remainingComplaints.rowCount, 0, 'Fixture bookings must have no remaining complaints.');
        await transaction.query('DELETE FROM bookings WHERE id = ANY($1::bigint[])', [allBookingIds]);
      });
    } else if (complaintIds.length) {
      await database.runtimeAdapter.inTransaction(async (transaction) => {
        const complaints = await transaction.query(
          'SELECT id FROM complaints WHERE id = ANY($1::bigint[]) FOR UPDATE',
          [complaintIds],
        );
        const testComplaintIds = complaints.rows.map((row) => row.id);
        if (testComplaintIds.length) {
          await transaction.query(
            'DELETE FROM complaint_attachments WHERE complaint_id = ANY($1::bigint[])',
            [testComplaintIds],
          );
          await transaction.query(
            'DELETE FROM complaint_history WHERE complaint_id = ANY($1::bigint[])',
            [testComplaintIds],
          );
          const deletedComplaints = await transaction.query(
            'DELETE FROM complaints WHERE id = ANY($1::bigint[]) RETURNING id',
            [testComplaintIds],
          );
          assert.equal(deletedComplaints.rowCount, testComplaintIds.length);
        }
      });
    }
    if (quoteIds.length) await database.runtimeAdapter.query('DELETE FROM quotations WHERE id = ANY($1::bigint[])', [quoteIds]);
    if (vendorId) await database.runtimeAdapter.query('DELETE FROM vendor_availability WHERE vendor_id = $1', [vendorId]);
    if (eventIds.length) {
      const deletedEvents = await database.runtimeAdapter.query(
        'DELETE FROM events WHERE id = ANY($1::bigint[]) RETURNING id',
        [eventIds],
      );
      assert.equal(deletedEvents.rowCount, eventIds.length, 'All booking integration events must be removed.');
    }
    if (customerEventId) {
      const deletedCustomerEvent = await database.runtimeAdapter.query(
        'DELETE FROM events WHERE id = $1 RETURNING id',
        [customerEventId],
      );
      assert.equal(deletedCustomerEvent.rowCount, 1, 'The customer integration event must be removed.');
    }
    if (serviceId) await database.runtimeAdapter.query('DELETE FROM services WHERE id = $1', [serviceId]);
    if (vendorId) await database.runtimeAdapter.query('DELETE FROM vendor_profiles WHERE id = $1', [vendorId]);
    if (userIds.length) {
      const cleanedUsers = await database.runtimeAdapter.query(
        `UPDATE users
         SET status = 'suspended', deleted_at = COALESCE(deleted_at, CURRENT_TIMESTAMP)
         WHERE id = ANY($1::bigint[])
         RETURNING id`,
        [userIds],
      );
      assert.equal(cleanedUsers.rowCount, userIds.length, 'All booking integration users must be soft-deleted.');
    }
    if (categoryId) await database.runtimeAdapter.query('DELETE FROM service_categories WHERE id = $1', [categoryId]);
    console.info(`NEON_BOOKING_CLEANUP_MS duration=${Math.round(performance.now() - cleanupStartedAt)}`);
  };

  try {
    await once(server, 'listening');
    const fixtureStartedAt = performance.now();
    const roles = (await database.runtimeAdapter.query(
      `SELECT LOWER(name) AS name, id FROM roles
       WHERE LOWER(name) = ANY($1::text[]) AND is_active = TRUE`,
      [['provider', 'customer']],
    )).rows;
    const rolesByName = new Map(roles.map((role) => [role.name, role]));
    const organizerRole = rolesByName.get('provider');
    const customerRole = rolesByName.get('customer');
    const vendorRole = rolesByName.get('provider');
    assert.ok(organizerRole && customerRole && vendorRole, 'seeded Provider and Customer roles must exist');

    const users = (await database.runtimeAdapter.query(
      `INSERT INTO users (full_name, email, password_hash, email_verified)
       VALUES ($1, $2, $3, TRUE), ($4, $5, $6, TRUE), ($7, $8, $9, TRUE),
              ($10, $11, $12, TRUE) RETURNING id, email`,
      [
        'Neon booking organizer', organizerEmail, 'integration-only-not-a-password',
        'Neon booking vendor', vendorEmail, 'integration-only-not-a-password',
        'Neon booking customer', customerEmail, 'integration-only-not-a-password',
        'Neon booking customer B', secondCustomerEmail, 'integration-only-not-a-password',
      ],
    )).rows;
    const userIdsByEmail = new Map(users.map((user) => [user.email, user.id]));
    organizerId = userIdsByEmail.get(organizerEmail);
    vendorUserId = userIdsByEmail.get(vendorEmail);
    customerId = userIdsByEmail.get(customerEmail);
    secondCustomerId = userIdsByEmail.get(secondCustomerEmail);
    await database.runtimeAdapter.query(
      'INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2), ($3, $4), ($5, $6), ($7, $8)',
      [organizerId, organizerRole.id, vendorUserId, vendorRole.id, customerId, customerRole.id, secondCustomerId, customerRole.id],
    );
    const legacyVendorRole = await database.runtimeAdapter.query(
      "SELECT id FROM roles WHERE LOWER(name) = 'vendor' ORDER BY is_active DESC LIMIT 1",
    );
    assert.ok(legacyVendorRole.rows[0], 'the legacy vendor role must exist for accurate provider capability fixtures');
    await database.runtimeAdapter.query(
      `INSERT INTO provider_role_migration_history
         (user_id, legacy_role_id, provider_role_id, provider_assignment_preexisting)
       VALUES ($1, $2, $3, FALSE)`,
      [vendorUserId, legacyVendorRole.rows[0].id, vendorRole.id],
    );
    await database.runtimeAdapter.query(
      `INSERT INTO user_sessions (token_hash, user_id, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '1 hour'), ($3, $4, NOW() + INTERVAL '1 hour'),
              ($5, $6, NOW() + INTERVAL '1 hour'), ($7, $8, NOW() + INTERVAL '1 hour')`,
      [
        hashToken(token), organizerId,
        hashToken(`${token}-vendor`), vendorUserId,
        hashToken(customerToken), customerId,
        hashToken(secondCustomerToken), secondCustomerId,
      ],
    );
    const startDate = new Date(Date.now() + 10 * 86400000).toISOString();
    const fixtures = await database.inTransaction(async (client) => {
      const createdCategoryId = (await client.query(
        'INSERT INTO service_categories (name) VALUES ($1) RETURNING id',
        [`Booking ${suffix.replaceAll('-', '')}`],
      )).rows[0].id;
      const createdVendorId = (await client.query(
        `INSERT INTO vendor_profiles (user_id, business_name, category_id, verification_status)
         VALUES ($1, $2, $3, 'verified') RETURNING id`,
        [vendorUserId, `Neon booking vendor ${suffix}`, createdCategoryId],
      )).rows[0].id;
      const createdServiceId = (await client.query(
        `INSERT INTO services (vendor_id, category_id, title, price, currency, status)
         VALUES ($1, $2, $3, 1250, 'ETB', 'active') RETURNING id`,
        [createdVendorId, createdCategoryId, `Neon booking service ${suffix}`],
      )).rows[0].id;
      const createdEventIds = [];
      for (const title of ['Neon booking event A', 'Neon booking event B']) {
        createdEventIds.push((await client.query(
          `INSERT INTO events (organizer_id, title, event_type, start_date, status, budget)
           VALUES ($1, $2, 'Integration', $3, 'active', 10000) RETURNING id`,
          [organizerId, `${title} ${suffix}`, startDate],
        )).rows[0].id);
      }
      return {
        categoryId: createdCategoryId,
        vendorId: createdVendorId,
        serviceId: createdServiceId,
        eventIds: createdEventIds,
      };
    });
    categoryId = fixtures.categoryId;
    vendorId = fixtures.vendorId;
    serviceId = fixtures.serviceId;
    eventIds.push(...fixtures.eventIds);
    console.info(`NEON_BOOKING_FIXTURES_MS duration=${Math.round(performance.now() - fixtureStartedAt)}`);

    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const cookie = (value) => `platform_session=${value}`;
    const request = async (path, sessionToken, options = {}, traceSlowRequest = true) => {
      const startedAt = performance.now();
      let response;
      try {
        response = await fetch(`${baseUrl}${path}`, {
          ...options,
          headers: {
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
            Cookie: cookie(sessionToken),
            ...options.headers,
          },
          signal: AbortSignal.timeout(60000),
        });
      } catch (error) {
        console.error(
          `NEON_BOOKING_REQUEST_FAILED method=${options.method || 'GET'} path=${new URL(path, baseUrl).pathname}`
            + ` duration=${Math.round(performance.now() - startedAt)} error=${error.message}`,
        );
        throw error;
      }
      const durationMs = Math.round(performance.now() - startedAt);
      requestTimings.push({ path: new URL(path, baseUrl).pathname, durationMs, status: response.status });
      if (traceSlowRequest && durationMs >= 1500) {
        console.info(
          `NEON_BOOKING_REQUEST_MS method=${options.method || 'GET'} path=${new URL(path, baseUrl).pathname}`
            + ` status=${response.status} duration=${durationMs}`
            + ` pool_active=${database.runtimePool.totalCount - database.runtimePool.idleCount}`
            + ` pool_idle=${database.runtimePool.idleCount} pool_waiting=${database.runtimePool.waitingCount}`,
        );
      }
      return response;
    };
    const percentile = (samples, quantile) => {
      const sorted = [...samples].sort((left, right) => left - right);
      const position = (sorted.length - 1) * quantile;
      const lower = Math.floor(position);
      const upper = Math.ceil(position);
      return Math.round(sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower));
    };
    const measureDashboardRequests = async (role, endpoints, sampleCount = 20) => {
      const samples = [];
      let latestData = {};
      for (let sample = 0; sample < sampleCount; sample += 1) {
        const results = await Promise.all(endpoints.map(async ({ name, path, sessionToken }) => {
          const startedAt = performance.now();
          const response = await request(path, sessionToken, {}, false);
          return { name, response, durationMs: Math.round(performance.now() - startedAt) };
        }));
        const bundleDurationMs = Math.max(...results.map(({ durationMs }) => durationMs));
        samples.push(bundleDurationMs);
        assert.ok(bundleDurationMs < 15000, `${role} dashboard sample ${sample + 1} exceeded the 15-second client timeout`);
        latestData = {};
        for (const { name, response } of results) {
          assert.equal(response.status, 200, `${role} dashboard ${name} endpoint should load`);
          latestData[name] = await response.json();
        }
      }
      console.info(
        `NEON_DASHBOARD_PERCENTILES role=${role} n=${samples.length}`
          + ` p50=${percentile(samples, 0.50)}ms`
          + ` p95=${percentile(samples, 0.95)}ms`
          + ` p99=${percentile(samples, 0.99)}ms`,
      );
      return latestData;
    };

    const organizerDashboard = await measureDashboardRequests('organizer', [
      { name: 'overview', path: '/api/platform/organizer/overview', sessionToken: token },
      { name: 'events', path: '/api/platform/events/mine', sessionToken: token },
      { name: 'bookings', path: '/api/platform/bookings', sessionToken: token },
    ]);
    const organizerVendors = await request(
      '/api/platform/vendors?page=1&limit=4&sort=recommended',
      token,
    );
    assert.equal(organizerVendors.status, 200);
    await organizerVendors.json();
    assert.equal(organizerDashboard.overview.data.totalEvents, 2);
    assert.deepEqual(
      organizerDashboard.events.data.map(({ id }) => id).sort((left, right) => left - right),
      eventIds.map(Number).sort((left, right) => left - right),
    );
    assert.deepEqual((await (await request('/api/platform/events/mine', customerToken)).json()).data, []);

    await measureDashboardRequests('vendor', [
      { name: 'overview', path: '/api/vendor/overview', sessionToken: `${token}-vendor` },
      { name: 'bookingRequests', path: '/api/vendor/booking-requests', sessionToken: `${token}-vendor` },
      { name: 'services', path: '/api/vendor/services', sessionToken: `${token}-vendor` },
      { name: 'notifications', path: '/api/vendor/notifications', sessionToken: `${token}-vendor` },
    ]);
    const vendorPagePaths = [
      '/api/vendor/profile',
      '/api/vendor/verification',
      `/api/vendor/services/${serviceId}/packages`,
      '/api/vendor/packages',
      '/api/vendor/categories',
      '/api/vendor/pricing',
      '/api/vendor/history',
      '/api/vendor/tasks',
      '/api/vendor/payments',
      '/api/vendor/messages',
      '/api/vendor/reviews',
      '/api/vendor/reports',
      '/api/vendor/account',
    ];
    const vendorPageResponses = await Promise.all(vendorPagePaths.map((path) => (
      request(path, `${token}-vendor`)
    )));
    await Promise.all(vendorPageResponses.map(async (response, index) => {
      assert.equal(response.status, 200, vendorPagePaths[index]);
      await response.json();
    }));

    await measureDashboardRequests('customer', [
      { name: 'overview', path: '/api/customer/overview', sessionToken: customerToken },
      { name: 'vendors', path: '/api/customer/vendors', sessionToken: customerToken },
      { name: 'services', path: '/api/customer/services', sessionToken: customerToken },
      { name: 'bookings', path: '/api/customer/bookings', sessionToken: customerToken },
      { name: 'events', path: '/api/customer/events', sessionToken: customerToken },
      { name: 'messages', path: '/api/customer/messages', sessionToken: customerToken },
      { name: 'notifications', path: '/api/customer/notifications', sessionToken: customerToken },
      { name: 'tasks', path: '/api/customer/tasks', sessionToken: customerToken },
    ]);

    await database.runtimeAdapter.query(
      `INSERT INTO vendor_availability (vendor_id, available_date, status, note)
       VALUES ($1, $2::date, 'available', 'integration availability fixture')`,
      [vendorId, startDate.slice(0, 10)],
    );

    const emptyOverviewResponse = await request('/api/customer/overview', token);
    assert.equal(emptyOverviewResponse.status, 200);
    assert.deepEqual((await emptyOverviewResponse.json()).data, {
      totalBookings: 0,
      pendingBookings: 0,
      confirmedBookings: 0,
      completedBookings: 0,
      completedEvents: 0,
      upcomingEvents: 2,
      pendingQuotations: 0,
      unreadMessages: 0,
      unreadNotifications: 0,
      outstandingPayments: 0,
      paidPaymentCount: 0,
      totalPaidByCurrency: [],
      wishlistCount: 0,
      openTasks: 0,
    });
    assert.equal((await request('/api/customer/overview', `${token}-vendor`)).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/customer/overview`)).status, 401);
    const invalidCustomerTask = await request('/api/customer/tasks', customerToken, {
      method: 'POST',
      body: JSON.stringify({ title: '   ' }),
    });
    assert.equal(invalidCustomerTask.status, 400);
    const customerTaskResponse = await request('/api/customer/tasks', customerToken, {
      method: 'POST',
      body: JSON.stringify({ title: `Customer task ${suffix}` }),
    });
    assert.equal(customerTaskResponse.status, 201);
    const customerTaskId = (await customerTaskResponse.json()).data.id;
    customerTaskIds.push(customerTaskId);
    const persistedCustomerTask = await database.runtimeAdapter.query(
      'SELECT user_id, title, status FROM customer_dashboard_tasks WHERE id = $1',
      [customerTaskId],
    );
    assert.equal(Number(persistedCustomerTask.rows[0].user_id), Number(customerId));
    assert.equal(persistedCustomerTask.rows[0].status, 'open');

    const completedCustomerTask = await request(`/api/customer/tasks/${customerTaskId}`, customerToken, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'completed' }),
    });
    assert.equal(completedCustomerTask.status, 200);
    const reopenedCustomerTask = await request(`/api/customer/tasks/${customerTaskId}`, customerToken, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'open' }),
    });
    assert.equal(reopenedCustomerTask.status, 200);
    assert.equal((await reopenedCustomerTask.json()).data.status, 'open');
    assert.equal((await request(`/api/customer/tasks/${customerTaskId}`, customerToken, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'invalid' }),
    })).status, 400);

    const secondCustomerTaskResponse = await request('/api/customer/tasks', secondCustomerToken, {
      method: 'POST',
      body: JSON.stringify({ title: `Customer B task ${suffix}` }),
    });
    assert.equal(secondCustomerTaskResponse.status, 201);
    const secondCustomerTaskId = (await secondCustomerTaskResponse.json()).data.id;
    customerTaskIds.push(secondCustomerTaskId);
    const [customerTaskList, secondCustomerTaskList, crossCustomerUpdate, crossCustomerDelete] = await Promise.all([
      request('/api/customer/tasks', customerToken),
      request('/api/customer/tasks', secondCustomerToken),
      request(`/api/customer/tasks/${secondCustomerTaskId}`, customerToken, {
        method: 'PATCH', body: JSON.stringify({ status: 'completed' }),
      }),
      request(`/api/customer/tasks/${secondCustomerTaskId}`, customerToken, { method: 'DELETE' }),
    ]);
    assert.deepEqual((await customerTaskList.json()).data.map((task) => task.id), [customerTaskId]);
    assert.ok((await secondCustomerTaskList.json()).data.some((task) => task.id === secondCustomerTaskId));
    assert.equal(crossCustomerUpdate.status, 404);
    assert.equal(crossCustomerDelete.status, 404);

    const refreshedCustomerToken = randomUUID() + randomUUID();
    await database.runtimeAdapter.query(
      `INSERT INTO user_sessions (token_hash, user_id, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '1 hour')`,
      [hashToken(refreshedCustomerToken), customerId],
    );
    const refreshedCustomerTasks = await request('/api/customer/tasks', refreshedCustomerToken);
    assert.equal(refreshedCustomerTasks.status, 200);
    assert.ok((await refreshedCustomerTasks.json()).data.some(
      (task) => task.id === customerTaskId && task.status === 'open',
    ));

    const customerAvailabilityDate = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);
    const [customerVendors, customerServices, customerCategories, customerEvents] = await Promise.all([
      request(`/api/customer/vendors?sort=recently-added&availableDate=${customerAvailabilityDate}`, token),
      request('/api/customer/services?sort=relevance&minReviews=0&maxReviews=10&feature=setup', token),
      request('/api/customer/categories', token),
      request('/api/customer/events', token),
    ]);
    assert.equal(customerVendors.status, 200);
    assert.equal((await customerVendors.json()).data.some((row) => row.id === Number(vendorId)), false);
    assert.equal(customerServices.status, 200);
    assert.equal(customerCategories.status, 200);
    assert.ok((await customerCategories.json()).data.some((row) => row.id === Number(categoryId)));
    assert.equal(customerEvents.status, 200);
    assert.deepEqual((await customerEvents.json()).data.map((row) => row.id).sort(), eventIds.map(Number).sort());

    customerEventId = (await database.runtimeAdapter.query(
      `INSERT INTO events (organizer_id, title, event_type, start_date, status, budget)
       VALUES ($1, $2, 'Integration', $3, 'active', 5000) RETURNING id`,
      [customerId, `Neon customer-owned event ${suffix}`, new Date(Date.now() + 10 * 86400000).toISOString()],
    )).rows[0].id;
    customerBookingId = (await database.runtimeAdapter.query(
      `INSERT INTO bookings
         (event_id, vendor_id, service_description, service_id, quoted_amount, currency, status)
       VALUES ($1, $2, 'Customer workspace service', $3, 75, 'ETB', 'requested') RETURNING id`,
      [customerEventId, vendorId, serviceId],
    )).rows[0].id;
    bookingIds.push(customerBookingId);
    const customerPayment = await database.runtimeAdapter.query(
      `INSERT INTO payments (booking_id, amount, currency, provider, provider_reference, status)
       VALUES ($1, 75.00, 'ETB', 'integration', $2, 'paid') RETURNING id`,
      [customerBookingId, `customer-payment-${suffix}`],
    );
    customerPaymentId = customerPayment.rows[0].id;
    const customerRefund = await database.runtimeAdapter.query(
      `INSERT INTO refund_requests
         (payment_id, requester_id, amount, currency, reason, status, idempotency_key)
       VALUES ($1, $2, 5.00, 'ETB', 'Customer workspace integration', 'pending', $3)
       RETURNING id`,
      [customerPaymentId, customerId, `customer-refund-${suffix}`],
    );
    customerRefundId = customerRefund.rows[0].id;
    const favoriteFlow = async () => {
      const favoriteResponse = await request('/api/customer/favorites', customerToken, {
        method: 'POST', body: JSON.stringify({ vendorId }),
      });
      assert.equal(favoriteResponse.status, 201);
      const favoriteList = await request('/api/customer/favorites', customerToken);
      assert.equal((await favoriteList.json()).data.some((row) => row.id === Number(vendorId)), true);
      assert.equal((await request('/api/customer/favorites', customerToken, {
        method: 'POST', body: JSON.stringify({ vendorId }),
      })).status, 409);
      assert.equal((await request(`/api/customer/favorites/${vendorId}`, customerToken, { method: 'DELETE' })).status, 204);
    };
    const savedServiceFlow = async () => {
      const savedServiceResponse = await request('/api/customer/saved-services', customerToken, {
        method: 'POST', body: JSON.stringify({ serviceId }),
      });
      assert.equal(savedServiceResponse.status, 201);
      const savedServiceList = await request('/api/customer/saved-services', customerToken);
      assert.equal((await savedServiceList.json()).data.some((row) => row.id === Number(serviceId)), true);
      assert.equal((await request(`/api/customer/saved-services/${serviceId}`, customerToken, { method: 'DELETE' })).status, 204);
    };
    await Promise.all([favoriteFlow(), savedServiceFlow()]);
    await request('/api/customer/favorites', customerToken, {
      method: 'POST', body: JSON.stringify({ vendorId }),
    }).then((response) => assert.equal(response.status, 201));
    await request('/api/customer/saved-services', customerToken, {
      method: 'POST', body: JSON.stringify({ serviceId }),
    }).then((response) => assert.equal(response.status, 201));
    const customerDashboardCounts = await request('/api/customer/overview', customerToken);
    assert.equal(customerDashboardCounts.status, 200);
    const customerDashboardSummary = (await customerDashboardCounts.json()).data;
    assert.equal(customerDashboardSummary.totalBookings, 1);
    assert.equal(customerDashboardSummary.wishlistCount, 2);
    assert.equal(customerDashboardSummary.paidPaymentCount, 1);
    assert.equal(customerDashboardSummary.openTasks, 1);
    assert.equal((await request(`/api/customer/tasks/${customerTaskId}`, refreshedCustomerToken, {
      method: 'DELETE',
    })).status, 204);
    const deletedCustomerTask = await database.runtimeAdapter.query(
      'SELECT id FROM customer_dashboard_tasks WHERE id = $1',
      [customerTaskId],
    );
    assert.equal(deletedCustomerTask.rowCount, 0);
    assert.equal((await request('/api/customer/tasks', refreshedCustomerToken)).status, 200);
    assert.equal((await request(`/api/customer/tasks/${secondCustomerTaskId}`, secondCustomerToken, {
      method: 'DELETE',
    })).status, 204);
    await request(`/api/customer/favorites/${vendorId}`, customerToken, { method: 'DELETE' });
    await request(`/api/customer/saved-services/${serviceId}`, customerToken, { method: 'DELETE' });

    const [created, budgetBefore] = await Promise.all([
      request('/api/platform/bookings', token, {
        method: 'POST',
        body: JSON.stringify({ eventId: eventIds[0], serviceId }),
      }),
      request(`/api/platform/organizer/events/${eventIds[0]}/budget`, token),
    ]);
    const createdBody = await created.json();
    assert.equal(created.status, 201, JSON.stringify(createdBody));
    const firstBookingId = createdBody.data.id;
    bookingIds.push(firstBookingId);
    assert.equal(createdBody.data.status, 'requested');
    const populatedOverviewResponse = await request('/api/customer/overview', token);
    assert.equal(populatedOverviewResponse.status, 200);
    const populatedOverview = (await populatedOverviewResponse.json()).data;
    assert.equal(populatedOverview.totalBookings, 1);
    assert.equal(populatedOverview.pendingBookings, 1);
    assert.equal(populatedOverview.confirmedBookings, 0);
    assert.equal(populatedOverview.completedBookings, 0);
    assert.equal(populatedOverview.completedEvents, 0);
    assert.equal(populatedOverview.upcomingEvents, 2);
    assert.equal(populatedOverview.pendingQuotations, 0);
    assert.equal(populatedOverview.unreadMessages, 0);
    assert.equal(populatedOverview.outstandingPayments, 0);
    assert.equal(populatedOverview.paidPaymentCount, 0);
    assert.deepEqual(populatedOverview.totalPaidByCurrency, []);

    assert.equal(budgetBefore.status, 200);
    assert.equal((await budgetBefore.json()).data.summary.remaining, 10000);
    const categoryResponse = await request(
      `/api/platform/organizer/events/${eventIds[0]}/budget/categories`,
      token,
      { method: 'POST', body: JSON.stringify({ name: 'Live catering', budgetLimit: 700 }) },
    );
    assert.equal(categoryResponse.status, 201);
    const budgetCategoryId = (await categoryResponse.json()).data.id;
    budgetCategoryIds.push(budgetCategoryId);
    const expenseResponse = await request(`/api/platform/organizer/events/${eventIds[0]}/expenses`, token, {
      method: 'POST',
      body: JSON.stringify({
        categoryId: budgetCategoryId,
        bookingId: firstBookingId,
        description: 'Live catering deposit',
        plannedAmount: 300,
        actualAmount: 250,
        expenseDate: new Date().toISOString().slice(0, 10),
      }),
    });
    assert.equal(expenseResponse.status, 201);
    expenseIds.push((await expenseResponse.json()).data.id);
    const budgetAfter = await request(`/api/platform/organizer/events/${eventIds[0]}/budget`, token);
    assert.equal(budgetAfter.status, 200);
    assert.deepEqual((await budgetAfter.json()).data.summary, {
      planned: 300, actual: 250, remaining: 9750,
    });
    const vendorExpenseResponse = await request(`/api/platform/organizer/events/${eventIds[0]}/expenses`, token, {
      method: 'POST',
      body: JSON.stringify({
        vendorId,
        description: 'Vendor-only expense',
        plannedAmount: 10,
        actualAmount: 0,
      }),
    });
    assert.equal(vendorExpenseResponse.status, 201);
    const vendorExpenseId = (await vendorExpenseResponse.json()).data.id;
    expenseIds.push(vendorExpenseId);
    const [vendorExpenseUpdate, budgetCategoryUpdate] = await Promise.all([
      request(`/api/platform/organizer/events/${eventIds[0]}/expenses/${vendorExpenseId}`, token, {
        method: 'PATCH',
        body: JSON.stringify({
          vendorId,
          description: 'Updated vendor-only expense',
          plannedAmount: 15,
          actualAmount: 5,
        }),
      }),
      request(`/api/platform/organizer/events/${eventIds[0]}/budget/categories/${budgetCategoryId}`, token, {
        method: 'PATCH',
        body: JSON.stringify({ name: 'Live catering update', budgetLimit: 800 }),
      }),
    ]);
    assert.equal(vendorExpenseUpdate.status, 200);
    assert.equal(budgetCategoryUpdate.status, 200);
    assert.equal((await request(
      `/api/platform/organizer/events/${eventIds[0]}/budget/categories/${budgetCategoryId}`,
      token,
      { method: 'DELETE' },
    )).status, 409);

    const taskResponse = await request(`/api/platform/organizer/events/${eventIds[0]}/tasks`, token, {
      method: 'POST',
      body: JSON.stringify({ bookingId: firstBookingId, title: 'Live vendor task', details: 'Verify table setup.' }),
    });
    assert.equal(taskResponse.status, 201);
    const taskId = (await taskResponse.json()).data.id;
    taskIds.push(taskId);
    const taskUpdate = await request(
      `/api/platform/organizer/events/${eventIds[0]}/tasks/${taskId}`,
      token,
      { method: 'PATCH', body: JSON.stringify({ title: 'Live vendor task updated', details: '', dueAt: null, status: 'in_progress' }) },
    );
    assert.equal(taskUpdate.status, 200);
    const taskList = await request(`/api/platform/organizer/events/${eventIds[0]}/tasks`, token);
    assert.equal((await taskList.json()).data.find((row) => row.id === taskId)?.status, 'in_progress');
    assert.equal((await database.runtimeAdapter.query(
      `SELECT n.id, h.id AS history_id FROM notifications n
       LEFT JOIN notification_history h ON h.notification_id = n.id
       WHERE n.related_entity_id = $1 AND n.title = 'Event preparation task'`,
      [String(eventIds[0])],
    )).rowCount, 1);
    assert.equal((await database.runtimeAdapter.query(
      `SELECT id FROM audit_logs WHERE actor_id = $1 AND action = 'organizer.vendor_task_created' AND entity_id = $2`,
      [organizerId, String(eventIds[0])],
    )).rowCount, 1);
    assert.equal((await request(`/api/platform/organizer/events/${eventIds[0]}/expenses/${vendorExpenseId}`, token, {
      method: 'DELETE',
    })).status, 204);
    expenseIds.splice(expenseIds.indexOf(vendorExpenseId), 1);
    assert.equal((await request(`/api/platform/organizer/events/${eventIds[0]}/expenses/${expenseIds[0]}`, token, {
      method: 'DELETE',
    })).status, 204);
    expenseIds.length = 0;
    assert.equal((await request(`/api/platform/organizer/events/${eventIds[0]}/budget/categories/${budgetCategoryId}`, token, {
      method: 'DELETE',
    })).status, 204);
    budgetCategoryIds.length = 0;
    assert.equal((await request(`/api/platform/organizer/events/${eventIds[0]}/tasks/${taskId}`, token, {
      method: 'DELETE',
    })).status, 204);
    taskIds.length = 0;

    const [customerList, vendorCustomerList, anonymousCustomerList, vendorRequests] = await Promise.all([
      request('/api/customer/bookings', token),
      request('/api/customer/bookings', `${token}-vendor`),
      fetch(`${baseUrl}/api/customer/bookings`),
      request('/api/vendor/booking-requests', `${token}-vendor`),
    ]);
    assert.equal(customerList.status, 200);
    assert.equal((await customerList.json()).data.some((row) => row.id === firstBookingId), true);
    assert.equal(vendorCustomerList.status, 403);
    assert.equal(anonymousCustomerList.status, 401);
    assert.equal(vendorRequests.status, 200);
    assert.equal((await vendorRequests.json()).data.some((row) => row.id === firstBookingId), true);

    const [duplicate, second] = await Promise.all([
      request('/api/platform/bookings', token, {
        method: 'POST',
        body: JSON.stringify({ eventId: eventIds[0], serviceId }),
      }),
      request('/api/platform/bookings', token, {
        method: 'POST',
        body: JSON.stringify({ eventId: eventIds[1], serviceId }),
      }),
    ]);
    assert.equal(duplicate.status, 409);

    const secondBody = await second.json();
    assert.equal(second.status, 201, JSON.stringify(secondBody));
    const secondBookingId = secondBody.data.id;
    bookingIds.push(secondBookingId);
    const [organizerBookingList, vendorBookingList] = await Promise.all([
      request('/api/platform/bookings', token),
      request('/api/platform/bookings', `${token}-vendor`),
    ]);
    assert.equal(organizerBookingList.status, 200);
    assert.equal((await organizerBookingList.json()).data.some((row) => row.id === firstBookingId), true);
    assert.equal(vendorBookingList.status, 200);
    assert.equal((await vendorBookingList.json()).data.some((row) => row.id === firstBookingId), true);

    const accept = (id) => request(`/api/platform/bookings/${id}/status`, `${token}-vendor`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'accepted' }),
    });
    const concurrentAccepts = await Promise.all([accept(firstBookingId), accept(secondBookingId)]);
    const statuses = await Promise.all(concurrentAccepts.map(async (response) => ({
      status: response.status, body: await response.json(),
    })));
    assert.deepEqual(statuses.map((item) => item.status).sort(), [200, 409]);
    const persistedBookings = await database.runtimeAdapter.query(
      'SELECT id, status FROM bookings WHERE id = ANY($1::bigint[]) ORDER BY id',
      [bookingIds],
    );
    assert.equal(persistedBookings.rows.filter((row) => row.status === 'accepted').length, 1);
    const bookingHistory = await database.runtimeAdapter.query(
      'SELECT action FROM booking_history WHERE booking_id = ANY($1::bigint[])',
      [bookingIds],
    );
    assert.equal(bookingHistory.rowCount, 3, 'both requests are recorded and only the accepted transition commits');
    const bookingNotifications = await database.runtimeAdapter.query(
      `SELECT n.id, h.id AS history_id FROM notifications n
       LEFT JOIN notification_history h ON h.notification_id = n.id
       WHERE n.related_entity_id = ANY($1::varchar[]) AND n.notification_type = 'booking'`,
      [bookingIds.map(String)],
    );
    assert.equal(bookingNotifications.rowCount, 3);
    assert.ok(bookingNotifications.rows.every((row) => row.history_id));
    const reservedDate = await database.runtimeAdapter.query(
      `SELECT status, note FROM vendor_availability WHERE vendor_id = $1 AND status = 'booked'`,
      [vendorId],
    );
    assert.equal(reservedDate.rowCount, 1);
    assert.match(reservedDate.rows[0].note, /^Booking #\d+$/);
    const acceptedBooking = persistedBookings.rows.find((row) => row.status === 'accepted');
    const vendorConfirmedBookings = await request('/api/vendor/bookings', `${token}-vendor`);
    assert.equal(vendorConfirmedBookings.status, 200);
    assert.equal((await vendorConfirmedBookings.json()).data.some(
      (row) => Number(row.id) === Number(acceptedBooking.id),
    ), true);
    const cancellation = await request(`/api/platform/bookings/${acceptedBooking.id}/status`, token, {
      method: 'PATCH', body: JSON.stringify({ status: 'cancelled', reason: 'Integration cancellation' }),
    });
    assert.equal(cancellation.status, 200);
    const releasedDate = await database.runtimeAdapter.query(
      `SELECT available_date, status, note FROM vendor_availability WHERE vendor_id = $1 AND status = 'available'`,
      [vendorId],
    );
    assert.equal(releasedDate.rowCount, 1);
    assert.equal(releasedDate.rows[0].note, null);
    const historyAfterCancellation = await database.runtimeAdapter.query(
      'SELECT action FROM booking_history WHERE booking_id = ANY($1::bigint[])',
      [bookingIds],
    );
    assert.equal(historyAfterCancellation.rowCount, 4);
    const bookingAudit = await database.runtimeAdapter.query(
      `SELECT action FROM audit_logs
       WHERE entity_type = 'booking' AND entity_id = ANY($1::varchar[])
         AND action IN ('booking.accepted', 'booking.cancelled')`,
      [bookingIds.map(String)],
    );
    assert.ok(bookingAudit.rowCount >= 2);
    const notificationsAfterCancellation = await database.runtimeAdapter.query(
      `SELECT n.id, h.id AS history_id FROM notifications n
       LEFT JOIN notification_history h ON h.notification_id = n.id
       WHERE n.related_entity_id = ANY($1::varchar[]) AND n.notification_type = 'booking'`,
      [bookingIds.map(String)],
    );
    assert.equal(notificationsAfterCancellation.rowCount, 4);
    assert.ok(notificationsAfterCancellation.rows.every((row) => row.history_id));

    const vendorAvailability = await request('/api/vendor/availability', `${token}-vendor`);
    assert.equal(vendorAvailability.status, 200);
    const vendorAvailabilityBody = await vendorAvailability.json();
    const releasedDateOnly = String(releasedDate.rows[0].available_date).slice(0, 10);
    assert.equal(vendorAvailabilityBody.data.schedule.some(
      (row) => row.date === releasedDateOnly && row.status === 'available',
    ), true, JSON.stringify(vendorAvailabilityBody.data.schedule));
    const availableDate = new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10);
    const availability = await request('/api/vendor/availability', `${token}-vendor`, {
      method: 'POST', body: JSON.stringify({ date: availableDate, status: 'available', note: 'integration' }),
    });
    assert.equal(availability.status, 201);
    const availabilityUpdate = await request(`/api/vendor/availability/${availableDate}`, `${token}-vendor`, {
      method: 'PATCH', body: JSON.stringify({ status: 'blocked', note: 'test block' }),
    });
    assert.equal(availabilityUpdate.status, 200);
    const availabilityDelete = await request(`/api/vendor/availability/${availableDate}`, `${token}-vendor`, {
      method: 'DELETE',
    });
    assert.equal(availabilityDelete.status, 204);

    const quoteRequest = await request('/api/platform/service-quote-requests', token, {
      method: 'POST',
      body: JSON.stringify({
        serviceId, eventId: eventIds[0], eventDate: new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 16),
        eventLocation: 'Test location', eventType: 'Integration', contactPhone: '+251911123456',
        requestKey: randomUUID(), message: 'Neon quotation workflow',
      }),
    });
    const quoteBody = await quoteRequest.json();
    assert.equal(quoteRequest.status, 201, JSON.stringify(quoteBody));
    const quoteId = quoteBody.data.id;
    quoteIds.push(quoteId);
    const [vendorQuoteList, response] = await Promise.all([
      request('/api/vendor/quotations', `${token}-vendor`),
      request(`/api/platform/quotations/${quoteId}/respond`, `${token}-vendor`, {
        method: 'PATCH', body: JSON.stringify({ status: 'sent', amount: 1400, validUntil: availableDate }),
      }),
    ]);
    assert.equal(vendorQuoteList.status, 200);
    assert.equal((await vendorQuoteList.json()).data.some((row) => row.id === quoteId), true);

    assert.equal(response.status, 200);
    const organizerQuoteList = await request('/api/platform/organizer/quotations', token);
    assert.equal(organizerQuoteList.status, 200);
    assert.equal((await organizerQuoteList.json()).data.find((row) => row.id === quoteId)?.eventTitle, `Neon booking event A ${suffix}`);
    const revision = await request(`/api/platform/organizer/quotations/${quoteId}/decision`, token, {
      method: 'PATCH', body: JSON.stringify({ status: 'revision_requested', reason: 'Please adjust schedule' }),
    });
    assert.equal(revision.status, 200);
    const revisedResponse = await request(`/api/platform/quotations/${quoteId}/respond`, `${token}-vendor`, {
      method: 'PATCH', body: JSON.stringify({ status: 'sent', amount: 1400, validUntil: availableDate }),
    });
    assert.equal(revisedResponse.status, 200);
    const customerQuotes = await request('/api/customer/quotations', token);
    assert.equal(customerQuotes.status, 200);
    assert.equal((await customerQuotes.json()).data.find((row) => row.id === quoteId)?.status, 'sent');
    const decision = await request(`/api/customer/quotations/${quoteId}/decision`, token, {
      method: 'PATCH', body: JSON.stringify({ status: 'accepted' }),
    });
    assert.equal(decision.status, 200);
    const [quoteStatus, persistedQuoteResult, quoteNotifications] = await Promise.all([
      database.runtimeAdapter.query('SELECT status, amount, currency FROM quotations WHERE id = $1', [quoteId]),
      database.runtimeAdapter.query(
        'SELECT vendor_id, customer_id, event_id, service_id, amount, currency FROM quotations WHERE id = $1',
        [quoteId],
      ),
      database.runtimeAdapter.query(
        `SELECT n.id, h.id AS history_id FROM notifications n
         LEFT JOIN notification_history h ON h.notification_id = n.id
         WHERE n.related_entity_id = $1 AND n.notification_type IN ('quotation', 'booking')`,
        [String(quoteId)],
      ),
    ]);
    assert.equal(quoteStatus.rows[0].status, 'accepted');
    const persistedQuote = persistedQuoteResult.rows[0];
    assert.equal(Number(persistedQuote.vendor_id), Number(vendorId));
    assert.equal(Number(persistedQuote.customer_id), Number(organizerId));
    assert.equal(Number(persistedQuote.event_id), Number(eventIds[0]));
    assert.equal(Number(persistedQuote.service_id), Number(serviceId));
    assert.equal(Number(persistedQuote.amount), 1400);
    assert.equal(persistedQuote.currency.trim(), 'ETB');
    assert.equal(quoteNotifications.rowCount, 5);
    assert.ok(quoteNotifications.rows.every((row) => row.history_id));

    foreignPaymentId = (await database.runtimeAdapter.query(
      `INSERT INTO payments (booking_id, amount, currency, provider, provider_reference, status)
       VALUES ($1, 25.00, 'ETB', 'integration', $2, 'paid') RETURNING id`,
      [firstBookingId, `foreign-customer-payment-${suffix}`],
    )).rows[0].id;
    const [customerPaymentList, customerPaymentDetails, foreignPaymentDetails, customerRefundList] = await Promise.all([
      request('/api/customer/payments', customerToken),
      request(`/api/customer/payments/${customerPaymentId}`, customerToken),
      request(`/api/customer/payments/${foreignPaymentId}`, customerToken),
      request('/api/customer/refunds', customerToken),
    ]);
    assert.equal(customerPaymentList.status, 200);
    assert.ok((await customerPaymentList.json()).data.some((row) => row.id === Number(customerPaymentId)));
    assert.equal(customerPaymentDetails.status, 200);
    const customerPaymentBody = (await customerPaymentDetails.json()).data;
    assert.ok(customerPaymentBody.refunds.some((row) => row.id === Number(customerRefundId)));
    assert.equal(foreignPaymentDetails.status, 404);
    assert.equal(customerRefundList.status, 200);
    assert.ok((await customerRefundList.json()).data.some((row) => row.id === Number(customerRefundId)));

    const customerRescheduleTarget = new Date(Date.now() + 20 * 86400000);
    const padCustomerDate = (value) => String(value).padStart(2, '0');
    const customerScheduledDate = `${customerRescheduleTarget.getFullYear()}-${padCustomerDate(customerRescheduleTarget.getMonth() + 1)}-${padCustomerDate(customerRescheduleTarget.getDate())}T12:00`;
    const customerRescheduled = await request(`/api/customer/bookings/${customerBookingId}/reschedule`, customerToken, {
      method: 'PATCH',
      body: JSON.stringify({ scheduledDate: customerScheduledDate, reason: 'Neon customer reschedule' }),
    });
    const customerRescheduleBody = await customerRescheduled.json();
    assert.equal(customerRescheduled.status, 200, JSON.stringify(customerRescheduleBody));
    assert.equal(customerRescheduleBody.data.scheduled_date.slice(0, 16).replace(' ', 'T'), customerScheduledDate);
    const persistedCustomerReschedule = await database.runtimeAdapter.query(
      `SELECT b.scheduled_date, h.action, h.reason FROM bookings b
       JOIN booking_history h ON h.booking_id = b.id
       WHERE b.id = $1 AND h.action = 'rescheduled'`,
      [customerBookingId],
    );
    assert.equal(persistedCustomerReschedule.rowCount, 1);
    assert.equal(persistedCustomerReschedule.rows[0].reason, 'Neon customer reschedule');

    const [customerWorkspaceMessage, vendorReply] = await Promise.all([
      request('/api/customer/messages', customerToken, {
        method: 'POST',
        body: JSON.stringify({ bookingId: customerBookingId, body: 'Please confirm setup time.' }),
      }),
      request('/api/vendor/messages', `${token}-vendor`, {
        method: 'POST',
        body: JSON.stringify({ bookingId: customerBookingId, body: 'Setup time confirmed.' }),
      }),
    ]);
    assert.equal(customerWorkspaceMessage.status, 201);
    assert.equal(vendorReply.status, 201);
    const customerMessageId = (await customerWorkspaceMessage.json()).data.id;
    const vendorReplyId = (await vendorReply.json()).data.id;
    const [customerMessages, customerMessageAudit] = await Promise.all([
      request('/api/customer/messages', customerToken),
      database.runtimeAdapter.query(
        `SELECT COUNT(*)::integer AS total FROM audit_logs
         WHERE actor_id = $1 AND action = 'customer.message_sent' AND entity_id = $2`,
        [customerId, String(customerBookingId)],
      ),
    ]);
    assert.equal(customerMessages.status, 200);
    const customerMessageRows = (await customerMessages.json()).data;
    assert.ok(customerMessageRows.some((row) => row.id === customerMessageId));
    assert.ok(customerMessageRows.some((row) => row.id === vendorReplyId));
    const customerMessageRead = await request(`/api/customer/messages/${vendorReplyId}/read`, customerToken, {
      method: 'POST',
    });
    assert.equal(customerMessageRead.status, 200);
    assert.equal((await customerMessageRead.json()).data.read, true);
    const foreignMessage = await database.runtimeAdapter.query(
      `INSERT INTO messages (sender_id, recipient_id, booking_id, subject, body)
       VALUES ($1, $2, $3, 'Foreign booking message', 'Not owned by this customer') RETURNING id`,
      [vendorUserId, customerId, firstBookingId],
    );
    const [foreignMessageRead, vendorMessageList] = await Promise.all([
      request(`/api/customer/messages/${foreignMessage.rows[0].id}/read`, customerToken, { method: 'POST' }),
      request('/api/customer/messages', `${token}-vendor`),
    ]);
    assert.equal(foreignMessageRead.status, 404);
    assert.equal(vendorMessageList.status, 403);
    assert.equal(customerMessageAudit.rows[0].total, 1);

    const customerNotificationRows = (await database.runtimeAdapter.query(
      `INSERT INTO notifications
         (user_id, title, message, notification_type, related_entity_type, related_entity_id)
       VALUES ($1, $2, 'Customer notification integration', 'booking', 'booking', $3),
              ($1, $4, 'Customer notification integration', 'booking', 'booking', $3)
       RETURNING id`,
      [customerId, 'Customer workspace read', String(customerBookingId), 'Customer workspace bulk'],
    )).rows.map((row) => row.id);
    const customerNotifications = await request('/api/customer/notifications', customerToken);
    assert.equal(customerNotifications.status, 200);
    assert.ok((await customerNotifications.json()).data.some((row) => row.id === Number(customerNotificationRows[0])));
    assert.equal((await request(`/api/customer/notifications/${customerNotificationRows[0]}/read`, customerToken, {
      method: 'POST',
    })).status, 200);
    assert.equal((await request(`/api/customer/notifications/${customerNotificationRows[0]}/read`, customerToken, {
      method: 'POST',
    })).status, 200);
    assert.equal((await request('/api/customer/notifications/read-all', customerToken, {
      method: 'POST',
    })).status, 200);
    const customerNotificationState = await database.runtimeAdapter.query(
      `SELECT n.status, COUNT(h.id)::integer AS read_history
       FROM notifications n LEFT JOIN notification_history h ON h.notification_id = n.id AND h.action = 'read'
       WHERE n.id = ANY($1::bigint[]) GROUP BY n.id ORDER BY n.id`,
      [customerNotificationRows],
    );
    assert.deepEqual(customerNotificationState.rows.map((row) => row.status), ['read', 'read']);
    assert.deepEqual(customerNotificationState.rows.map((row) => row.read_history), [1, 1]);

    await database.runtimeAdapter.query(
      "UPDATE bookings SET status = 'completed' WHERE id = $1",
      [customerBookingId],
    );
    const customerReview = await request('/api/customer/reviews', customerToken, {
      method: 'POST',
      body: JSON.stringify({ bookingId: customerBookingId, rating: 4, comment: 'Customer review integration' }),
    });
    assert.equal(customerReview.status, 201);
    const customerReviewId = (await customerReview.json()).data.id;
    const [customerReviews, duplicateReview] = await Promise.all([
      request('/api/customer/reviews', customerToken),
      request('/api/customer/reviews', customerToken, {
        method: 'POST',
        body: JSON.stringify({ bookingId: customerBookingId, rating: 5, comment: 'Duplicate review' }),
      }),
    ]);
    assert.equal(customerReviews.status, 200);
    assert.ok((await customerReviews.json()).data.some((row) => row.id === customerReviewId));
    assert.equal(duplicateReview.status, 409);

    const complaintResponse = await request('/api/customer/complaints', customerToken, {
      method: 'POST',
      body: JSON.stringify({
        bookingId: customerBookingId,
        category: 'payment_billing',
        subject: 'Customer complaint integration',
        details: 'The service did not match the confirmed arrangement.',
      }),
    });
    const complaintBody = await complaintResponse.json();
    assert.equal(complaintResponse.status, 201, JSON.stringify(complaintBody));
    const complaintId = complaintBody.data.id;
    complaintIds.push(complaintId);
    assert.match(complaintBody.data.reference, /^CMP-\d{6}$/);
    const [foreignComplaint, complaintList, complaintDetail, vendorComplaintList, foreignBookingComplaint] = await Promise.all([
      request(`/api/customer/complaints/${complaintId}`, token),
      request('/api/customer/complaints', customerToken),
      request(`/api/customer/complaints/${complaintId}`, customerToken),
      request('/api/customer/complaints', `${token}-vendor`),
      request('/api/customer/complaints', customerToken, {
        method: 'POST',
        body: JSON.stringify({
          bookingId: firstBookingId,
          subject: 'Foreign booking',
          details: 'This booking belongs to another organizer.',
        }),
      }),
    ]);
    assert.equal(foreignComplaint.status, 404);
    assert.equal(complaintList.status, 200);
    const complaintListBody = await complaintList.json();
    assert.ok(complaintListBody.data.some((row) => row.id === complaintId));
    assert.equal(complaintDetail.status, 200);
    assert.equal((await complaintDetail.json()).data.history[0].action, 'created');
    const listedComplaint = complaintListBody.data.find((row) => row.id === complaintId);
    assert.equal(listedComplaint.category, 'payment_billing');
    const invalidReply = await request(`/api/customer/complaints/${complaintId}/replies`, customerToken, {
      method: 'POST',
      body: JSON.stringify({ message: 'no' }),
    });
    const foreignReply = await request(`/api/customer/complaints/${complaintId}/replies`, token, {
      method: 'POST',
      body: JSON.stringify({ message: 'This is not my ticket.' }),
    });
    assert.equal(invalidReply.status, 400);
    assert.equal(foreignReply.status, 404);
    const customerReply = await request(`/api/customer/complaints/${complaintId}/replies`, customerToken, {
      method: 'POST',
      body: JSON.stringify({ message: 'Please help resolve this billing question.' }),
    });
    assert.equal(customerReply.status, 201);
    const complaintAfterReply = await request('/api/customer/complaints', customerToken);
    const repliedComplaint = (await complaintAfterReply.json()).data.find((row) => row.id === complaintId);
    assert.ok(repliedComplaint.history.some((entry) => entry.action === 'customer_reply'
      && entry.details.message === 'Please help resolve this billing question.'));
    assert.equal(vendorComplaintList.status, 403);
    assert.equal(foreignBookingComplaint.status, 404);

    const pdf = Buffer.from('%PDF-1.7\nNeon complaint attachment\n');
    const attachmentResponse = await fetch(
      `${baseUrl}/api/customer/complaints/${complaintId}/attachments?filename=proof.pdf`,
      { method: 'POST', headers: { Cookie: cookie(customerToken), 'Content-Type': 'application/pdf' }, body: pdf },
    );
    const attachmentBody = await attachmentResponse.json();
    assert.equal(attachmentResponse.status, 201, JSON.stringify(attachmentBody));
    const attachmentId = attachmentBody.data.id;
    const [attachmentDownload, foreignAttachmentDownload, invalidAttachment, persistedComplaint] = await Promise.all([
      fetch(`${baseUrl}/api/customer/complaints/${complaintId}/attachments/${attachmentId}`, {
        headers: { Cookie: cookie(customerToken) },
      }),
      fetch(`${baseUrl}/api/customer/complaints/${complaintId}/attachments/${attachmentId}`, {
        headers: { Cookie: cookie(token) },
      }),
      request(`/api/customer/complaints/${complaintId}/attachments`, customerToken, {
        method: 'POST',
        headers: { 'Content-Type': 'application/pdf' },
        body: 'not a pdf',
      }),
      database.runtimeAdapter.query(
        `SELECT c.status, h.action, a.file_size, a.sha256, al.action AS audit_action
         FROM complaints c
         JOIN complaint_history h ON h.complaint_id = c.id
         JOIN complaint_attachments a ON a.complaint_id = c.id
         JOIN audit_logs al ON al.entity_type = 'complaint' AND al.entity_id = c.id::varchar
         WHERE c.id = $1 AND h.action = 'attachment_added' AND al.action = 'complaint.attachment_added'`,
        [complaintId],
      ),
    ]);
    assert.equal(attachmentDownload.status, 200);
    assert.deepEqual(Buffer.from(await attachmentDownload.arrayBuffer()), pdf);
    assert.equal(foreignAttachmentDownload.status, 404);
    assert.equal(invalidAttachment.status, 400);
    assert.equal(persistedComplaint.rowCount, 1);
    assert.equal(persistedComplaint.rows[0].status, 'open');
    assert.equal(persistedComplaint.rows[0].action, 'attachment_added');
    assert.equal(persistedComplaint.rows[0].file_size, pdf.length);
    assert.equal(persistedComplaint.rows[0].audit_action, 'complaint.attachment_added');
    await database.runtimeAdapter.query(
      "UPDATE complaints SET status = 'closed' WHERE id = $1",
      [complaintId],
    );
    const closedTicketReply = await request(`/api/customer/complaints/${complaintId}/replies`, customerToken, {
      method: 'POST',
      body: JSON.stringify({ message: 'Please reopen this ticket.' }),
    });
    assert.equal(closedTicketReply.status, 409);
    console.log('Neon booking, communication, notification, review, complaint, attachment, payment, refund, quotation, and availability integration passed.');
  } finally {
    const slowestRequests = [...requestTimings]
      .sort((left, right) => right.durationMs - left.durationMs)
      .slice(0, 8)
      .map(({ path, durationMs, status }) => `${path}:${durationMs}ms:${status}`);
    console.info(
      `NEON_BOOKING_REQUEST_SUMMARY count=${requestTimings.length}`
        + ` total=${requestTimings.reduce((total, request) => total + request.durationMs, 0)}`
        + ` slowest=${slowestRequests.join('|') || 'none'}`,
    );
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
    try {
      await cleanup();
    } finally {
      await database.close();
    }
  }
});
