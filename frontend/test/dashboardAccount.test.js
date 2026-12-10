import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const stylesSource = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const emailFormSource = await readFile(new URL('../src/components/account/AccountEmailChangeForm.jsx', import.meta.url), 'utf8');
const passwordFormSource = await readFile(new URL('../src/components/account/AccountPasswordFields.jsx', import.meta.url), 'utf8');

test('all dashboard roles share the header profile menu and retain logout/photo actions', () => {
  assert.match(appSource, /className="dashboard-popover dashboard-profile-popover"/);
  assert.match(appSource, /aria-expanded=\{activePanel === 'profile'\}/);
  assert.match(appSource, /translate\('nav\.customer\.myProfile', language\)/);
  assert.match(appSource, /Manage profile photo/);
  assert.match(appSource, /Account settings/);
  assert.match(appSource, /onLogout\(\)/);
  assert.match(appSource, /setViewingPhoto\(true\)/);
  assert.doesNotMatch(appSource, /\{isCustomer && <div className="dashboard-popover-anchor">\s*<button className="icon-button customer-profile-menu-toggle"/);
});

test('scrollable dashboard sidebars use a themed scrollbar thumb', () => {
  assert.match(stylesSource, /\.role-dashboard-sidebar>nav::-webkit-scrollbar-thumb[^}]*background:var\(--theme-primary-dark\)/);
  assert.match(stylesSource, /\.dashboard-admin-shell \.sidebar>nav::-webkit-scrollbar-thumb[^}]*background:var\(--theme-primary-dark\)/);
  assert.match(stylesSource, /\.provider-dashboard-shell \.sidebar>nav::-webkit-scrollbar-thumb[^}]*background:var\(--theme-primary-dark\)/);
});

test('non-admin email updates require password confirmation and new-address OTP verification', () => {
  assert.match(emailFormSource, /\/platform\/account\/email-change/);
  assert.match(emailFormSource, /\/platform\/account\/email-change\/verify/);
  assert.match(emailFormSource, /currentPassword/);
  assert.match(emailFormSource, /pattern="\[0-9\]\{6\}"/);
});

test('account password inputs include confirmation and individual visibility controls', () => {
  assert.match(passwordFormSource, /confirmPassword/);
  assert.match(passwordFormSource, /aria-pressed=\{visible\[field\.visibility\]\}/);
  assert.match(passwordFormSource, /type=\{visible\[field\.visibility\] \? 'text' : 'password'\}/);
});
