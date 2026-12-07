import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const workspaceSource = await readFile(
  new URL('../src/CustomerWorkspace.jsx', import.meta.url),
  'utf8',
);
const passwordFieldsSource = await readFile(
  new URL('../src/components/account/AccountPasswordFields.jsx', import.meta.url),
  'utf8',
);
const customerSettingsSource = await readFile(
  new URL('../src/CustomerSettings.jsx', import.meta.url),
  'utf8',
);

test('customer service saving uses the saved-services API instead of quotation submission', () => {
  assert.match(workspaceSource, /item\.kind === 'save-service'/);
  assert.match(workspaceSource, /\/customer\/saved-services/);
  assert.match(workspaceSource, /method: 'POST'/);
  assert.doesNotMatch(workspaceSource, /isSaveService && \/platform\/service-quote-requests/);
});

test('customer profile shows account status and registration date', () => {
  assert.match(workspaceSource, /<CustomerSettings api=\{api\} user=\{user\} onUserChange=\{onUserChange\} initialTab="profile"\/>/);
  assert.match(customerSettingsSource, /Account status: <strong>\{profile\.status\}<\/strong>/);
  assert.match(customerSettingsSource, /Registered: <time dateTime=\{profile\.createdAt\}>\{dateLabel\(profile\.createdAt\)\}<\/time>/);
});

test('customer password form uses the 12-72 UTF-8 byte policy', () => {
  assert.match(customerSettingsSource, /minLength="12" maxLength="72"/);
  assert.match(customerSettingsSource, /Use at least 12 characters with uppercase, lowercase, a number and a symbol/);
  assert.match(customerSettingsSource, /maximum 72 UTF-8 bytes/i);
  assert.match(passwordFieldsSource, /minLength=\{field\.key === 'currentPassword' \? undefined : minLength\}/);
  assert.match(passwordFieldsSource, /maxLength=\{field\.key === 'currentPassword' \? 256 : maxLength\}/);
  assert.match(customerSettingsSource, /maxLength="72"/);
});

test('customer vendor browsing includes the branded directory hero and search action', () => {
  assert.match(workspaceSource, /customer-vendor-hero/);
  assert.match(workspaceSource, /Browse Vendors/);
  assert.match(workspaceSource, /Find the Perfect Vendor/);
  assert.match(workspaceSource, /customer-vendor-search/);
});

test('vendor cards derive category, location, and description fallbacks from active services', () => {
  assert.match(workspaceSource, /item\.services\?\.find\(\(service\) => service\.category\)/);
  assert.match(workspaceSource, /item\.services\?\.find\(\(service\) => service\.city\)/);
  assert.match(workspaceSource, /item\.services\?\.find\(\(service\) => service\.description\)/);
});

test('customer overview offers a My tickets tab and discovers real upcoming events', () => {
  assert.match(workspaceSource, /aria-label="Customer dashboard sections"/);
  assert.match(workspaceSource, />My tickets<\/button>/);
  assert.match(workspaceSource, /\/platform\/events\?filter=upcoming&limit=5/);
  assert.match(workspaceSource, /onBook\(`\/events\/\$\{event\.id\}`\)/);
  assert.match(workspaceSource, /dashboardSummaryOnly/);
});

test('customer event discovery lets each account save and revisit events', () => {
  assert.match(workspaceSource, /eventhub:customer-saved-events:\$\{userId\}/);
  assert.match(workspaceSource, /window\.localStorage\.setItem\(savedEventsKey/);
  assert.match(workspaceSource, /aria-label="Saved events"/);
  assert.match(workspaceSource, /aria-pressed=\{savedEvents\.some/);
  assert.match(workspaceSource, /No upcoming events are available right now/);
});
