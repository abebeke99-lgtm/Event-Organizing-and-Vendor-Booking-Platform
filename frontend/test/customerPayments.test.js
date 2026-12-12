import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

const componentSource = await readFile(new URL('../src/CustomerPayments.jsx', import.meta.url), 'utf8');
const stylesSource = await readFile(new URL('../src/customerPayments.css', import.meta.url), 'utf8');
const workspaceSource = await readFile(new URL('../src/CustomerWorkspace.jsx', import.meta.url), 'utf8');

test('customer payments page loads paginated history, summary, gateway and refund data', () => {
  assert.match(componentSource, /api\(`\/customer\/payments\?\$\{queryString\}`/);
  assert.match(componentSource, /api\('\/customer\/payments\/summary'/);
  assert.match(componentSource, /api\('\/customer\/payment-providers'/);
  assert.match(componentSource, /api\('\/customer\/refunds'/);
  for (const filter of ['status', 'method', 'dateFrom', 'dateTo', 'search']) {
    assert.ok(componentSource.includes(`${filter}:`), `missing query filter: ${filter}`);
  }
  assert.match(workspaceSource, /if \(view === 'payments'\) return <CustomerPayments api=\{api\}\/>/);
});

test('customer payments display required totals, pending balance, methods and transaction columns', () => {
  for (const label of ['Total Paid', 'Pending Amount', 'Refunded', 'Next Due Date', 'Pending Payments', 'Payment History', 'Payment Methods']) {
    assert.ok(componentSource.includes(label), `missing payments section: ${label}`);
  }
  for (const column of ['Transaction ID', 'Date', 'Booking/Event', 'Method', 'Amount', 'Status', 'Receipt']) {
    assert.ok(
      componentSource.includes(`<th>{t('${column}')}</th>`) || componentSource.includes(`<th>${column}</th>`),
      `missing history column: ${column}`,
    );
  }
  assert.match(componentSource, /Saved payment methods are not configured/);
});

test('payment actions use idempotent checkout, server receipts, CSV export and printable receipts', () => {
  assert.match(componentSource, /`\/customer\/payments\/\$\{booking\.bookingId\}\/pay`/);
  assert.match(componentSource, /idempotencyKey: globalThis\.crypto\.randomUUID\(\)/);
  assert.match(componentSource, /`\/customer\/payments\/\$\{payment\.id\}\/receipt`/);
  assert.match(componentSource, /link\.download = 'eventhub-payment-history\.csv'/);
  assert.match(componentSource, /window\.print\(\)/);
  assert.doesNotMatch(componentSource, /cardNumber|cvv|cvc|paymentToken/i);
});

test('payments show loading, error, empty and responsive receipt states', () => {
  assert.match(componentSource, /aria-label=\{translateText\('Loading payments', language\)\}/);
  assert.match(componentSource, /role="alert"/);
  assert.match(componentSource, /No pending payments/);
  assert.match(componentSource, /No payment history yet/);
  assert.match(componentSource, /customer-payment-mobile-list/);
  assert.match(stylesSource, /@media \(max-width: 600px\)/);
  assert.match(stylesSource, /@media print/);
  assert.match(stylesSource, /customer-payment-receipt/);
});
