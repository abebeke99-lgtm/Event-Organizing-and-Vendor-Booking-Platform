import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { formatNotificationBadgeCount } from '../src/language.js';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const accountSettingsSource = await readFile(new URL('../src/AdminAccountSettings.jsx', import.meta.url), 'utf8');
const roleManagementSource = await readFile(new URL('../src/AdminRoleManagement.jsx', import.meta.url), 'utf8');
const sharedDashboardHeaderSource = await readFile(new URL('../src/components/dashboard/DashboardHeader.jsx', import.meta.url), 'utf8');
const profileDropdownSource = await readFile(new URL('../src/components/dashboard/UserProfileDropdown.jsx', import.meta.url), 'utf8');
const stylesSource = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');

const navbarStart = appSource.indexOf('function Navbar(');
const navbarEnd = appSource.indexOf('const DashboardHeader = Navbar;', navbarStart);
const navbarSource = appSource.slice(navbarStart, navbarEnd);
const logoutStart = appSource.indexOf('  async function logout(){');
const logoutEnd = appSource.indexOf('\n\n  const publicRoutes', logoutStart);
const logoutSource = appSource.slice(logoutStart, logoutEnd);

test('dashboard header omits the language selector and renders one responsive dashboard search', () => {
  assert.doesNotMatch(navbarSource, /<LanguageSelector\b/);
  assert.doesNotMatch(sharedDashboardHeaderSource, /LanguageSelector/);
  assert.equal((sharedDashboardHeaderSource.match(/className="dashboard-global-search"/g) || []).length, 1);
  assert.match(stylesSource, /\.dashboard-admin-shell \.dashboard-profile-copy,\.dashboard-admin-shell \.dashboard-profile-caret\{display:none\}/);
  assert.match(stylesSource, /@media\(min-width:761px\) and \(max-width:1024px\)[\s\S]*?\.dashboard-admin-shell \.dashboard-header-actions \.dashboard-profile-copy\{display:grid/);
});

test('administrator account menu exposes real account details and supports keyboard navigation', () => {
  assert.match(profileDropdownSource, /aria-haspopup="menu"/);
  assert.match(profileDropdownSource, /aria-expanded=\{open\}/);
  assert.match(navbarSource, /setActivePanel\(\(current\) => current === 'profile' \? '' : 'profile'\)/);
  assert.match(profileDropdownSource, /role="menu"/);
  assert.match(profileDropdownSource, /role="menuitem"/);
  assert.match(profileDropdownSource, /<strong>\{displayName\}<\/strong>\s*<small>\{roleLabel\}<\/small>/);
  assert.match(navbarSource, /activePanel === 'profile'\) photoButtonRef\.current\?\.focus\(\)/);
  assert.match(navbarSource, /\['ArrowDown', 'ArrowUp', 'Home', 'End'\]/);
  assert.match(navbarSource, /profileMenuRef\.current\?\.contains\(event\.target\)/);
  assert.match(profileDropdownSource, /dashboard-profile-caret \$\{open \? 'is-open' : ''\}/);
  assert.match(profileDropdownSource, /dashboard-profile-menu-logout[\s\S]*?closeAndLogout/);
});

test('administrator account menu navigates to profile and settings routes', () => {
  assert.match(navbarSource, /profileTarget="profile"/);
  assert.match(navbarSource, /settingsTarget=\{isAdmin\s*\? 'account-settings'/);
  assert.match(profileDropdownSource, /closeAndNavigate\(profilePath\)/);
  assert.match(profileDropdownSource, /closeAndNavigate\(settingsPath\)/);
  assert.match(appSource, /history\.pushState\(\{\}, '', `\$\{path\}\$\{hash \? `#\$\{hash\}` : ''\}`\)/);
  assert.match(accountSettingsSource, /id="profile-photo" ref=\{profilePhotoSection\} tabIndex=\{-1\}/);
  assert.match(accountSettingsSource, /if \(photoRequested\) profilePhotoSection\.current\?\.focus\(\{ preventScroll: true \}\)/);
});

test('administrator logout uses the shared confirmation and retains server logout', () => {
  const systemSettingsStart = appSource.indexOf('if (!dirty) return undefined;', appSource.indexOf('function ApiSettingsPage'));
  const systemSettingsGuard = appSource.slice(systemSettingsStart, appSource.indexOf('function selectTab', systemSettingsStart));
  assert.match(logoutSource, /hasUnsavedChanges: false/);
  assert.doesNotMatch(logoutSource, /window\.confirm/);
  assert.match(logoutSource, /return false/);
  assert.match(logoutSource, /api\(isAdministrator \? '\/auth\/logout' : '\/platform\/logout'/);
  assert.match(logoutSource, /isAdministrator \? '\/admin\/login' : '\/login'/);
  assert.match(navbarSource, /setLogoutConfirmOpen\(true\)/);
  assert.match(accountSettingsSource, /event\.detail\?\.destination === 'logout'\) event\.detail\.hasUnsavedChanges = true/);
  assert.match(roleManagementSource, /event\.detail\?\.destination === 'logout'\) \{\s*event\.detail\.hasUnsavedChanges = true;/);
  assert.match(systemSettingsGuard, /event\.detail\?\.destination === 'logout'\) event\.detail\.hasUnsavedChanges = true/);
});

test('notification badge is capped and labeled; theme toggle label follows its current theme', () => {
  assert.equal(formatNotificationBadgeCount(48), '48');
  assert.equal(formatNotificationBadgeCount(100), '99+');
  assert.match(navbarSource, /aria-label=\{`Notifications\$\{unreadCount \? `, \$\{unreadCount\} unread notifications` : ''\}`\}/);
  assert.match(navbarSource, /aria-label=\{\`\$\{unreadCount\} unread notifications\`\}/);
  assert.match(appSource, /aria-label=\{translate\(theme === 'light' \? 'switchToDarkMode' : 'switchToLightMode', language\)\}/);
});
