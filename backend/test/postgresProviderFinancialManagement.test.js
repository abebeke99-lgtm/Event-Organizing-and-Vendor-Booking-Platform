import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { hashToken } from '../src/lib/security.js';
import { createPostgresProviderFinancialManagementRouter } from '../src/routes/postgresProviderFinancialManagement.js';

function createServer() {
  const statements = [];
  const database = {
    async query(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes("setting_key = 'platform_currency'")) return { rows: [{ setting_value: 'ETB' }] };
      if (sql.includes('AS total_revenue')) return { rows: [{ total_revenue: '2500.00' }] };
      if (sql.includes('AS net_earnings') && sql.includes('GROUP BY UPPER')) {
        return { rows: [{ currency: 'ETB', gross_revenue: '1000.00', net_earnings: '950.00', pending_amount: '125.00', refunded_amount: '50.00', paid_count: 2, pending_count: 1 }] };
      }
      if (sql.includes("DATE_TRUNC('month', CURRENT_DATE)")) return { rows: [{ net_earnings: '300.00' }] };
      if (sql.includes('GROUP BY p.status')) {
        return { rows: [
          { status: 'failed', count: 1, amount: '25.00' },
          { status: 'paid', count: 2, amount: '1000.00' },
          { status: 'pending', count: 1, amount: '125.00' },
        ] };
      }
      if (sql.includes('DATE_TRUNC')) {
        return { rows: [{ period: '2026-12-01', net_earnings: '950.00', refunded_amount: '50.00' }] };
      }
      if (sql.includes('AS service') && sql.includes('GROUP BY COALESCE')) {
        return { rows: [{ service: 'Florist', net_earnings: '950.00' }] };
      }
      if (sql.includes('GROUP BY e.title')) return { rows: [{ event: 'Winter Wedding', net_earnings: '900.00' }] };
      if (sql.includes('GROUP BY poi.product_name_snapshot')) return { rows: [{ product: 'Table Centerpiece', net_earnings: '150.00' }] };
      if (sql.includes('SELECT DISTINCT UPPER')) return { rows: [{ currency: 'ETB' }, { currency: 'USD' }] };
      if (sql.includes('COUNT(*)::int AS total')) return { rows: [{ total: 1 }] };
      if (sql.includes('FROM bank_transfers t WHERE') && sql.includes('ORDER BY t.created_at')) {
        return { rows: [{
          id: 33,
          from_account: 'Platform Bank',
          to_account: 'Provider Bank',
          sender_name: 'EventHub',
          receiver_name: 'Provider',
          amount: '300.00',
          currency: 'ETB',
          reference: 'TRF-provider-33',
          status: 'completed',
          created_at: '2026-12-10T12:00:00.000Z',
        }] };
      }
      if (sql.includes('AS total_received') && sql.includes('FROM bank_transfers')) {
        return { rows: [{
          total_received: '300.00',
          total_sent: '20.00',
          total_pending: '25.00',
          completed_count: 1,
          failed_count: 0,
          balance: '280.00',
        }] };
      }
      if (sql.includes('COALESCE(refunds.refunded, 0)::numeric AS refunded')) {
        return { rows: [{
          id: 501,
          booking_id: 8,
          amount: '1000.00',
          currency: 'ETB',
          provider: 'chapa',
          provider_reference: 'TX-501',
          status: 'paid',
          created_at: '2026-12-05T10:00:00.000Z',
          service: 'Florist',
          event: 'Winter Wedding',
          customer: 'Customer Name',
          refunded: '50.00',
        }] };
      }
      if (sql.includes('SELECT r.id, r.payment_id')) return { rows: [{
        id: 79,
        payment_id: 501,
        booking_id: 8,
        amount: '50.00',
        currency: 'ETB',
        status: 'succeeded',
        created_at: '2026-12-06T10:00:00.000Z',
        provider_reference: 'TX-501',
        provider: 'chapa',
        event: 'Winter Wedding',
        service: 'Florist',
      }] };
      if (sql.includes('SELECT id, amount, COALESCE')) return { rows: [{
        id: 79, amount: '50.00', currency: 'ETB', status: 'succeeded',
        created_at: '2026-12-06T10:00:00.000Z',
      }] };
      if (sql.includes('SELECT action, from_status')) return { rows: [{
        action: 'payment_confirmed',
        from_status: 'pending',
        to_status: 'paid',
        created_at: '2026-12-05T10:00:00.000Z',
      }] };
      if (sql.includes('SELECT p.id, p.booking_id')) {
        if (values.includes('%PO-90%')) {
          return { rows: [{
            id: 502,
            booking_id: null,
            order_id: 90,
            amount: '150.00',
            currency: 'ETB',
            provider: 'chapa',
            provider_reference: 'TX-502',
            status: 'paid',
            created_at: '2026-12-07T10:00:00.000Z',
            service_name: 'Table Centerpiece',
            event_title: null,
            customer_name: 'Customer Name',
            refunded_amount: '0',
          }] };
        }
        return { rows: [{
          id: 501,
          booking_id: 8,
          amount: '1000.00',
          currency: 'ETB',
          provider: 'chapa',
          provider_reference: 'TX-501',
          status: 'paid',
          created_at: '2026-12-05T10:00:00.000Z',
          service_name: 'Florist',
          event_title: 'Winter Wedding',
          customer_name: 'Customer Name',
          refunded_amount: '50.00',
        }] };
      }
      throw new Error(`Unexpected financial query: ${sql}`);
    },
  };
  const app = express();
  app.use((req, _res, next) => {
    req.platformUser = {
      id: Number(req.get('x-provider-id') || 17),
      role: 'provider',
      permissions: req.get('x-no-permission') === 'true' ? [] : ['payments.view_own'],
    };
    next();
  });
  app.use('/api/provider/financial-management', createPostgresProviderFinancialManagementRouter({ database }));
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));
  const server = app.listen(0, '127.0.0.1');
  return { server, statements };
}

