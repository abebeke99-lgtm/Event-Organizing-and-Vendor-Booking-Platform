import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import cookieParser from 'cookie-parser';
import express from 'express';
import { hashToken } from '../src/lib/security.js';
import { createPostgresCustomerPaymentsRouter } from '../src/routes/postgresCustomerPayments.js';

const customerId = 42;
const sessionToken = 'customer-payments-test-session';
const paymentId = 61;
const appSource = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
const statements = [];
const customer = {
  id: customerId,
  full_name: 'Payments Customer',
  email: 'payments-customer@example.test',
  phone: null,
  preferred_language: 'en',
  status: 'active',
  email_verified: true,
  registration_review_status: 'approved',
  role: 'customer',
  permission_keys: ['payments.view_own'],
};
const paymentRow = {
  id: paymentId,
  booking_id: 21,
  amount: '500.00',
  currency: 'ETB',
  provider: 'chapa',
  provider_reference: 'EH-test-reference',
  payment_method: 'chapa',
  status: 'paid',
  created_at: '2026-01-02T10:00:00.000Z',
  service_description: 'Wedding Photography',
  event_title: 'Wedding Celebration',
  due_date: '2026-12-25T10:00:00.000Z',
  event_date: '2026-12-25T10:00:00.000Z',
};
let initiatedAmount = null;
let insertedPaymentAmount = null;
let insertedPaymentId = 70;
let sessionRole = 'customer';

function queryResult(rows = []) {
  return { rows, rowCount: rows.length };
}

async function executeQuery(sql, values = []) {
  statements.push({ sql, values });
  if (sql.includes("to_regclass('public.provider_role_migration_history')")) {
    return queryResult([{ history_table_exists: false }]);
  }
  if (sql.includes('FROM user_sessions s')) {
    return queryResult(values[0] === hashToken(sessionToken) ? [{
      ...customer,
      role: sessionRole,
      is_organizer: sessionRole === 'provider',
      is_vendor: false,
    }] : []);
  }
  if (sql.includes("setting_key = 'platform_currency'")) {
    return queryResult([{ setting_value: 'ETB' }]);
  }
  if (sql.includes('FROM notifications') && sql.includes('WHERE user_id = $1')) {
    return queryResult([{
      id: 91,
      notification_type: 'payment',
      title: 'Payment confirmed',
      message: 'Payment confirmed.',
      created_at: '2026-01-02T10:00:00.000Z',
      read_at: null,
      status: 'sent',
    }]);
  }
  if (sql.includes('UPDATE notifications') && sql.includes('WHERE id = $1 AND user_id = $2')) {
    return Number(values[0]) === 91 && Number(values[1]) === customerId
      ? queryResult([{ id: 91 }])
      : queryResult([]);
  }
  if (sql.includes('AS total_paid') && sql.includes('AS total_refunded')) {
    return queryResult([{ total_paid: '8750.00', total_refunded: '1200.00' }]);
  }
  if (sql.includes('SELECT b.id, b.quoted_amount')) {
    return queryResult([{
      id: 21,
      quoted_amount: '3500.00',
      currency: 'ETB',
      due_date: '2026-12-25T10:00:00.000Z',
      event_title: 'Wedding Celebration',
      service_description: 'Wedding Photography',
      provider_name: 'Bright Photos',
      settled_amount: '0.00',
      reserved_amount: '0.00',
      checkout_url: null,
    }]);
  }
  if (sql.includes('COUNT(*)::int AS total') && sql.includes('FROM payments')) {
    return queryResult([{ total: 1 }]);
  }
  if (sql.includes('WHERE p.idempotency_key = $1')) return queryResult([]);
  if (sql.includes('SELECT b.id, b.status, b.quoted_amount')) {
    return queryResult([{
      id: 21,
      status: 'accepted',
      quoted_amount: '500.00',
      currency: 'ETB',
      organizer_id: customerId,
      event_title: 'Wedding Celebration',
      full_name: customer.full_name,
      email: customer.email,
      phone: customer.phone,
      vendor_name: 'Bright Photos',
    }]);
  }
  if (sql.includes('AS settled') && sql.includes('AS reserved')) {
    return queryResult([{ settled: '0.00', reserved: '0.00' }]);
  }
  if (sql.includes('INSERT INTO payments') && sql.includes('RETURNING id, booking_id')) {
    insertedPaymentAmount = values[1];
    return queryResult([{
      id: insertedPaymentId,
      booking_id: 21,
      amount: values[1],
      currency: 'ETB',
      provider: 'chapa',
      provider_reference: 'EH-payment-created',
      status: 'pending',
      checkout_url: null,
    }]);
  }
  if (sql.includes('UPDATE payments SET checkout_url')) {
    return queryResult([{ id: insertedPaymentId, status: 'pending', provider_reference: 'EH-payment-created' }]);
  }
  if (sql.includes('FROM refund_requests r JOIN payments p')) return queryResult([]);
  if (sql.includes('WHERE p.id = $1 AND e.organizer_id = $2')) {
    return Number(values[0]) === paymentId && Number(values[1]) === customerId
      ? queryResult([{ ...paymentRow }])
      : queryResult([]);
  }
  if (sql.includes('SELECT p.id, p.booking_id, p.amount')) {
    return queryResult([{
      ...paymentRow,
      reference: paymentRow.provider_reference,
      booking_reference: 'BK-000021',
    }]);
  }
  return queryResult([]);
}

const database = {
  dialect: 'postgres',
  query: executeQuery,
  async inTransaction(work) {
    return work({ query: executeQuery });
  },
};

