import test from 'node:test';
import assert from 'node:assert/strict';
import { processVerifiedPostgresProviderEvent } from '../src/lib/postgresPaymentManagement.js';

function createPaymentDatabase({ settled, quotedAmount = '100.00' }) {
  const statements = [];
  const transaction = {
    async query(sql) {
      statements.push(sql);
      if (sql.includes('INSERT INTO payment_provider_events')) return { rowCount: 1, rows: [{ event_id: 'event-1' }] };
      if (sql.includes('FROM payments') && sql.includes('provider_reference')) {
        return { rowCount: 1, rows: [{ id: 8, booking_id: 14, amount: '50.00', currency: 'ETB', status: 'pending' }] };
      }
      if (sql.includes('SELECT id, quoted_amount FROM bookings')) {
        return { rowCount: 1, rows: [{ id: 14, quoted_amount: quotedAmount }] };
      }
      if (sql.includes('AS settled')) return { rowCount: 1, rows: [{ settled }] };
      if (sql.includes("UPDATE bookings SET status = 'confirmed'")) {
        return { rowCount: 1, rows: [{ id: 14 }] };
      }
      return { rowCount: 1, rows: [] };
    },
  };
  return {
    statements,
    database: { inTransaction: (work) => work(transaction) },
  };
}

const provider = { name: 'telebirr', verifyWebhook() {} };
const event = {
  eventId: 'event-1',
  type: 'payment.succeeded',
  transactionReference: 'EH-test',
  amount: '50.00',
  currency: 'ETB',
};

test('a successful partial payment does not confirm the booking', async () => {
  const { database, statements } = createPaymentDatabase({ settled: '50.00' });

  await processVerifiedPostgresProviderEvent(database, provider, event);

  assert.equal(statements.some((sql) => sql.includes("UPDATE bookings SET status = 'confirmed'")), false);
});

test('a successful payment confirms the booking only after the full quote is settled', async () => {
  const { database, statements } = createPaymentDatabase({ settled: '100.00' });

  await processVerifiedPostgresProviderEvent(database, provider, event);

  assert.equal(statements.some((sql) => sql.includes("UPDATE bookings SET status = 'confirmed'")), true);
});
