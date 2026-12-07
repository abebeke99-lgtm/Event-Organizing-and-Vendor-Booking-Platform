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

test('integrations show persistent server status, safe setup details, and distinct connection/email tests', () => {
  assert.match(appSource, /apiClient\.get\('\/admin\/integrations'/);
  assert.match(appSource, /const endpoint = sendEmail\s*\?\s*'\/admin\/integrations\/email\/send-test'\s*:\s*`\/admin\/integrations\/\$\{encodeURIComponent\(integration\)\}\/test`;/);
  assert.match(appSource, /apiClient\.post\(endpoint,\s*\{\s*currentPassword: reauthPassword/);
  assert.match(appSource, /\/admin\/integrations\/email\/send-test/);
  assert.match(appSource, /apiClient\.get\('\/admin\/system\/database'/);
  assert.match(appSource, /Last test/);
  assert.match(appSource, /Required environment variables/);
  assert.match(appSource, /Set the missing or invalid variable names above/);
  assert.match(appSource, /Send test email/);
  assert.match(appSource, /system-integration-summary/);
  assert.match(appSource, /Copy \.env snippet/);
});

test('system information and health refresh read the existing runtime endpoints', () => {
  assert.match(appSource, /apiClient\.get\('\/admin\/system-info'/);
  assert.match(appSource, /apiClient\.get\('\/health'/);
  assert.match(appSource, /onClick=\{runSystemHealthCheck\}/);
  assert.match(appSource, /systemInfo\?\.applicationVersion/);
  assert.match(appSource, /backupStatus\?\.statusLine/);
  assert.match(appSource, /Apply migration 076 on the TEST branch/);
});

test('backup endpoints are requested only when the separate backup permission is granted', () => {
  assert.match(appSource, /hasAdminPermission\(user, 'system\.backups\.manage'\)/);
  assert.match(appSource, /activeTab !== 'maintenance' \|\| !canManageSettings \|\| !canManageBackups/);
  assert.match(appSource, /!canManageBackups \? \(/);
});

test('general settings preview only uses the configured HTTPS branding URL', () => {
  assert.match(appSource, /branding_logo_url && \/\^https:\\\/\\\/\\S\+\$\/i\.test\(settings\.branding_logo_url\)/);
  assert.match(appSource, /alt="Platform logo preview"/);
  assert.match(appSource, /if \(key === 'branding_logo_url'\) setLogoPreviewError\(false\)/);
});

test('general settings use the header actions without a sticky footer action bar', () => {
  assert.doesNotMatch(appSource, /general-settings-sticky-actions|function resetSettings\(/);
  assert.match(appSource, /system-management-header-actions/);
  assert.match(appSource, /onClick=\{submitSettingsForm\}/);
});
