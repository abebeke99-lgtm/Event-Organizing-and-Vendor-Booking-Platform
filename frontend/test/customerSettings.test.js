import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { getPasswordStrength, isSameSettingsObject } from '../src/customerSettingsUtils.js';

const settingsSource = await readFile(new URL('../src/CustomerSettings.jsx', import.meta.url), 'utf8');
const workspaceSource = await readFile(new URL('../src/CustomerWorkspace.jsx', import.meta.url), 'utf8');

test('password strength checks match the server password requirements', () => {
  assert.equal(getPasswordStrength('weak').valid, false);
  assert.equal(getPasswordStrength('Password123!').valid, true);
  assert.equal(getPasswordStrength(`${'A'.repeat(71)}a1!`).valid, false);
  assert.equal(getPasswordStrength(`${'A'.repeat(12)}😀`).valid, false);
  assert.equal(getPasswordStrength('Password123!').label, 'Strong');
});

test('settings object comparison detects nested preference changes', () => {
  assert.equal(isSameSettingsObject({ email: true, nested: { sms: false } }, {
    email: true,
    nested: { sms: false },
  }), true);
  assert.equal(isSameSettingsObject({ email: true }, { email: false }), false);
});

test('customer settings exposes accessible tabs and all server-backed account actions', () => {
  for (const tab of ['Profile', 'Security', 'Notifications', 'Preferences', 'Danger Zone']) {
    assert.ok(settingsSource.includes(`label: '${tab}'`));
  }
  for (const endpoint of [
    '/customer/settings/profile',
    '/customer/settings/avatar',
    '/customer/settings/password',
    '/customer/settings/sessions',
    '/customer/settings/notifications',
    '/customer/settings/preferences',
    '/customer/account',
    '/platform/oauth/providers',
    '/platform/oauth/identities',
  ]) {
    assert.ok(settingsSource.includes(endpoint), `Expected Settings to use ${endpoint}`);
  }
  assert.match(settingsSource, /role="tablist"/);
  assert.match(settingsSource, /role="dialog" aria-modal="true"/);
  assert.match(settingsSource, /aria-selected=\{activeTab === id\}/);
});

test('profile update and email change use separate forms', () => {
  const profileStart = settingsSource.indexOf("{activeTab === 'profile'");
  const securityStart = settingsSource.indexOf("{activeTab === 'security'", profileStart);
  const profileMarkup = settingsSource.slice(profileStart, securityStart);
  const profileFormEnd = profileMarkup.indexOf('</form>');
  const emailFormStart = profileMarkup.indexOf('<AccountEmailChangeForm');

  assert.match(profileMarkup, /<section className="customer-settings-card customer-profile-card"/);
  assert.match(profileMarkup, /<form className="customer-profile-fields"/);
  assert.ok(profileFormEnd >= 0);
  assert.ok(emailFormStart > profileFormEnd);
});

test('both customer profile and settings navigation open the new settings page', () => {
  assert.match(workspaceSource, /if \(view === 'profile' \|\| view === 'account-settings'\)/);
  assert.match(workspaceSource, /<CustomerSettings api=\{api\} user=\{user\} onUserChange=\{onUserChange\}/);
});