const paymentProvider = {
  name: 'chapa',
  async initiatePayment({ amount }) {
    initiatedAmount = amount;
    return { checkoutUrl: 'https://checkout.example.test/pay/transaction' };
  },
  async verifyPayment() { return {}; },
  async verifyWebhook() { return {}; },
  async refundPayment() { return {}; },
};

const previousFrontendUrl = process.env.FRONTEND_URL;
process.env.FRONTEND_URL = 'http://localhost:5173';
const app = express();
app.locals.database = database;
app.locals.databaseDialect = 'postgres';
app.use(cookieParser());
app.use(express.json());
app.use('/api/customer', createPostgresCustomerPaymentsRouter({
  database,
  paymentProviders: { chapa: paymentProvider },
}));
app.use((error, _req, res, _next) => {
  res.status(error.status || 500).json({ error: error.expose ? error.message : 'Internal server error.' });
});
const server = app.listen(0, '127.0.0.1');
let baseUrl;

before(async () => {
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
  if (previousFrontendUrl === undefined) delete process.env.FRONTEND_URL;
  else process.env.FRONTEND_URL = previousFrontendUrl;
});

function request(path, { method = 'GET', body, authenticated = true } = {}) {
  const headers = {};
  if (authenticated) headers.Cookie = `platform_session=${sessionToken}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
}

test('customer payment history is filtered and scoped to the logged-in owner', async () => {
  const response = await request('/api/customer/payments?status=paid&search=EH-test&page=1&limit=8');
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.data[0].reference, 'EH-test-reference');
  assert.equal(result.data[0].bookingReference, 'BK-000021');
  assert.equal(result.pagination.total, 1);
  const query = statements.find(({ sql }) => sql.includes('COUNT(*)::int AS total') && sql.includes('FROM payments'));
  assert.match(query.sql, /e\.organizer_id = \$1/);
  assert.ok(query.values.includes(customerId));
  assert.match(query.sql, /p\.status = ANY\(\$\d+::varchar\[\]\)/);
});

test('customer payment history rejects impossible dates and reversed ranges', async () => {
  const impossibleDate = await request('/api/customer/payments?dateFrom=2026-02-31');
  assert.equal(impossibleDate.status, 400);
  const reversedRange = await request('/api/customer/payments?dateFrom=2026-12-10&dateTo=2026-12-01');
  assert.equal(reversedRange.status, 400);
});

test('customer payment summary includes system currency and pending booking balances', async () => {
  const response = await request('/api/customer/payments/summary');
  assert.equal(response.status, 200);
  const { data } = await response.json();
  assert.equal(data.currency, 'ETB');
  assert.equal(data.totalPaid, 8750);
  assert.equal(data.pendingAmount, 3500);
  assert.equal(data.refunded, 1200);
  assert.equal(data.pendingPayments[0].amountPayable, 3500);
  assert.equal(data.pendingPayments[0].reference, 'BK-000021');
  assert.equal(data.paymentMethodsConfigured, false);
});

test('customer receipt endpoint returns only verified receipts owned by the customer', async () => {
  const response = await request(`/api/customer/payments/${paymentId}/receipt`);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.data.receipt.transactionId, 'EH-test-reference');
  assert.equal(result.data.receipt.receiptNumber, 'REC-00000061');
  assert.equal(result.data.receipt.amount, 500);

  const missingResponse = await request('/api/customer/payments/999/receipt');
  assert.equal(missingResponse.status, 404);
});

test('customer notifications are listed and marked read only for their owner', async () => {
  const response = await request('/api/customer/notifications');
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.data[0].title, 'Payment confirmed');
  assert.equal(result.data[0].read, false);
  const listQuery = statements.find(({ sql }) => sql.includes('FROM notifications') && sql.includes('WHERE user_id = $1'));
  assert.deepEqual(listQuery.values, [customerId]);

  const markedRead = await request('/api/customer/notifications/91/read', { method: 'POST' });
  assert.equal(markedRead.status, 200);
  const ownershipQuery = statements.find(({ sql }) => sql.includes('UPDATE notifications'));
  assert.match(ownershipQuery.sql, /WHERE id = \$1 AND user_id = \$2/);
  assert.deepEqual(ownershipQuery.values, [91, customerId]);

  const foreignNotification = await request('/api/customer/notifications/92/read', { method: 'POST' });
  assert.equal(foreignNotification.status, 404);
});

test('customer checkout derives outstanding amount server-side and uses idempotency', async () => {
  const response = await request('/api/customer/payments/21/pay', {
    method: 'POST',
    body: { provider: 'chapa', idempotencyKey: '2ddf6f89-fcb4-4b54-a9bc-7d91e94de80e' },
  });
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.equal(result.data.checkoutUrl, 'https://checkout.example.test/pay/transaction');
  assert.equal(initiatedAmount, '500.00');
  assert.equal(insertedPaymentAmount, '500.00');
  assert.ok(statements.some(({ sql }) => sql.includes("INSERT INTO audit_logs")
    && sql.includes("'payment.initiated'")));
});

test('customer payments endpoints require an authenticated platform session', async () => {
  const response = await request('/api/customer/payments', { authenticated: false });
  assert.equal(response.status, 401);
});

test('provider event organizers cannot read customer payment records', async () => {
  sessionRole = 'provider';
  try {
    const response = await request('/api/customer/payments');
    assert.equal(response.status, 403);
  } finally {
    sessionRole = 'customer';
  }
});

test('customer payment routes are mounted before legacy booking payment routes', () => {
  const paymentMount = appSource.indexOf('postgresCustomerPaymentsRouter);');
  const bookingMount = appSource.indexOf('postgresBookingRouters.customer);');
  assert.ok(paymentMount >= 0 && bookingMount >= 0);
  assert.ok(paymentMount < bookingMount);
});