async function withServer(run) {
  const harness = createServer();
  await once(harness.server, 'listening');
  try {
    await run(`http://127.0.0.1:${harness.server.address().port}/api/provider/financial-management`, harness);
  } finally {
    harness.server.close();
  }
}

test('provider financial summary reports only scoped verified payments and discloses unavailable payout ledgers', async () => {
  await withServer(async (root, { statements }) => {
    const response = await fetch(`${root}/summary?from=2026-12-01&to=2026-12-31&currency=ETB&granularity=day`);
    assert.equal(response.status, 200, await response.clone().text());
    const body = await response.json();
    assert.equal(body.data.totalRevenue, 2500);
    assert.equal(body.data.netEarnings, 950);
    assert.equal(body.data.grossRevenue, 1000);
    assert.deepEqual(body.data.byEvent[0], { event: 'Winter Wedding', amount: 900 });
    assert.deepEqual(body.data.byProduct[0], { product: 'Table Centerpiece', amount: 150 });
    assert.equal(body.data.monthlyRevenue, 300);
    assert.equal(body.data.totalPayments, 4);
    assert.equal(body.data.failedCount, 1);
    assert.deepEqual(body.data.paymentStatuses.map((item) => item.status), ['failed', 'paid', 'pending']);
    assert.equal(body.data.pendingPayments, 125);
    assert.equal(body.data.refunded, 50);
    assert.deepEqual(body.data.currencyOptions, ['ETB', 'USD']);
    assert.equal(body.data.payoutsConfigured, false);
    assert.equal(body.data.feesRecorded, false);
    assert.equal(body.data.trend[0].period, '2026-12-01');
    assert.equal(body.data.byService[0].service, 'Florist');
    const lifetimeRevenue = statements.find(({ sql }) => sql.includes('AS total_revenue'));
    assert.match(lifetimeRevenue.sql, /vp\.user_id = \$1/);
    assert.deepEqual(lifetimeRevenue.values, [17, 'ETB']);
    assert.doesNotMatch(lifetimeRevenue.sql, /product_order_items/);
    const currentMonthRevenue = statements.find(({ sql }) => sql.includes("DATE_TRUNC('month', CURRENT_DATE)"));
    assert.match(currentMonthRevenue.sql, /UPPER\(COALESCE\(NULLIF\(BTRIM\(p\.currency\), ''\), \$2\)\) = \$2/);
    assert.deepEqual(currentMonthRevenue.values, [17, 'ETB']);
    for (const { sql, values } of statements.slice(1, 4)) {
      assert.match(sql, /vp\.user_id = \$1/);
      assert.equal(values[0], 17);
      assert.doesNotMatch(sql, /\?/);
    }
  });
});

