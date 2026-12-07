import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const componentSource = await readFile(
  new URL('../src/CustomerSupportWorkspace.jsx', import.meta.url),
  'utf8',
);
const workspaceSource = await readFile(
  new URL('../src/CustomerWorkspace.jsx', import.meta.url),
  'utf8',
);
const appSource = await readFile(
  new URL('../src/App.jsx', import.meta.url),
  'utf8',
);
const providerNavigationSource = await readFile(
  new URL('../src/providerNavigation.js', import.meta.url),
  'utf8',
);
const supportRouteSource = await readFile(
  new URL('../../backend/src/routes/postgresCustomerSupport.js', import.meta.url),
  'utf8',
);

test('Customer Support loads ticket, FAQ, and contact data from customer APIs', () => {
  assert.match(componentSource, /const supportBasePath = isProvider \? '\/provider\/support' : '\/customer\/support'/);
  assert.match(componentSource, /apiClient\.get\(`\$\{supportBasePath\}\/tickets`\)/);
  assert.match(componentSource, /apiClient\.get\(`\$\{supportBasePath\}\/faqs`\)/);
  assert.match(componentSource, /apiClient\.get\('\/contact'\)/);
  assert.match(componentSource, /apiClient\.post\(`\$\{supportBasePath\}\/tickets`, body\)/);
  assert.match(workspaceSource, /if \(view === 'support'\) return <CustomerSupportWorkspace \/>/);
});

test('Customer Support provides accessible FAQ and ticket detail conversations', () => {
  assert.match(componentSource, /aria-label="FAQ categories"/);
  assert.match(componentSource, /<details className="support-faq-item"/);
  assert.match(componentSource, /<table className="support-ticket-table">/);
  assert.match(componentSource, /role="dialog"/);
  assert.match(componentSource, /aria-modal="true"/);
  assert.match(componentSource, /aria-label="Ticket conversation"/);
  assert.match(componentSource, /Status timeline/);
});

test('Customer Support covers upload limits, loading, empty, retry, and feedback states', () => {
  assert.match(componentSource, /maxAttachmentBytes = 5 \* 1024 \* 1024/);
  assert.match(componentSource, /selected\.length > 4/);
  assert.match(componentSource, /application\/pdf/);
  assert.match(componentSource, /<SupportSkeleton \/>/);
  assert.match(componentSource, /You have no support tickets yet/);
  assert.match(componentSource, />Retry<\/button>/);
  assert.match(componentSource, /role="alert"/);
  assert.match(componentSource, /role="status"/);
});

test('Provider Support uses the provider ticket route and appears as an internal dashboard section', () => {
  assert.match(supportRouteSource, /providerFaqEntries/);
  assert.match(componentSource, /value: 'services', label: 'Services'/);
  assert.match(componentSource, /provider-support-workspace/);
  assert.match(appSource, /<ProviderSupportWorkspace mode="provider"\/>/);
  assert.match(providerNavigationSource, /key: 'provider-support'[^\n]*route: '\/provider\/dashboard\?workspace=services&view=support'[^\n]*view: 'support'/);
  assert.match(providerNavigationSource, /id: 'provider-section-support'[\s\S]*?itemKeys: \['provider-support'\]/);
});
