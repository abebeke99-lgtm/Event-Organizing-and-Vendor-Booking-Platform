import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { translate } from '../src/language.js';
import {
  ADMIN_DASHBOARD_SLUGS,
  adminPathForSlug,
  adminPermissionForSlug,
  adminSlugFromPath,
  firstAuthorizedAdminSlug,
  filterAdminMenuItems,
  hasAdminPermission,
} from '../src/adminNavigation.js';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const overviewSource = await readFile(new URL('../src/AdminDashboardOverview.jsx', import.meta.url), 'utf8');
const vendorVerificationSource = await readFile(new URL('../src/AdminVendorVerification.jsx', import.meta.url), 'utf8');
const stylesSource = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const menuSource = appSource.slice(appSource.indexOf('const menuGroups = ['), appSource.indexOf('const menu ='));
const sidebarSource = appSource.slice(appSource.indexOf('function Sidebar('), appSource.indexOf('const DashboardSidebar = Sidebar;'));
const dashboardHeaderSource = appSource.slice(appSource.indexOf('function Navbar('), appSource.indexOf('const DashboardHeader = Navbar;'));

test('administrator sidebar exposes the management sections without duplicate account actions', () => {
  const entries = [...menuSource.matchAll(/\['([^']+)',\s*'([^']+)'/g)];
  const slugs = entries.map(([, slug]) => slug);
  const expectedMainMenu = [
    'overview', 'homepage-content', 'posts', 'hero-images', 'users', 'vendors',
    'vendor-verification', 'roles', 'categories', 'events', 'package-requests',
    'bookings', 'payments', 'refunds', 'reviews', 'complaints', 'reports',
    'notifications', 'messages', 'settings', 'audit-logs',
  ];
  assert.match(menuSource, /id: 'main-menu',\s+label: 'nav\.admin\.mainMenu'/);
  assert.doesNotMatch(menuSource, /id: 'system-management'/);
  assert.deepEqual(slugs, expectedMainMenu);
  assert.equal(new Set(slugs).size, slugs.length);
  assert.ok(slugs.every((slug) => ADMIN_DASHBOARD_SLUGS.includes(slug)));
  assert.equal(translate('nav.admin.mainMenu', 'en'), 'Main Menu');
  assert.equal(translate('nav.admin.adminProfile', 'en'), 'Administrator Profile');
  assert.equal(translate('nav.admin.refunds', 'en'), 'Refunds');
  assert.equal(translate('nav.admin.homepageContent', 'en'), 'Homepage Content Management');
  assert.equal(translate('nav.admin.posts', 'en'), 'Posts & Announcements');
  assert.equal(translate('nav.admin.categories', 'en'), 'Categories');
  assert.equal(translate('nav.admin.paymentManagement', 'en'), 'Payment Management');
  assert.notEqual(translate('nav.admin.mainMenu', 'am'), 'Main Menu');
  assert.doesNotMatch(menuSource, /\['(?:profile|logout)'/);
  assert.doesNotMatch(appSource, /className="dashboard-brand" href="\/"/);
  assert.doesNotMatch(overviewSource, /className="live-dot"/);
  assert.match(appSource, /admin-sidebar-account/);
  assert.match(appSource, /admin-sidebar-profile/);
  assert.match(appSource, /admin-sidebar-logout/);
  assert.doesNotMatch(sidebarSource, /sidebar-collapse-toggle|\bonToggle\b/);
  assert.doesNotMatch(stylesSource, /sidebar-collapse-toggle/);
  assert.equal((dashboardHeaderSource.match(/className="icon-button dashboard-sidebar-toggle"/g) || []).length, 1);
  assert.match(dashboardHeaderSource, /onClick=\{onToggleSidebar\}/);
  assert.match(dashboardHeaderSource, /aria-expanded=\{sidebarExpanded\}/);
  assert.match(dashboardHeaderSource, /aria-label=\{translate\(sidebarExpanded \? 'nav\.admin\.collapseSidebar' : 'nav\.admin\.expandSidebar', language\)\}/);
  assert.match(appSource, /const shouldExpand = expandedGroups\[group\.id\] === false/);
  assert.match(appSource, /const isExpanded = expandedGroups\[group\.id\] !== false/);
  assert.match(sidebarSource, /aria-expanded=\{isExpanded\}/);
  assert.doesNotMatch(sidebarSource, /nav-group-indicator|isExpanded \? '−' : '\+'/);
  assert.match(appSource, /setExpandedGroups\(\(current\) => \(\{ \.\.\.current, \[group\.id\]: shouldExpand \}\)\)/);
  assert.match(appSource, /onNavigate\(id\)/);
  assert.match(appSource, /onClick=\{onLogout\}/);
  assert.match(appSource, /aria-current=\{activePage === id \? 'page' : undefined\}/);
  assert.match(appSource, /translate\('nav\.admin\.adminProfile', language\)/);
  assert.match(appSource, /className="admin-sidebar-logout"/);
  for (const slug of slugs) {
    assert.equal(adminSlugFromPath(adminPathForSlug(slug)), slug);
  }
});

test('administrator sidebar filters each management section by its RBAC permission', () => {
  const entries = [...menuSource.matchAll(/\['([^']+)',\s*'([^']+)'/g)]
    .map(([, slug, label]) => [slug, label]);
  const fullAdmin = {
    role: 'administrator',
    permissions: [
      'dashboard.view', 'posts.view', 'users.view', 'vendors.view', 'vendors.approve',
      'categories.view', 'events.view', 'bookings.view', 'payments.view', 'reports.view',
      'notifications.view', 'contact.view', 'system.settings.manage', 'audit_logs.view',
      'profile.view', 'roles.view', 'reviews.view',
    ],
  };
  const limitedAdmin = { role: 'administrator', permissions: ['dashboard.view', 'posts.view'] };
  const adminItems = filterAdminMenuItems(entries, fullAdmin);
  const limitedItems = filterAdminMenuItems(entries, limitedAdmin);

  assert.equal(adminItems.length + Number(hasAdminPermission(fullAdmin, 'profile.view')), 22);
  assert.deepEqual(limitedItems.map(([slug]) => slug), [
    'overview', 'homepage-content', 'posts', 'hero-images', 'reviews',
  ]);
  assert.ok(limitedItems.length < adminItems.length);
});

test('all administrator dashboard destinations round-trip through their routes', () => {
  for (const slug of ADMIN_DASHBOARD_SLUGS) {
    assert.equal(adminSlugFromPath(adminPathForSlug(slug)), slug);
  }
});

test('administrator sidebar scrolls its menu and pins account actions below it', () => {
  assert.match(stylesSource, /\.dashboard-admin-shell \.sidebar nav,[\s\S]*?min-height:0;[\s\S]*?overflow-y:auto;/);
  assert.match(stylesSource, /\.admin-sidebar-account\{[^}]*margin-top:auto/);
  assert.match(appSource, /admin-sidebar-account/);
  assert.match(appSource, /admin-sidebar-profile/);
  assert.match(appSource, /admin-sidebar-logout/);
});

test('administrator renders one sidebar without a duplicate collapsed navigation panel', () => {
  assert.equal((appSource.match(/className="admin-dashboard-sidebar"/g) || []).length, 1);
  assert.doesNotMatch(appSource, /sidebar-flyout|flyoutWhenCollapsed|setFlyout/);
  assert.doesNotMatch(stylesSource, /sidebar-flyout|has-collapsed-flyout/);
  assert.match(appSource, /showAllGroupsWhenCollapsed/);
  assert.match(stylesSource, /\.dashboard-admin-shell\.sidebar-collapsed \.sidebar-group-items\{display:grid\}/);
});

test('administrator sidebar supports expanded, collapsed, and mobile overlay states', () => {
  assert.match(sidebarSource, /const \[expandedGroups, setExpandedGroups\] = useState\(\(\) => Object\.fromEntries\(groups\.map\(\(group\) => \[group\.id, group\.id === activeGroupId\]\)\)\);/);
  assert.match(dashboardHeaderSource, /aria-expanded=\{sidebarExpanded\}/);
  assert.match(appSource, /const shouldExpand = expandedGroups\[group\.id\] === false/);
  assert.match(stylesSource, /\.dashboard-admin-shell\.sidebar-collapsed \.nav-item span:not\(\.nav-dot\)\{display:none\}/);
  assert.match(stylesSource, /--dashboard-sidebar-collapsed-width:76px;/);
  assert.match(stylesSource, /\.dashboard-admin-shell\.sidebar-collapsed \.main-area,\s*\.dashboard-role-shell\.sidebar-collapsed \.main-area\{\s*width:calc\(100% - var\(--dashboard-sidebar-width\)\);\s*margin-left:var\(--dashboard-sidebar-width\);\s*\}/);
  assert.match(stylesSource, /@media\(max-width:760px\)[\s\S]*\.dashboard-admin-shell \.sidebar\.open,[\s\S]*\.dashboard-role-shell \.sidebar\.open\{transform:translateX\(0\)\}/);
  assert.match(stylesSource, /@media\(max-width:760px\)[\s\S]*?\.dashboard-admin-shell:not\(\.sidebar-collapsed\) \.main-area,[\s\S]*?\.dashboard-role-shell\.sidebar-collapsed \.main-area\{\s*width:100%;\s*margin-left:0;/);
});

test('all dashboard roles share the single header toggle', () => {
  assert.equal((appSource.match(/<DashboardHeader\b/g) || []).length, 3);
  assert.equal((appSource.match(/onToggleSidebar=\{toggleSidebar\}/g) || []).length, 2);
  assert.equal((appSource.match(/onToggleSidebar=\{toggleAdminSidebar\}/g) || []).length, 1);
  assert.equal((appSource.match(/className="icon-button dashboard-sidebar-toggle"/g) || []).length, 1);
  assert.match(stylesSource, /\.dashboard-sidebar-toggle\{width:40px;height:40px;flex:0 0 40px;display:grid/);
});

test('system settings keeps its own route instead of opening account preferences', () => {
  assert.equal(adminPathForSlug('settings'), '/admin/settings');
  assert.equal(adminSlugFromPath('/admin/settings'), 'settings');
  assert.equal(adminPermissionForSlug('settings'), 'system.settings.manage');
  assert.equal(hasAdminPermission({ permissions: ['settings.view'] }, adminPermissionForSlug('settings')), false);
  assert.equal(hasAdminPermission({ permissions: ['system.settings.manage'] }, adminPermissionForSlug('settings')), true);
});

test('contact messages has a friendly route and keeps the existing slug working', () => {
  assert.equal(adminPathForSlug('messages'), '/admin/contact-messages');
  assert.equal(adminSlugFromPath('/admin/contact-messages'), 'messages');
  assert.equal(adminSlugFromPath('/admin/messages'), 'messages');
});

test('vendor and financial management pages have distinct administrator routes', () => {
  assert.equal(adminPathForSlug('vendors'), '/admin/vendors');
  assert.equal(adminPathForSlug('vendor-verification'), '/admin/vendor-verification');
  assert.equal(adminPathForSlug('payments'), '/admin/payments');
  assert.equal(adminPathForSlug('refunds'), '/admin/refunds');
  assert.equal(adminSlugFromPath('/admin/vendor-verification'), 'vendor-verification');
  assert.equal(adminSlugFromPath('/admin/refunds'), 'refunds');
});

test('overview has a canonical route and unknown sections fall back safely', () => {
  assert.equal(adminPathForSlug('overview'), '/admin/dashboard');
  assert.equal(adminSlugFromPath('/admin/dashboard'), 'overview');
  assert.equal(adminSlugFromPath('/admin'), 'overview');
  assert.equal(adminSlugFromPath('/admin/not-a-section'), 'overview');
  assert.equal(adminSlugFromPath('/customer/dashboard'), null);
});

test('administrator overview waits for the initialized authenticated session', () => {
  assert.match(appSource, /function Overview\(\{ onNavigate, authSessionState \}\)/);
  assert.match(appSource, /<Overview onNavigate=\{navigate\} authSessionState=\{authSessionState\}\/>/);
  assert.match(overviewSource, /authSessionState\?\.status === 'authenticated'/);
  assert.match(overviewSource, /if \(!isAuthenticated\) \{/);
  assert.doesNotMatch(overviewSource, /useAuthSessionSnapshot/);
});

test('administrator overview shows reviewable provider approvals with status-aware actions', () => {
  assert.match(overviewSource, /<AdminVendorVerification management=\{false\} dashboard onNavigate=\{onNavigate\}\/>/);
  assert.match(vendorVerificationSource, /aria-label="Provider applications awaiting approval"/);
  assert.match(vendorVerificationSource, /<table className="admin-dashboard-provider-table">/);
  assert.match(vendorVerificationSource, /status: applicationStatus/);
  assert.match(vendorVerificationSource, /application\.verification_status === 'pending' \? 'under_review' : 'verified'/);
  assert.match(vendorVerificationSource, /aria-labelledby="av-action-title"/);
  assert.match(vendorVerificationSource, /await apiClient\.patch\(`\/admin\/vendor-verification\/\$\{selectedId\}\/status`/);
});

test('administrator menu and direct routes require the matching database permission', () => {
  const menu = [
    ['overview', 'Dashboard'],
    ['users', 'Users'],
    ['roles', 'Roles'],
    ['logout', 'Logout'],
  ];
  const user = { permissions: ['dashboard.view', 'roles.view'] };
  assert.deepEqual(filterAdminMenuItems(menu, user).map(([slug]) => slug), ['overview', 'roles', 'logout']);
  assert.equal(adminPermissionForSlug('users'), 'users.view');
  assert.equal(adminPermissionForSlug('categories'), 'categories.view');
  assert.equal(adminPermissionForSlug('reviews'), 'reviews.view');
  assert.equal(hasAdminPermission({ permissions: ['events.view'] }, 'categories.view'), true);
  assert.equal(hasAdminPermission({ permissions: ['posts.view'] }, 'reviews.view'), true);
  assert.equal(hasAdminPermission({ permissions: ['vendors.verify'] }, 'vendors.approve'), true);
  assert.equal(hasAdminPermission(user, 'payments.view'), false);
  assert.equal(hasAdminPermission(user, adminPermissionForSlug('roles')), true);
  assert.equal(hasAdminPermission(user, adminPermissionForSlug('users')), false);
  assert.equal(new Set(ADMIN_DASHBOARD_SLUGS).size, ADMIN_DASHBOARD_SLUGS.length);
  assert.equal(adminPermissionForSlug('overview'), 'dashboard.view');
  assert.equal(hasAdminPermission({ role: 'admin', permissions: [] }, 'dashboard.view'), false);
  assert.equal(hasAdminPermission({ role: 'admin', permissions: ['dashboard.view'] }, 'dashboard.view'), true);
  assert.equal(hasAdminPermission({ role: 'admin', permissions: ['admin.*'] }, 'dashboard.view'), true);
  assert.equal(hasAdminPermission({ role: 'admin', permissions: ['*'] }, 'dashboard.view'), true);
  const menuEntries = [...menuSource.matchAll(/\['([^']+)',\s*'([^']+)'/g)]
    .map(([, slug, label]) => [slug, label]);
  assert.deepEqual(filterAdminMenuItems(menuEntries, { permissions: [] }), []);
  assert.deepEqual(
    filterAdminMenuItems(menuEntries, { permissions: ['*'] }).map(([slug]) => slug),
    menuEntries.map(([slug]) => slug),
  );
  for (const [slug] of menuEntries) {
    const requiredPermission = adminPermissionForSlug(slug);
    assert.equal(
      filterAdminMenuItems(menuEntries, { permissions: [requiredPermission] })
        .some(([visibleSlug]) => visibleSlug === slug),
      true,
      `${slug} should be visible when ${requiredPermission} is assigned`,
    );
  }
  assert.equal(hasAdminPermission({ role: 'admin', permissions: ['notifications.manage'] }, 'notifications.view'), true);
  assert.equal(firstAuthorizedAdminSlug({ permissions: ['users.view'] }, ['overview', 'users', 'roles']), 'users');
  assert.equal(firstAuthorizedAdminSlug({ permissions: ['notifications.view'] }, ['overview', 'notifications']), 'notifications');
  assert.equal(firstAuthorizedAdminSlug({ permissions: [] }, ['overview', 'users']), null);
  assert.match(appSource, /canViewAdminNotifications = role !== 'admin' \|\| hasAdminPermission\(user, 'notifications.view'\)/);
  assert.match(appSource, /requestedAdminSlug === 'overview'[\s\S]*firstAuthorizedAdminSlug/);
});

test('permission-denied admin routes explain the missing permission without bypassing RBAC', () => {
  assert.match(appSource, /<AccessDeniedPage onNavigate=\{navigatePublic\} adminPermissionRequired \/>/);
  assert.equal(
    translate('adminPermissionDeniedCopy', 'en'),
    'Your administrator account is signed in, but it does not have permission for this section. Ask a Super Administrator to grant the required access.',
  );
  assert.notEqual(translate('adminPermissionDeniedCopy', 'am'), translate('adminPermissionDeniedCopy', 'en'));
});