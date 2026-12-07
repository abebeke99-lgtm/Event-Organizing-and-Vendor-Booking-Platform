import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const page = await readFile(new URL('../src/ProviderReports.jsx', import.meta.url), 'utf8');
const styles = await readFile(new URL('../src/providerReports.css', import.meta.url), 'utf8');
const workspace = await readFile(new URL('../src/ProviderServiceWorkspace.jsx', import.meta.url), 'utf8');
const navigation = await readFile(new URL('../src/providerNavigation.js', import.meta.url), 'utf8');

test('provider reports includes the requested report tabs, comparison, and export controls', () => {
  for (const label of ['Sales', 'Bookings', 'Services Performance', 'Customers', 'Reviews', 'Revenue Trend', 'Revenue by Service', 'Key Insights']) {
    assert.ok(page.includes(label), `Expected report page to contain ${label}`);
  }
  assert.match(page, /vs Previous Period/);
  assert.match(page, /Export CSV/);
  assert.match(page, /Export PDF/);
  assert.match(page, /\/vendor\/reports/);
});

test('provider reports loads scoped sales, customer, and review data and shows unsupported fees honestly', () => {
  assert.match(page, /\/provider\/financial-management\/summary/);
  assert.match(page, /\/provider\/financial-management\/transactions/);
  assert.match(page, /\/vendor\/customers/);
  assert.match(page, /\/vendor\/reviews/);
  assert.match(page, /Promise\.allSettled/);
  assert.match(page, /Financial analytics unavailable/);
  assert.match(page, /No commission or fee ledger is configured/);
  assert.match(page, /no forecast or estimated fee values are shown/i);
});

test('provider reports is wired to the provider workspace and adapts to narrow screens', () => {
  assert.match(workspace, /view === 'reports'\) return <ProviderReports/);
  assert.match(navigation, /provider-business-reports.*nav\.provider\.businessReports/);
  assert.match(styles, /@media \(max-width: 560px\)/);
  assert.match(styles, /@media print/);
});
