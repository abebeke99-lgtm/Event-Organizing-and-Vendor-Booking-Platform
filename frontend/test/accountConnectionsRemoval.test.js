import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

const [appSource, dashboardHeaderSource, providerWorkspaceSource] = await Promise.all([
  readFile(new URL('../src/App.jsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/components/dashboard/DashboardHeader.jsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/ProviderServiceWorkspace.jsx', import.meta.url), 'utf8'),
]);

test('connected accounts page and its navigation are removed without leaving a dead route', () => {
  assert.doesNotMatch(appSource, /function AccountConnections/);
  assert.doesNotMatch(appSource, /onNavigate\('\/account\/connections'\)/);
  assert.doesNotMatch(dashboardHeaderSource, /onNavigate\('\/account\/connections'\)/);
  assert.doesNotMatch(providerWorkspaceSource, /account\/connections|Connected Accounts/);
  assert.match(appSource, /if \(routePath === '\/account\/connections'\)/);
  assert.match(appSource, /return <Navigate to=\{target\} replace \/>;/);
  assert.match(appSource, /buildOAuthStartUrl/);
});
