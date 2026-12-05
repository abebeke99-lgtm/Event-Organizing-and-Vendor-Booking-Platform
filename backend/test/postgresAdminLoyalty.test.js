import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { after, before, test } from 'node:test';
import { createPostgresAdminLoyaltyRouter } from '../src/routes/postgresAdminLoyalty.js';

let programs = [];
let nextId = 1;
const auditEntries = [];
const customers = [
  { id: 501, full_name: 'Customer One', email: 'customer@example.test', created_at: '2025-01-03T00:00:00.000Z' },
];
const pointAccounts = new Map();
let pointTransactions = [];
let nextTransactionId = 1;

const database = {
  async query(sql, values = []) {
    if (sql.includes('COUNT(DISTINCT u.id) AS total')) {
      const search = values[0]?.replaceAll('%', '').toLowerCase();
      const matches = customers.filter((customer) => !search
        || customer.full_name.toLowerCase().includes(search)
        || customer.email.toLowerCase().includes(search));
      return { rows: [{ total: matches.length }] };
    }
    if (sql.includes('COALESCE(a.balance, 0)::BIGINT AS points_balance')) {
      const search = values.length > 2 ? values[0]?.replaceAll('%', '').toLowerCase() : '';
      const matches = customers.filter((customer) => !search
        || customer.full_name.toLowerCase().includes(search)
        || customer.email.toLowerCase().includes(search));
      return {
        rows: matches.map((customer) => ({
          ...customer,
          points_balance: pointAccounts.get(customer.id) || 0,
        })),
      };
    }
    if (sql.includes('FROM users u') && sql.includes('WHERE u.id = $1 AND EXISTS')) {
      const customer = customers.find((item) => item.id === Number(values[0]));
      return { rows: customer ? [{ ...customer }] : [] };
    }
    if (sql.startsWith('SELECT id, points_delta, balance_after, reason, actor_id, created_at')) {
      const history = pointTransactions.filter((entry) => entry.user_id === Number(values[0]));
      const pageSize = Number(values[1]);
      const offset = Number(values[2]);
      return { rows: history.slice(offset, offset + pageSize).reverse().map((entry) => ({ ...entry })) };
    }
    if (sql.startsWith('SELECT COUNT(*) AS total FROM loyalty_points_transactions')) {
      return { rows: [{ total: pointTransactions.filter((entry) => entry.user_id === Number(values[0])).length }] };
    }
    if (sql.startsWith('INSERT INTO loyalty_points_accounts')) {
      if (!pointAccounts.has(Number(values[0]))) pointAccounts.set(Number(values[0]), 0);
      return { rows: [] };
    }
    if (sql.startsWith('SELECT balance FROM loyalty_points_accounts')) {
      return { rows: pointAccounts.has(Number(values[0])) ? [{ balance: pointAccounts.get(Number(values[0])) }] : [] };
    }
    if (sql.startsWith('UPDATE loyalty_points_accounts SET balance')) {
      pointAccounts.set(Number(values[1]), Number(values[0]));
      return { rows: [] };
    }
    if (sql.startsWith('INSERT INTO loyalty_points_transactions')) {
      const entry = {
        id: nextTransactionId++,
        user_id: Number(values[0]),
        points_delta: Number(values[1]),
        balance_after: Number(values[2]),
        reason: values[3],
        actor_id: Number(values[4]),
        created_at: new Date().toISOString(),
      };
      pointTransactions.push(entry);
      return { rows: [{ ...entry }] };
    }
    if (sql.includes('COUNT(*) FILTER (WHERE is_active)')) {
      return {
        rows: [{
          total: programs.length,
          active: programs.filter((program) => program.is_active).length,
          inactive: programs.filter((program) => !program.is_active).length,
        }],
      };
    }
    if (sql.startsWith('SELECT COUNT(*) AS total FROM loyalty_programs')) {
      return { rows: [{ total: programs.length }] };
    }
    if (sql.includes('FROM loyalty_programs WHERE id = $1 FOR UPDATE')) {
      const row = programs.find((program) => program.id === Number(values[0]));
      return { rows: row ? [{ ...row }] : [] };
    }
    if (sql.includes('FROM loyalty_programs') && sql.includes('ORDER BY updated_at DESC')) {
      return { rows: [...programs].sort((a, b) => b.id - a.id).map((program) => ({ ...program })) };
    }
    if (sql.startsWith('INSERT INTO loyalty_programs')) {
      const name = values[0].toLocaleLowerCase();
      if (programs.some((program) => program.name.toLocaleLowerCase() === name)) {
        throw Object.assign(new Error('duplicate key'), { code: '23505' });
      }
      const now = new Date().toISOString();
      const program = {
        id: nextId++,
        name: values[0],
        description: values[1],
        points_per_100_spent: values[2],
        minimum_redemption_points: values[3],
        redemption_value_per_100_points: values[4],
        is_active: values[5],
        created_at: now,
        updated_at: now,
      };
      programs.push(program);
      return { rows: [{ ...program }] };
    }
    if (sql.startsWith('UPDATE loyalty_programs')) {
      const assignmentBlock = sql.match(/SET ([\s\S]*?), updated_by/)[1];
      const assignments = [...assignmentBlock.matchAll(/([a-z_]+) = \$(\d+)/g)];
      const id = Number(values[values.length - 1]);
      const program = programs.find((item) => item.id === id);
      if (!program) return { rows: [] };
      for (const [, column, marker] of assignments) program[column] = values[Number(marker) - 1];
      program.updated_at = new Date().toISOString();
      return { rows: [{ ...program }] };
    }
    if (sql.startsWith('INSERT INTO audit_logs')) {
      auditEntries.push({ sql, values });
      return { rows: [] };
    }
    throw new Error(`Unexpected loyalty test query: ${sql}`);
  },
  async inTransaction(work) {
    return work(this);
  },
};

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  req.admin = { id: 91 };
  const permissions = req.get('x-test-permissions');
  req.user = {
    permissions: permissions === 'none'
      ? []
      : permissions === 'view-only'
        ? ['loyalty.view']
        : ['loyalty.view', 'loyalty.create', 'loyalty.edit', 'loyalty.adjust'],
  };
  next();
});
app.use('/api/admin', createPostgresAdminLoyaltyRouter({ database }));
app.use((error, _req, res, _next) => res.status(500).json({ error: error.message }));
const server = app.listen(0, '127.0.0.1');
let baseUrl;

