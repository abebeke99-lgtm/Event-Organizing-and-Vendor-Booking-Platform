import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import test from 'node:test';
import { createPostgresBankTransfersRouter } from '../src/routes/postgresBankTransfers.js';

function createHarness() {
  const transfers = [];
  const audit = [];
  const notifications = [];
  const database = {
    async query(sql, values = []) {
      if (sql.includes('COUNT(*)::int AS total FROM bank_transfers')) {
        return { rows: [{ total: transfers.length }] };
      }
      if (sql.includes('FROM bank_transfers t') && sql.includes('ORDER BY t.created_at')) {
        return { rows: [...transfers] };
      }
      if (sql.includes('GROUP BY account, currency')) return { rows: [] };
      if (sql.includes('WHERE idempotency_key = $1 FOR UPDATE')) {
        return { rows: transfers.filter((row) => row.idempotency_key === values[0]) };
      }
      if (sql.includes('WHERE idempotency_key = $1')) {
        return { rows: transfers.filter((row) => row.idempotency_key === values[0]) };
      }
      if (sql.includes('INSERT INTO bank_transfers')) {
        const [from_account, to_account, sender_name, receiver_name, sender_user_id,
          receiver_user_id, amount, currency, reference, idempotency_key] = values;
        if (transfers.some((row) => row.idempotency_key === idempotency_key || row.reference === reference)) {
          return { rows: [], rowCount: 0 };
        }
        const row = {
          id: transfers.length + 1,
          reference,
          from_account,
          to_account,
          sender_name,
          receiver_name,
          sender_user_id,
          receiver_user_id,
          amount,
          currency,
          idempotency_key,
          status: 'pending',
          created_at: '2026-12-11T00:00:00.000Z',
        };
        transfers.push(row);
        return { rows: [row], rowCount: 1 };
      }
      if (sql.includes('SELECT id, reference, status, amount, currency, receiver_user_id')) {
        return { rows: transfers.filter((row) => row.id === Number(values[0])) };
      }
      if (sql.includes('UPDATE bank_transfers')) {
        const row = transfers.find((item) => item.id === Number(values[0]) && item.status === 'pending');
        if (!row) return { rows: [], rowCount: 0 };
        row.status = values[1];
        row.decision_reason = values[3];
        return { rows: [row], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO audit_logs')) {
        audit.push({ sql, values });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO notifications')) {
        notifications.push({ sql, values });
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`Unexpected transfer query: ${sql}`);
    },
    async inTransaction(work) {
      return work(this);
    },
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.admin = {
      id: 8,
      permissions: (req.get('x-permissions') || 'payments.view,payments.manage,payments.process,payments.export,payments.reports')
        .split(','),
    };
    req.user = req.admin;
    next();
  });
  app.use('/api/bank-transfers', createPostgresBankTransfersRouter({ database }));
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));
  const server = app.listen(0, '127.0.0.1');
  return { server, transfers, audit, notifications };
}

async function withHarness(run) {
  const harness = createHarness();
  await once(harness.server, 'listening');
  try {
    await run(`http://127.0.0.1:${harness.server.address().port}/api/bank-transfers`, harness);
  } finally {
    harness.server.close();
  }
}

test('bank transfers are idempotently created as pending and audited', async () => {
  await withHarness(async (root, { transfers, audit }) => {
    const body = {
      fromAccount: 'Platform Bank ••••1234',
      toAccount: 'Provider Bank ••••9876',
      senderName: 'EventHub',
      receiverName: 'Provider',
      senderUserId: null,
      receiverUserId: 17,
      amount: 125.5,
      currency: 'ETB',
      idempotencyKey: 'b6f2d8be-416d-49de-91b5-b7032b90722e',
    };
    const first = await fetch(root, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(first.status, 201);
    const firstResult = await first.json();
    assert.equal(firstResult.data.status, 'pending');
    assert.equal(transfers.length, 1);
    assert.equal(audit.length, 1);

    const replay = await fetch(root, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).replayed, true);
    assert.equal(transfers.length, 1);
    assert.equal(audit.length, 1);

    const unsafe = await fetch(root, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...body, idempotencyKey: '317ee3d6-8fd1-484c-9a9f-d4697966fffe', toAccount: '987654321' }),
    });
    assert.equal(unsafe.status, 400);
  });
});

test('only authorized admins can decide pending transfers and recipients are notified', async () => {
  await withHarness(async (root, { transfers, audit, notifications }) => {
    const created = await fetch(root, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        fromAccount: 'Platform account',
        toAccount: 'Provider account',
        senderName: 'Platform',
        receiverName: 'Provider',
        receiverUserId: 17,
        amount: 50,
        idempotencyKey: 'b02a109a-d3df-4ce0-89ae-1ea1b8c5f22c',
      }),
    });
    assert.equal(created.status, 201);

    const denied = await fetch(`${root}/1/decision`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-permissions': 'payments.view' },
      body: JSON.stringify({ decision: 'approved' }),
    });
    assert.equal(denied.status, 403);
    assert.equal(transfers[0].status, 'pending');

    const approved = await fetch(`${root}/1/decision`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'approved' }),
    });
    assert.equal(approved.status, 200);
    assert.equal((await approved.json()).data.status, 'completed');
    assert.equal(audit.length, 2);
    assert.equal(notifications.length, 1);

    const duplicateDecision = await fetch(`${root}/1/decision`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'approved' }),
    });
    assert.equal(duplicateDecision.status, 409);
  });
});

test('transfer lists are permission-scoped and support pagination filters', async () => {
  await withHarness(async (root) => {
    const denied = await fetch(root, { headers: { 'x-permissions': 'payments.view_own' } });
    assert.equal(denied.status, 403);
    const invalid = await fetch(`${root}?page=0`);
    assert.equal(invalid.status, 400);
  });
});
