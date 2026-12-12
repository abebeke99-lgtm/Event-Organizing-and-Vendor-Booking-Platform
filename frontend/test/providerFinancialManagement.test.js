import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const page = await readFile(new URL('../src/ProviderFinancialManagement.jsx', import.meta.url), 'utf8');
const styles = await readFile(new URL('../src/providerFinancialManagement.css', import.meta.url), 'utf8');
const app = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const workspace = await readFile(new URL('../src/ProviderServiceWorkspace.jsx', import.meta.url), 'utf8');
const route = await readFile(new URL('../../backend/src/routes/postgresProviderFinancialManagement.js', import.meta.url), 'utf8');

test('provider financial page shows the finance workspace, authorized analytics, and management sections', () => {
  for (const label of [
    'Finance & Business Management',
    'Total Revenue',
    'Monthly Revenue',
    'Gross Revenue',
    'Net Revenue',
    'Total Payments',
    'Pending Payments',
    'Total Refunds',
    'Available Balance',
    'Earnings Overview',
    'Revenue by Service',
    'Event revenue',
    'Product revenue',
    'Payment status distribution',
    'Payment management',
    'Refund management',
    'Commission management',
    'Payout management',
    'Business management',
    'Business profile &amp; information',
    'Business performance',
    'Business services',
    'Business products',
    'Business verification status',
    'Recent Payments',
  ]) {
    assert.ok(page.includes(label), `Expected financial page to contain ${label}`);
  }
  assert.match(page, /\/provider\/financial-management\/summary/);
  assert.match(page, /\/provider\/financial-management\/transactions/);
  assert.match(page, /\/provider\/financial-management\/refunds/);
  assert.match(page, /\/provider\/financial-management\/transactions\/\$\{selectedTransaction\.id\}/);
  assert.match(page, /role="tablist"/);
  assert.match(page, /role="tab"/);
  assert.match(page, /aria-selected=\{activeTab === tab\}/);
  assert.match(page, /url\.searchParams\.set\('tab', tab\)/);
  assert.doesNotMatch(page, /\['settings', 'Business settings'\]/);
  assert.match(page, /summary\?\.totalRevenue/);
  const tabsMatch = page.match(/const FINANCE_TABS = Object\.freeze\(\[([\s\S]*?)\]\);/);
  assert.ok(tabsMatch, 'Finance page should define its internal tabs');
  assert.deepEqual(
    [...tabsMatch[1].matchAll(/\['([^']+)', '([^']+)'\]/g)].map(([, id]) => id),
    ['overview', 'transactions', 'revenue', 'refunds', 'commissions', 'payouts', 'business'],
  );
  assert.match(styles, /@media \(max-width: 620px\)/);
  assert.match(styles, /provider-finance-status-content/);
});

test('finance content bypasses unrelated vendor loading and profile requests', () => {
  const providerWorkspace = app.indexOf('function ProviderServicesWorkspace');
  const financeLoadBypass = app.indexOf("if (slug === 'payments') {", providerWorkspace);
  const profileRequest = app.indexOf("requestDashboardData(api, owner, '/vendor/profile'", providerWorkspace);
  const renderSection = app.indexOf('const renderSection = () => {', providerWorkspace);
  const financeRender = app.indexOf("if (slug === 'payments') return <ProviderServiceWorkspace", renderSection);
  const loadingRender = app.indexOf("if (loading) return <div className=\"loading\"", renderSection);

  assert.ok(financeLoadBypass > providerWorkspace && financeLoadBypass < profileRequest);
  assert.ok(financeRender > renderSection && financeRender < loadingRender);
  assert.match(styles, /\.provider-finance \{[\s\S]*?min-width: 0;/);
});

test('payouts and fees are clearly unavailable rather than presented as fabricated amounts', () => {
  assert.match(page, /Net completed transfers only; excludes unsettled payments/);
  assert.match(page, /does not record commission rates, per-transaction fees, or a commission ledger/);
  assert.match(page, /Payout management is not configured/);
  assert.match(route, /payoutsConfigured: false/);
  assert.match(route, /feesRecorded: false/);
  assert.match(page, /Refund decisions are restricted to authorized administrators/);
  assert.match(route, /COALESCE\(b\.vendor_id, po\.vendor_id\)/);
  assert.match(route, /byProduct:/);
});

test('provider transfer history uses real provider-scoped records and remains view-only', () => {
  assert.match(page, /\/provider\/financial-management\/transfers/);
  assert.match(page, /Transfers recorded for your provider account\. This view is read-only\./);
  assert.match(route, /t\.sender_user_id = \$1 OR t\.receiver_user_id = \$1/);
  assert.match(route, /FROM bank_transfers/);
  assert.doesNotMatch(page, /api\([^)]*\{\s*method:\s*'(POST|PATCH|PUT|DELETE)'/);
});

test('provider workspace routes Payments & Earnings to the financial page', () => {
  assert.match(workspace, /view === 'payments'\) return <ProviderFinancialManagement api=\{api\} onNavigate=\{onNavigate\}\/>/);
  assert.match(styles, /provider-finance-table/);
  assert.match(styles, /provider-finance-request-payout:disabled/);
});