test('provider transaction filters paginate and preserve provider ownership in every query', async () => {
  await withServer(async (root, { statements }) => {
    const response = await fetch(`${root}/transactions?from=2026-12-01&to=2026-12-31&status=paid&search=TX-501&page=2&pageSize=5`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.data[0].reference, 'TX-501');
    assert.equal(body.data[0].bookingReference, 'BK-000008');
    assert.equal(body.data[0].refunded, 50);
    assert.deepEqual(body.pagination, { page: 2, pageSize: 5, total: 1, totalPages: 1 });
    const count = statements.find(({ sql }) => sql.includes('COUNT(*)::int AS total'));
    const rows = statements.find(({ sql }) => sql.includes('SELECT p.id, p.booking_id'));
    assert.deepEqual(count.values, [17, '2026-12-01', '2026-12-31', 'paid', '%TX-501%']);
    assert.deepEqual(rows.values, [17, '2026-12-01', '2026-12-31', 'paid', '%TX-501%', 5, 5]);
    assert.match(count.sql, /vp\.user_id = \$1/);
    assert.match(rows.sql, /vp\.user_id = \$1/);
  });
});

test('provider financial history includes verified product-order payments', async () => {
  await withServer(async (root, { statements }) => {
    const response = await fetch(`${root}/transactions?from=2026-12-01&to=2026-12-31&currency=ETB&status=all&search=PO-90&page=1&pageSize=10`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.data[0].productOrderId, 90);
    assert.equal(body.data[0].bookingReference, 'PO-90');
    assert.equal(body.data[0].service, 'Table Centerpiece');
    const rows = statements.find(({ sql }) => sql.includes('SELECT p.id, p.booking_id'));
    assert.match(rows.sql, /LEFT JOIN product_orders po ON po.id = p\.order_id/);
    assert.match(rows.sql, /vp\.user_id = \$1/);
  });
});

test('provider transfer history and balances are scoped to the authenticated provider', async () => {
  await withServer(async (root, { statements }) => {
    const response = await fetch(`${root}/transfers?from=2026-12-01&to=2026-12-31&status=completed`);
    assert.equal(response.status, 200, await response.clone().text());
    const result = await response.json();
    assert.equal(result.data[0].reference, 'TRF-provider-33');
    assert.equal(result.data[0].fromAccount, 'Platform Bank');
    assert.equal(result.data[0].toAccount, 'Provider Bank');
    assert.equal(result.summary.totalReceived, 300);
    assert.equal(result.summary.currentBalance, 280);
    const transferQueries = statements.filter(({ sql }) => sql.includes('FROM bank_transfers'));
    assert.equal(transferQueries.length, 3);
    assert.match(transferQueries[0].sql, /t\.sender_user_id = \$1 OR t\.receiver_user_id = \$1/);
    assert.match(transferQueries[1].sql, /t\.sender_user_id = \$1 OR t\.receiver_user_id = \$1/);
    assert.ok(transferQueries.every(({ values }) => values[0] === 17));
    assert.match(transferQueries[2].sql, /receiver_user_id = \$1/);
    assert.match(transferQueries[2].sql, /sender_user_id = \$1/);
  });
});

test('provider transaction details and refund history are restricted to the owning provider', async () => {
  await withServer(async (root, { statements }) => {
    const detailResponse = await fetch(`${root}/transactions/501`);
    assert.equal(detailResponse.status, 200);
    const detail = await detailResponse.json();
    assert.equal(detail.data.reference, 'TX-501');
    assert.equal(detail.data.refunds[0].status, 'succeeded');
    assert.equal(detail.data.history[0].toStatus, 'paid');
    const detailQuery = statements.find(({ sql }) => sql.includes('COALESCE(refunds.refunded, 0)::numeric AS refunded'));
    assert.deepEqual(detailQuery.values, [501, 17]);
    assert.match(detailQuery.sql, /vp\.user_id = \$2/);

    const refundResponse = await fetch(`${root}/refunds?from=2026-12-01&to=2026-12-31&status=succeeded&page=1&pageSize=10`);
    assert.equal(refundResponse.status, 200);
    const refundBody = await refundResponse.json();
    assert.equal(refundBody.data[0].paymentReference, 'TX-501');
    assert.equal(refundBody.data[0].status, 'succeeded');
    const refundQuery = statements.find(({ sql }) => sql.includes('SELECT r.id, r.payment_id'));
    assert.match(refundQuery.sql, /vp\.user_id = \$1/);
    assert.deepEqual(refundQuery.values, [17, '2026-12-01', '2026-12-31', 'succeeded', 10, 0]);
  });
});

