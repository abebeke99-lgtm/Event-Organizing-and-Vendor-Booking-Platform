import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import test from 'node:test';
import { createAdminFinancialManagementRouter } from '../src/routes/adminFinancialManagement.js';

function createDatabase() {
  const queries = [];
  return {
    queries,
    async query(sql) {
      queries.push(sql);
      if (sql.includes('AS payment_count')) {
        return { rows: [{ currency: 'ETB', payment_count: 2, received: '100.00' }] };
      }
      if (sql.includes('GROUP BY p.status')) {
        return { rows: [{ status: 'paid', count: 2, currency: 'ETB', amount: '100.00' }] };
      }
      if (sql.includes('FROM bank_transfers')) {
        return { rows: [{ currency: 'ETB', status: 'completed', count: 1, amount: '75.00' }] };
      }
      if (sql.includes("DATE_TRUNC('month'")) {
        return { rows: [{ period: '2026-12-01', currency: 'ETB', count: 2, amount: '100.00' }] };
      }
      if (sql.includes("DATE_TRUNC('year'")) {
        return { rows: [{ period: '2026-01-01', currency: 'ETB', count: 2, amount: '100.00' }] };
      }
      throw new Error(`Unexpected financial overview query: ${sql}`);
    },
  };
}

async function withServer(database, run) {
  const app = express();
  app.use('/api/admin', (req, _res, next) => {
    req.user = {
      permissions: req.get('x-permissions')?.split(',') || ['payments.reports'],
    };
    next();
  }, createAdminFinancialManagementRouter({ database }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await run(`http://127.0.0.1:${server.address().port}/api/admin/financial/overview`);
  } finally {
    server.close();
    server.closeAllConnections();
    await once(server, 'close');
  }
}

test('admin financial overview returns payment and transfer totals to report-authorized users', async () => {
  const database = createDatabase();
  await withServer(database, async (url) => {
    const response = await fetch(url);
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.deepEqual(payload.data.paymentsByCurrency, [
      { currency: 'ETB', payment_count: 2, received: '100.00' },
    ]);
    assert.deepEqual(payload.data.transferTotals, [
      { currency: 'ETB', status: 'completed', count: 1, amount: '75.00' },
    ]);
    assert.equal(payload.data.paymentStatuses[0].status, 'paid');
    assert.equal(payload.data.monthly.length, 1);
    assert.equal(payload.data.yearly.length, 1);
    assert.equal(database.queries.length, 5);
  });
});

test('providers and customers cannot access the administrator financial overview', async () => {
  const database = createDatabase();
  await withServer(database, async (url) => {
    for (const permissions of ['payments.view_own', 'payments.view']) {
      const response = await fetch(url, { headers: { 'x-permissions': permissions } });
      assert.equal(response.status, 403);
    }
    assert.equal(database.queries.length, 0);
  });
});