before(async () => {
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}/api/admin`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
});

function request(path, { method = 'GET', body, permissions } = {}) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(permissions ? { 'X-Test-Permissions': permissions } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function validProgram(overrides = {}) {
  return {
    name: 'EventHub Rewards',
    description: 'Earn points from platform purchases.',
    points_per_100_spent: 10,
    minimum_redemption_points: 100,
    redemption_value_per_100_points: 5,
    is_active: true,
    ...overrides,
  };
}

test('loyalty program routes enforce view permission before accessing database records', async () => {
  programs = [];
  const response = await request('/loyalty-programs', { permissions: 'none' });
  assert.equal(response.status, 403);
});

test('loyalty programs can be created, listed, edited, and audited', async () => {
  programs = [];
  nextId = 1;
  auditEntries.length = 0;

  const created = await request('/loyalty-programs', { method: 'POST', body: validProgram() });
  assert.equal(created.status, 201);
  const createdBody = await created.json();
  assert.equal(createdBody.data.name, 'EventHub Rewards');
  assert.equal(createdBody.data.points_per_100_spent, 10);

  const listed = await request('/loyalty-programs?q=Rewards&status=active');
  assert.equal(listed.status, 200);
  const listBody = await listed.json();
  assert.equal(listBody.pagination.total, 1);
  assert.equal(listBody.summary.active, 1);
  assert.equal(listBody.data[0].id, createdBody.data.id);

  const updated = await request(`/loyalty-programs/${createdBody.data.id}`, {
    method: 'PATCH',
    body: { is_active: false, name: 'EventHub Plus' },
  });
  assert.equal(updated.status, 200);
  const updatedBody = await updated.json();
  assert.equal(updatedBody.data.name, 'EventHub Plus');
  assert.equal(updatedBody.data.is_active, false);
  assert.equal(auditEntries.length, 2);
});

test('loyalty program writes reject invalid and duplicate names', async () => {
  programs = [];
  nextId = 1;
  const invalid = await request('/loyalty-programs', {
    method: 'POST',
    body: validProgram({ points_per_100_spent: 0 }),
  });
  assert.equal(invalid.status, 400);

  const first = await request('/loyalty-programs', { method: 'POST', body: validProgram() });
  assert.equal(first.status, 201);
  const duplicate = await request('/loyalty-programs', {
    method: 'POST',
    body: validProgram({ name: 'eventhub rewards' }),
  });
  assert.equal(duplicate.status, 409);
});

test('loyalty points can be adjusted with customer balance and audit history', async () => {
  pointAccounts.clear();
  pointTransactions = [];
  nextTransactionId = 1;
  auditEntries.length = 0;

  const awarded = await request('/loyalty-customers/501/adjustments', {
    method: 'POST',
    body: { direction: 'award', points: 120, reason: 'Customer service credit' },
  });
  assert.equal(awarded.status, 201);
  const awardBody = await awarded.json();
  assert.equal(awardBody.data.points_delta, 120);
  assert.equal(awardBody.data.balance_after, 120);

  const deducted = await request('/loyalty-customers/501/adjustments', {
    method: 'POST',
    body: { direction: 'deduct', points: 20, reason: 'Duplicate credit reversal' },
  });
  assert.equal(deducted.status, 201);
  const deductBody = await deducted.json();
  assert.equal(deductBody.data.points_delta, -20);
  assert.equal(deductBody.data.balance_after, 100);
  assert.equal(auditEntries.length, 2);

  const history = await request('/loyalty-customers/501/transactions');
  assert.equal(history.status, 200);
  const historyBody = await history.json();
  assert.equal(historyBody.pagination.total, 2);
  assert.deepEqual(historyBody.data.map((entry) => entry.points_delta), [-20, 120]);
});

test('loyalty point deductions cannot overdraw and adjustments require permission', async () => {
  pointAccounts.clear();
  pointTransactions = [];
  nextTransactionId = 1;
  pointAccounts.set(501, 10);

  const overdraw = await request('/loyalty-customers/501/adjustments', {
    method: 'POST',
    body: { direction: 'deduct', points: 11, reason: 'Incorrect award' },
  });
  assert.equal(overdraw.status, 409);
  assert.equal(pointAccounts.get(501), 10);
  assert.equal(pointTransactions.length, 0);

  const forbidden = await request('/loyalty-customers/501/adjustments', {
    method: 'POST',
    body: { direction: 'award', points: 10, reason: 'Approved credit' },
    permissions: 'view-only',
  });
  assert.equal(forbidden.status, 403);
});
