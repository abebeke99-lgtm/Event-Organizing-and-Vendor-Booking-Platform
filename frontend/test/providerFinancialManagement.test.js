import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const page = await readFile(new URL('../src/ProviderFinancialManagement.jsx', import.meta.url), 'utf8');
const styles = await readFile(new URL('../src/providerFinancialManagement.css', import.meta.url), 'utf8');
const workspace = await readFile(new URL('../src/ProviderServiceWorkspace.jsx', import.meta.url), 'utf8');
const route = await readFile(new URL('../../backend/src/routes/postgresProviderFinancialManagement.js', import.meta.url), 'utf8');

test('provider financial page shows payment analytics and the screenshot-inspired records layout', () => {
  for (const label of ['Financial Management', 'Total Earnings', 'Available Balance', 'Pending Payouts', 'Platform Fees Paid', 'Earnings Overview', 'Revenue by Service', 'Payout Settings', 'Recent Payments', 'Transactions', 'Invoices']) {
    assert.ok(page.includes(label), `Expected financial page to contain ${label}`);
  }
  assert.match(page, /\/provider\/financial-management\/summary/);
  assert.match(page, /\/provider\/financial-management\/transactions/);
  assert.match(styles, /@media \(max-width: 620px\)/);
});

test('payouts and fees are clearly unavailable rather than presented as fabricated amounts', () => {
  assert.match(page, /No payout balance ledger is available/);
  assert.match(page, /No commission or fee ledger exists/);
  assert.match(page, /Payout processing is not configured/);
  assert.match(route, /payoutsConfigured: false/);
  assert.match(route, /feesRecorded: false/);
});

test('provider workspace routes Payments & Earnings to the financial page', () => {
  assert.match(workspace, /view === 'payments'\) return <ProviderFinancialManagement api=\{api\}\/>/);
  assert.match(styles, /provider-finance-table/);
  assert.match(styles, /provider-finance-request-payout:disabled/);
});