test('provider financial endpoints reject invalid filters and require payment permission', async () => {
  await withServer(async (root, { statements }) => {
    const invalid = await fetch(`${root}/summary?from=2026-02-31&to=2026-03-01`);
    assert.equal(invalid.status, 400);
    assert.equal(statements.length, 0);

    const excessiveRange = await fetch(`${root}/refunds?from=2025-01-01&to=2026-12-31`);
    assert.equal(excessiveRange.status, 400);
    assert.equal(statements.length, 0);

    const denied = await fetch(`${root}/transactions?from=2026-12-01&to=2026-12-31`, {
      headers: { 'x-no-permission': 'true' },
    });
    assert.equal(denied.status, 403);
    assert.equal(statements.length, 0);
  });
});

test('mounted provider finance routes require authentication, provider capability, and payment permission', async () => {
  const providerToken = 'mounted-finance-provider-session';
  const nonServiceProviderToken = 'mounted-finance-provider-without-services';
  const customerToken = 'mounted-finance-customer-session';
  const statements = [];
  const database = {
    async query(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes("to_regclass('public.provider_role_migration_history')")) {
        return { rows: [{ history_table_exists: true }] };
      }
      if (sql.includes('FROM user_sessions s')) {
        const isCustomer = values[0] === hashToken(customerToken);
        const lacksServices = values[0] === hashToken(nonServiceProviderToken);
        return { rows: [{
          id: isCustomer ? 18 : 17,
          role: isCustomer ? 'customer' : 'provider',
          full_name: isCustomer ? 'Customer' : 'Provider',
          email_verified: true,
          permission_keys: ['payments.view_own'],
          is_vendor: !lacksServices,
          is_organizer: false,
        }] };
      }
      if (sql.includes("setting_key = 'platform_currency'")) {
        return { rows: [{ setting_value: 'ETB' }] };
      }
      return { rows: [] };
    },
  };
  const app = createApp({ database, databaseDialect: 'postgres' });
  app.locals.platformSettingsCache = {
    values: { platform_status: 'open', maintenance_mode: false, maintenance_message: '' },
    expiresAt: Date.now() + 60_000,
  };
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const root = `http://127.0.0.1:${server.address().port}/api/provider/financial-management`;
    const providerCookie = { headers: { Cookie: `platform_session=${providerToken}` } };
    const summaryResponse = await fetch(
      `${root}/summary?from=2026-12-01&to=2026-12-31&currency=ETB&granularity=day`,
      providerCookie,
    );
    assert.equal(summaryResponse.status, 200, await summaryResponse.clone().text());
    const summary = await summaryResponse.json();
    assert.equal(summary.success, true);
    assert.equal(summary.data.currency, 'ETB');
    assert.equal(summary.data.totalPayments, 0);

    const transactionsResponse = await fetch(
      `${root}/transactions?from=2026-12-01&to=2026-12-31&currency=ETB&status=all&page=1&pageSize=10`,
      providerCookie,
    );
    assert.equal(transactionsResponse.status, 200, await transactionsResponse.clone().text());
    const transactions = await transactionsResponse.json();
    assert.deepEqual(transactions.data, []);
    assert.equal(transactions.pagination.total, 0);

    const unauthenticatedResponse = await fetch(
      `${root}/summary?from=2026-12-01&to=2026-12-31&currency=ETB&granularity=day`,
    );
    assert.equal(unauthenticatedResponse.status, 401);

    const customerResponse = await fetch(
      `${root}/summary?from=2026-12-01&to=2026-12-31&currency=ETB&granularity=day`,
      { headers: { Cookie: `platform_session=${customerToken}` } },
    );
    assert.equal(customerResponse.status, 403);
    const nonServiceProviderResponse = await fetch(
      `${root}/summary?from=2026-12-01&to=2026-12-31&currency=ETB&granularity=day`,
      { headers: { Cookie: `platform_session=${nonServiceProviderToken}` } },
    );
    assert.equal(nonServiceProviderResponse.status, 403);
    assert.equal(statements.filter(({ sql }) => sql.includes('FROM payments p')).length, 11);
    for (const { sql } of statements.filter(({ sql }) => sql.includes('FROM payments p'))) {
      assert.match(sql, /vp\.user_id = \$1/);
    }
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
});
