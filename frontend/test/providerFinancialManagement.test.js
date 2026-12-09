import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const page = await readFile(new URL('../src/ProviderFinancialManagement.jsx', import.meta.url), 'utf8');
const styles = await readFile(new URL('../src/providerFinancialManagement.css', import.meta.url), 'utf8');
const workspace = await readFile(new URL('../src/ProviderServiceWorkspace.jsx', import.meta.url), 'utf8');
const route = await readFile(new URL('../../backend/src/routes/postgresProviderFinancialManagement.js', import.meta.url), 'utf8');

test('provider financial page shows the finance workspace, authorized analytics, and management sections', () => {
  for (const label of [
    'Finance &amp; Business Management',
    'Total Revenue',
    'Monthly Revenue',
    'Total Payments',
    'Successful Payments',
    'Pending Payments',
    'Total Refunds',
    'Platform Commission',
    'Available Balance',
    'Earnings Overview',
    'Revenue by Service',
    'Event revenue',
    'Product revenue',
    'Payment status distribution',
    'Payment management',
    'Refund management',
    'Commission management',
    'Vendor business',
    'Payout management',
    'Business settings',
    'Recent Payments',
  ]) {
    assert.ok(page.includes(label), `Expected financial page to contain ${label}`);
  }
  assert.match(page, /\/provider\/financial-management\/summary/);
  assert.match(page, /\/provider\/financial-management\/transactions/);
  assert.match(page, /\/provider\/financial-management\/refunds/);
  assert.match(page, /\/provider\/financial-management\/transactions\/\$\{selectedTransaction\.id\}/);
  assert.match(styles, /@media \(max-width: 620px\)/);
  assert.match(styles, /provider-finance-status-content/);
});

test('payouts and fees are clearly unavailable rather than presented as fabricated amounts', () => {
  assert.match(page, /No payout balance ledger is available/);
  assert.match(page, /No commission ledger or rate is configured/);
  assert.match(page, /Payout management is not configured/);
  assert.match(route, /payoutsConfigured: false/);
  assert.match(route, /feesRecorded: false/);
  assert.match(page, /Refund decisions are restricted to authorized administrators/);
  assert.match(route, /COALESCE\(b\.vendor_id, po\.vendor_id\)/);
  assert.match(route, /byProduct:/);
});

test('provider workspace routes Payments & Earnings to the financial page', () => {
  assert.match(workspace, /view === 'payments'\) return <ProviderFinancialManagement api=\{api\} onNavigate=\{onNavigate\}\/>/);
  assert.match(styles, /provider-finance-table/);
  assert.match(styles, /provider-finance-request-payout:disabled/);
});
