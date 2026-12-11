import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const settingsSource = await readFile(new URL('../src/AdminAccountSettings.jsx', import.meta.url), 'utf8');
const settingsStyles = await readFile(new URL('../src/adminAccountSettings.css', import.meta.url), 'utf8');
const userManagementSource = await readFile(new URL('../src/AdminUserManagement.jsx', import.meta.url), 'utf8');
const profileSource = await readFile(new URL('../src/AdminProfile.jsx', import.meta.url), 'utf8');
const auditSource = await readFile(new URL('../src/AdminAuditLogs.jsx', import.meta.url), 'utf8');
const profileDropdownSource = await readFile(new URL('../src/components/dashboard/UserProfileDropdown.jsx', import.meta.url), 'utf8');

test('administrator account settings uses its API-backed view without duplicate section navigation', () => {
  assert.match(appSource, /slug === 'account-settings' \? <AdminAccountSettings user=\{user\} onUserChange=\{setUser\}\/>/);
  assert.match(appSource, /!\['users', 'profile', 'account-settings', 'settings', 'audit-logs'\]\.includes\(slug\) && <AdminSectionNavigation/);
  assert.match(settingsSource, /apiClient\.get\('\/admin\/profile'\)/);
  assert.match(settingsSource, /apiClient\.patch\('\/admin\/profile'/);
});

test('legacy profile view omits duplicate navigation, heading, and security summary', () => {
  assert.doesNotMatch(profileSource, /Administrator Profile|Account security|admin-profile-account/);
  assert.match(profileSource, /<span>Phone number<\/span>/);
  assert.match(profileSource, /Change password/);
  assert.doesNotMatch(appSource, /dashboard-profile-summary/);
  assert.doesNotMatch(appSource, /<span>Edit profile<\/span>/);
  assert.match(profileDropdownSource, /<span>\{profileLabel\}<\/span>/);
  assert.match(profileDropdownSource, /<span>\{settingsLabel\}<\/span>/);
});

test('system settings hides the marked duplicate tabs and audit heading', () => {
  assert.match(appSource, /!\['users', 'profile', 'account-settings', 'settings', 'audit-logs'\]\.includes\(slug\) && <AdminSectionNavigation/);
  const systemTabs = appSource.slice(appSource.indexOf('const SYSTEM_MANAGEMENT_TABS = ['), appSource.indexOf('function ApiSettingsPage'));
  assert.doesNotMatch(systemTabs, /Roles & Permissions/);
  assert.doesNotMatch(auditSource, /<h1>Audit Logs<\/h1>/);
  assert.match(auditSource, /<h2>Audit Logs<\/h2>/);
  assert.match(appSource, /<h1 id="system-management-title">System Management<\/h1>/);
  assert.match(auditSource, /A read-only history of administrative and security-sensitive changes/);
  assert.match(auditSource, /exporting \? 'Preparing…' : 'Export CSV'/);
});

test('audit summary requests omit unset date filters', () => {
  assert.match(auditSource, /\.\.\.\(effectiveFilters\.dateFrom \? \{ from: effectiveFilters\.dateFrom \} : \{\}\)/);
  assert.match(auditSource, /\.\.\.\(effectiveFilters\.dateTo \? \{ to: effectiveFilters\.dateTo \} : \{\}\)/);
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

test('administrator image controls open file selection and camera capture separately', () => {
  assert.match(settingsSource, /accept="image\/jpeg,image\/png,image\/webp" onChange=\{choosePhoto\}/);
  assert.match(settingsSource, /accept="image\/\*" capture="user"/);
  assert.match(settingsSource, /aria-label="Take a photo with your camera"/);
  assert.match(settingsSource, /Take photo/);
  assert.match(settingsSource, /role="dialog" aria-modal="true"/);
  assert.match(settingsSource, /requestProfileCamera\(navigator\.mediaDevices, cameraFacing\)/);
  assert.match(settingsSource, /event\.key === 'Escape'/);
  assert.match(settingsSource, /event\.key !== 'Tab'/);
  assert.match(settingsSource, /visibilitychange/);
  assert.match(settingsSource, /function closeCamera\(\) \{\s*stopCamera\(\);/);
  assert.match(settingsSource, /return \(\) => \{\s*active = false;\s*stopCamera\(\);/);
  assert.match(settingsSource, /if \(document\.visibilityState === 'hidden'\) closeCamera\(\)/);
  assert.match(settingsSource, /setCameraReview\(null\);[\s\S]*?Retake/);
  assert.match(settingsSource, /acceptCameraPhoto/);
  assert.match(settingsSource, /cameraError && <button[\s\S]*?Choose Image/);
  assert.match(settingsSource, /validateProfilePhotoFile\(blob\)/);
  assert.match(settingsSource, /setCameraOpen\(false\)/);
});

test('camera preview starts are promise-handled without competing autoplay requests', () => {
  assert.match(settingsSource, /await video\.play\(\);/);
  assert.match(settingsSource, /\.catch\(\(issue\) => \{\s*if \(!active\) return;[\s\S]*?issue\?\.name === 'AbortError'/);
  assert.doesNotMatch(settingsSource, /^\s*autoPlay\s*$/m);
  assert.match(userManagementSource, /video\.play\(\)\.catch\(\(issue\) => \{\s*if \(issue\?\.name === 'AbortError'/);
  assert.doesNotMatch(userManagementSource, /autoPlay:\s*true/);
});

test('profile photo remove and helper text reflect saved and staged image states', () => {
  assert.match(settingsSource, /\{hasSavedPhoto && <button type="button" className="admin-settings-remove-button"/);
  assert.match(settingsSource, /hasSavedPhoto \? 'Current photo' : 'No file chosen'/);
  assert.match(settingsSource, /formatProfilePhotoSize\(photo\.size\)/);
  assert.match(settingsSource, /Unsaved photo/);
  assert.match(settingsSource, /Remove your current profile image\?/);
  assert.match(settingsSource, /validateProfilePhotoFile\(file\)/);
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
