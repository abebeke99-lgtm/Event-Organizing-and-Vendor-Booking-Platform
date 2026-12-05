import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');

test('security controls use permission-scoped settings and reauthenticate mutations', () => {
  assert.match(appSource, /hasAdminPermission\(user, 'system\.security\.manage'\)/);
  assert.match(appSource, /apiClient\.get\('\/admin\/settings\/security'/);
  assert.match(appSource, /apiClient\.put\('\/admin\/settings\/security', \{/);
  assert.match(appSource, /currentPassword: reauthPassword/);
  assert.match(appSource, /apiClient\.post\('\/admin\/settings\/security\/sessions\/revoke-others'/);
  assert.match(appSource, /securityData\.sessions\.map/);
  assert.match(appSource, /session\.expiresAt/);
  assert.match(appSource, /Revoke other sessions/);
});

test('integration cards use server-reported status and current-password test endpoint', () => {
  assert.match(appSource, /apiClient\.get\('\/admin\/integrations'/);
  assert.match(appSource, /\/admin\/integrations\/\$\{encodeURIComponent\(reauthAction\.integration\)\}\/test/);
  assert.match(appSource, /Latest test in this session/);
  assert.match(appSource, /Configure this integration in the server environment/);
  assert.match(appSource, /A test sends one message to your administrator email address/);
});

test('system information and health refresh read the existing runtime endpoints', () => {
  assert.match(appSource, /apiClient\.get\('\/admin\/system-info'/);
  assert.match(appSource, /apiClient\.get\('\/health'/);
  assert.match(appSource, /onClick=\{runSystemHealthCheck\}/);
  assert.match(appSource, /systemInfo\?\.applicationVersion/);
  assert.match(appSource, /Backup API<\/span><strong>Not configured<\/strong>/);
});

test('general settings preview only uses the configured HTTPS branding URL', () => {
  assert.match(appSource, /branding_logo_url && \/\^https:\\\/\\\/\\S\+\$\/i\.test\(settings\.branding_logo_url\)/);
  assert.match(appSource, /alt="Platform logo preview"/);
  assert.match(appSource, /if \(key === 'branding_logo_url'\) setLogoPreviewError\(false\)/);
});
