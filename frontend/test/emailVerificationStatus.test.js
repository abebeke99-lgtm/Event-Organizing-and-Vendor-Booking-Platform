import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { translate } from '../src/language.js';

const dashboardSource = await readFile(new URL('../src/AdminDashboardOverview.jsx', import.meta.url), 'utf8');
const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');

test('admin dashboard health separates backend and database connectivity', () => {
  assert.match(dashboardSource, /backend: 'Backend Connection'/);
  assert.match(dashboardSource, /database: 'Database Connection'/);
  assert.match(dashboardSource, /payload\?\.backend\?\.connected/);
  assert.match(dashboardSource, /payload\?\.databaseConnection\?\.connected/);
  assert.match(dashboardSource, /Last check: \{formatTimestamp\(lastCheck, timezone\)\}/);
  assert.doesNotMatch(dashboardSource, /email-verification-status/);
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

test('login maps the verification error code and offers a generic resend and one-use link flow', () => {
  assert.match(appSource, /errorCode === 'EMAIL_VERIFICATION_REQUIRED'/);
  assert.match(appSource, /isEmailVerificationRequired\s*\?\s*t\('emailVerificationLoginRequired'\)/);
  assert.match(appSource, /\/platform\/account\/verification\/resend/);
  assert.match(appSource, /\/platform\/account\/verification\/verify-link/);
  assert.match(appSource, /emailVerified=1/);
});
