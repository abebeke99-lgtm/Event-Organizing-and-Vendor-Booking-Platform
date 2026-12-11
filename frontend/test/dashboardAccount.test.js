import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const stylesSource = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const emailFormSource = await readFile(new URL('../src/components/account/AccountEmailChangeForm.jsx', import.meta.url), 'utf8');
const passwordFormSource = await readFile(new URL('../src/components/account/AccountPasswordFields.jsx', import.meta.url), 'utf8');
const logoutModalSource = await readFile(new URL('../src/components/dashboard/LogoutConfirmationModal.jsx', import.meta.url), 'utf8');
const profileDropdownSource = await readFile(new URL('../src/components/dashboard/UserProfileDropdown.jsx', import.meta.url), 'utf8');

test('all dashboard roles share the header profile menu and confirmation modal', () => {
  assert.match(profileDropdownSource, /className="dashboard-popover dashboard-profile-popover"/);
  assert.match(profileDropdownSource, /aria-expanded=\{open\}/);
  assert.match(appSource, /profileLabel=\{translate\('profile', language\)\}/);
  assert.match(profileDropdownSource, /<strong>\{displayName\}<\/strong>/);
  assert.doesNotMatch(profileDropdownSource, /displayEmail|email=\{user\.email\}/);
  assert.match(profileDropdownSource, /<small>\{displayRole\}<\/small>/);
  assert.match(profileDropdownSource, /<span>\{profileLabel\}<\/span>/);
  assert.match(profileDropdownSource, /<span>\{settingsLabel\}<\/span>/);
  assert.match(appSource, /setLogoutConfirmOpen\(true\)/);
  assert.match(appSource, /<LogoutConfirmationModal/);
  assert.doesNotMatch(appSource, /Manage profile photo/);
  assert.doesNotMatch(appSource, /\{isCustomer && <div className="dashboard-popover-anchor">\s*<button className="icon-button customer-profile-menu-toggle"/);
});

test('shared profile dropdown has compact role-safe desktop, tablet, and mobile CSS', () => {
  assert.match(stylesSource, /\.dashboard-profile-anchor > \.dashboard-profile-popover\{/);
  assert.match(stylesSource, /width:min\(340px,calc\(100vw - 24px\)\)/);
  assert.match(stylesSource, /@media\(min-width:761px\) and \(max-width:1024px\)/);
  assert.match(stylesSource, /@media\(max-width:760px\)/);
  assert.match(stylesSource, /\.dashboard-profile-anchor \.dashboard-profile-menu-avatar\{/);
  assert.match(stylesSource, /\.dashboard-profile-anchor \.dashboard-profile-menu-item\{/);
  assert.match(stylesSource, /\.dashboard-profile-anchor \.dashboard-profile-menu-logout,/);
});

test('profile and settings are black, divider is light gray, and logout stays red', () => {
  assert.match(stylesSource, /\.dashboard-profile-anchor \.dashboard-profile-menu-item:not\(\.dashboard-profile-menu-logout\)[\s\S]*?color:#111111/);
  assert.match(stylesSource, /\.dashboard-profile-anchor \.dashboard-profile-menu-divider,[\s\S]*?background:#e5e7eb/);
  assert.match(stylesSource, /\.dashboard-profile-anchor \.dashboard-profile-menu-logout,[\s\S]*?color:#dc2626/);
});

test('profile and settings labels remain visible without pseudo-element artifacts', () => {
  assert.match(stylesSource, /\.dashboard-profile-anchor \.dashboard-profile-menu-item>span\{[\s\S]*?visibility:visible[\s\S]*?overflow:visible/);
  assert.match(stylesSource, /\.dashboard-profile-anchor \.dashboard-profile-menu-item::before,[\s\S]*?content:none/);
});

test('logout confirmation supports cancel, escape, outside click, and guarded confirm', () => {
  assert.match(logoutModalSource, /Confirm Logout/);
  assert.match(logoutModalSource, /Are you sure you want to log out\?/);
  assert.match(logoutModalSource, /Cancel/);
  assert.match(logoutModalSource, /Yes, Logout/);
  assert.match(logoutModalSource, /event\.key === 'Escape'/);
  assert.match(logoutModalSource, /event\.target === event\.currentTarget/);
  assert.match(logoutModalSource, /if \(submitting\) return/);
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
