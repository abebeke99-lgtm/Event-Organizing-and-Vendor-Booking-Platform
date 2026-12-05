import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const settingsSource = await readFile(new URL('../src/AdminAccountSettings.jsx', import.meta.url), 'utf8');
const settingsStyles = await readFile(new URL('../src/adminAccountSettings.css', import.meta.url), 'utf8');
const profileSource = await readFile(new URL('../src/AdminProfile.jsx', import.meta.url), 'utf8');
const auditSource = await readFile(new URL('../src/AdminAuditLogs.jsx', import.meta.url), 'utf8');

test('administrator account settings uses its API-backed view without duplicate section navigation', () => {
  assert.match(appSource, /slug === 'account-settings' \? <AdminAccountSettings user=\{user\} onUserChange=\{setUser\}\/>/);
  assert.match(appSource, /!\['users', 'profile', 'account-settings'\]\.includes\(slug\) && <AdminSectionNavigation/);
  assert.match(settingsSource, /apiClient\.get\('\/admin\/profile'\)/);
  assert.match(settingsSource, /apiClient\.patch\('\/admin\/profile'/);
});

test('legacy profile view omits duplicate navigation, heading, and security summary', () => {
  assert.doesNotMatch(profileSource, /Administrator Profile|Account security|admin-profile-account/);
  assert.match(profileSource, /<span>Phone number<\/span>/);
  assert.match(profileSource, /Change password/);
  assert.doesNotMatch(appSource, /dashboard-profile-summary/);
  assert.doesNotMatch(appSource, /<span>Edit profile<\/span>/);
  assert.match(appSource, /<span>Manage profile photo<\/span>/);
  assert.match(appSource, /<span>Account settings<\/span>/);
});

test('system settings hides the marked duplicate tabs and audit heading', () => {
  assert.match(appSource, /!\['users', 'profile', 'account-settings', 'settings', 'audit-logs'\]\.includes\(slug\) && <AdminSectionNavigation/);
  const systemTabs = appSource.slice(appSource.indexOf('const SYSTEM_MANAGEMENT_TABS = ['), appSource.indexOf('function ApiSettingsPage'));
  assert.doesNotMatch(systemTabs, /Roles & Permissions/);
  assert.doesNotMatch(auditSource, /<h1>Audit Logs<\/h1>/);
  assert.match(auditSource, /Read-only history of administrative and security-sensitive changes/);
  assert.match(auditSource, /Export filtered records/);
});

test('profile, email, password, and avatar controls retain their authenticated API flows', () => {
  for (const endpoint of [
    '/admin/profile/photo',
    '/admin/profile/email-change',
    '/admin/profile/email-change/verify',
    '/admin/profile/password',
    '/admin/profile/language',
  ]) {
    assert.ok(settingsSource.includes(endpoint), `Expected settings to use ${endpoint}`);
  }
  assert.match(settingsSource, /value=\{profile\.email \|\| ''\} readOnly/);
  assert.match(settingsSource, /#\{profile\.id\}/);
});

test('section navigation syncs profile and security hashes and remains responsive', () => {
  assert.match(settingsSource, /#\$\{section\}/);
  assert.match(settingsSource, /window\.location\.hash === '#security'/);
  assert.match(settingsSource, /placeholder="\+251 9XX XXX XXX"/);
  assert.match(settingsStyles, /height:\s*44px/);
  assert.match(settingsStyles, /grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(settingsStyles, /@media \(max-width: 600px\)[\s\S]*?grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(settingsStyles, /padding-bottom:\s*48px/);
  assert.doesNotMatch(settingsSource, /bekele@gmail\.com|\+251 912 345 678|#1617/);
});
