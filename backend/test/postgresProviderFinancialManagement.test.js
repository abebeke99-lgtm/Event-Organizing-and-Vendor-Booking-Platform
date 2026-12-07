import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import test from 'node:test';
import { createPostgresProviderFinancialManagementRouter } from '../src/routes/postgresProviderFinancialManagement.js';

function createServer() {
  const statements = [];
  const database = {
    async query(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes("setting_key = 'platform_currency'")) return { rows: [{ setting_value: 'ETB' }] };
      if (sql.includes('AS net_earnings') && sql.includes('GROUP BY UPPER')) {
        return { rows: [{ currency: 'ETB', net_earnings: '950.00', pending_amount: '125.00', refunded_amount: '50.00', paid_count: 2, pending_count: 1 }] };
      }
      if (sql.includes('DATE_TRUNC')) {
        return { rows: [{ period: '2026-12-01', net_earnings: '950.00', refunded_amount: '50.00' }] };
      }
      if (sql.includes('AS service') && sql.includes('GROUP BY COALESCE')) {
        return { rows: [{ service: 'Florist', net_earnings: '950.00' }] };
      }
      if (sql.includes('SELECT DISTINCT UPPER')) return { rows: [{ currency: 'ETB' }, { currency: 'USD' }] };
      if (sql.includes('COUNT(*)::int AS total')) return { rows: [{ total: 1 }] };
      if (sql.includes('SELECT p.id, p.booking_id')) {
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
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.data.netEarnings, 950);
    assert.equal(body.data.pendingPayments, 125);
    assert.equal(body.data.refunded, 50);
    assert.deepEqual(body.data.currencyOptions, ['ETB', 'USD']);
    assert.equal(body.data.payoutsConfigured, false);
    assert.equal(body.data.feesRecorded, false);
    assert.equal(body.data.trend[0].period, '2026-12-01');
    assert.equal(body.data.byService[0].service, 'Florist');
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

test('provider financial endpoints reject invalid filters and require payment permission', async () => {
  await withServer(async (root, { statements }) => {
    const invalid = await fetch(`${root}/summary?from=2026-02-31&to=2026-03-01`);
    assert.equal(invalid.status, 400);
    assert.equal(statements.length, 0);

    const denied = await fetch(`${root}/transactions?from=2026-12-01&to=2026-12-31`, {
      headers: { 'x-no-permission': 'true' },
    });
    assert.equal(denied.status, 403);
    assert.equal(statements.length, 0);
  });
});
