import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { translate } from '../src/language.js';

const dashboardSource = await readFile(new URL('../src/AdminDashboardOverview.jsx', import.meta.url), 'utf8');

test('admin dashboard checks email-verification status only for settings managers and shows a warning when unavailable', () => {
  assert.match(dashboardSource, /hasAdminPermission\(authSessionState\?\.user, 'system\.settings\.manage'\)/);
  assert.match(dashboardSource, /\/admin\/settings\/email-verification-status/);
  assert.match(dashboardSource, /typeof response\.data\?\.emailVerificationConfigured !== 'boolean'/);
  assert.match(dashboardSource, /emailVerificationAdminWarning[\s\S]*?emailVerificationStatus === 'unavailable'/);
  assert.match(dashboardSource, /onNavigate\('settings'\)/);
  assert.match(dashboardSource, /emailVerificationStatusError/);
});

test('email-verification warnings are translated in English and Amharic', () => {
  for (const key of [
    'emailVerificationUnavailable',
    'emailVerificationAdminWarning',
    'emailVerificationStatusError',
    'configureEmailVerification',
  ]) {
    assert.ok(translate(key, 'en'), `missing English ${key}`);
    assert.ok(translate(key, 'am'), `missing Amharic ${key}`);
  }
  assert.notEqual(translate('emailVerificationUnavailable', 'en'), translate('emailVerificationAdminWarning', 'en'));
});
