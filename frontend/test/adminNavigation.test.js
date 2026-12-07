import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { translate } from '../src/language.js';
import {
  ADMIN_UNAVAILABLE_SLUGS,
  ADMIN_DASHBOARD_SLUGS,
  adminPathForSlug,
  adminPermissionForSlug,
  adminSlugFromPath,
  legacyRoleManagementTabForPath,
  firstAuthorizedAdminSlug,
  filterAdminMenuItems,
  hasAdminPermission,
} from '../src/adminNavigation.js';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const overviewSource = await readFile(new URL('../src/AdminDashboardOverview.jsx', import.meta.url), 'utf8');
const vendorVerificationSource = await readFile(new URL('../src/AdminVendorVerification.jsx', import.meta.url), 'utf8');
const stylesSource = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const menuSource = appSource.slice(appSource.indexOf('const menuGroups = ['), appSource.indexOf('const adminSectionTabs ='));
const sidebarSource = appSource.slice(appSource.indexOf('function Sidebar('), appSource.indexOf('const DashboardSidebar = Sidebar;'));
const dashboardHeaderSource = appSource.slice(appSource.indexOf('function Navbar('), appSource.indexOf('const DashboardHeader = Navbar;'));

test('administrator sidebar exposes Settings and retains operational navigation', () => {
  const entries = [...menuSource.matchAll(/\['([^']+)',\s*'([^']+)',\s*([A-Za-z]\w*)\]/g)]
    .map(([, slug, label, icon]) => [slug, label, icon]);
  const expectedItems = [
    ['overview', 'nav.admin.groupDashboard', 'LayoutDashboard'],
    ['users', 'nav.admin.groupUserManagement', 'Users'],
    ['roles', 'nav.admin.groupRoleManagement', 'ShieldCheck'],
    ['all-providers', 'nav.admin.groupProviderManagement', 'Store'],
    ['events', 'nav.admin.groupEventManagement', 'CalendarDays'],
    ['categories', 'nav.admin.groupServiceManagement', 'BriefcaseBusiness'],
    ['bookings', 'nav.admin.groupBookingManagement', 'ClipboardList'],
    ['payments', 'nav.admin.groupFinancialManagement', 'WalletCards'],
    ['posts', 'nav.admin.groupContentManagement', 'FileText'],
    ['messages', 'nav.admin.groupCommunication', 'MessagesSquare'],
    ['notifications', 'nav.dashboard.notifications', 'Bell'],
    ['reports', 'nav.admin.groupReports', 'ChartNoAxesCombined'],
    ['settings', 'nav.admin.groupSystemManagement', 'Settings'],
    ['account-settings', 'nav.admin.groupAccount', 'Settings'],
    ['logout', 'nav.dashboard.logout', 'LogOut'],
  ];
  const adminSidebarStart = appSource.lastIndexOf('<DashboardSidebar', appSource.indexOf('className="admin-dashboard-sidebar"'));
  const adminSidebarInvocation = appSource.slice(adminSidebarStart, appSource.indexOf('/>', adminSidebarStart));
  const slugs = entries.map(([slug]) => slug);
  assert.equal(entries.length, 15);
  assert.deepEqual(entries, expectedItems);
  assert.equal(new Set(slugs).size, 15);
  assert.ok(slugs.filter((slug) => slug !== 'logout').every((slug) => ADMIN_DASHBOARD_SLUGS.includes(slug)));
  assert.match(menuSource, /id: 'admin-main-menu',\s+label: '',\s+items:/);
  assert.match(adminSidebarInvocation, /\bflat\b/);
  assert.doesNotMatch(menuSource, /ChevronDown|undefined,\s*true|accountSettings|adminProfile/);
  assert.match(sidebarSource, /const isFlat = flat \|\| groups\.length === 1 && !groups\[0\]\.label;/);
  assert.match(sidebarSource, /const activeSidebarPage = adminUser \? adminSidebarParentByRoute\[activePage\] \|\| activePage : activePage;/);
  assert.match(sidebarSource, /aria-current=\{isActive \? 'page' : undefined\}/);
  assert.match(sidebarSource, /isFlat\s*\?\s*<div className="sidebar-group-items">\{renderItems\(groups\.flatMap\(\(group\) => group\.items\)\)\}<\/div>/);
  assert.match(sidebarSource, /if \(unavailable\) return/);
  assert.equal(translate('nav.admin.groupDashboard', 'en'), 'Dashboard');
  assert.equal(translate('nav.admin.groupAccount', 'en'), 'Settings');
  assert.equal(translate('nav.admin.groupProviderManagement', 'en'), 'Provider Management');
  assert.equal(translate('nav.dashboard.notifications', 'en'), 'Notifications');
  assert.match(menuSource, /\['messages', 'nav\.admin\.groupCommunication', MessagesSquare\]/);
  assert.doesNotMatch(appSource, /id: 'communication',\s+label: 'nav\.admin\.groupCommunication'/);
  assert.match(appSource, /if \(items\.length < 2\) return null;/);
  assert.notEqual(translate('nav.admin.groupDashboard', 'am'), 'Dashboard');
  assert.doesNotMatch(appSource, /className="dashboard-brand" href="\/"/);
  assert.doesNotMatch(overviewSource, /className="live-dot"/);
  assert.doesNotMatch(sidebarSource, /admin-sidebar-account|admin-sidebar-profile|admin-sidebar-logout/);
  assert.doesNotMatch(sidebarSource, /sidebar-collapse-toggle|\bonToggle\b/);
  assert.doesNotMatch(stylesSource, /sidebar-collapse-toggle/);
  assert.equal((dashboardHeaderSource.match(/className="icon-button dashboard-sidebar-toggle"/g) || []).length, 1);
  assert.match(dashboardHeaderSource, /onClick=\{onToggleSidebar\}/);
  assert.match(dashboardHeaderSource, /aria-expanded=\{sidebarExpanded\}/);
  assert.match(dashboardHeaderSource, /aria-label=\{translate\(sidebarExpanded \? 'nav\.admin\.collapseSidebar' : 'nav\.admin\.expandSidebar', language\)\}/);
  assert.match(appSource, /onNavigate\(id\)/);
  assert.match(sidebarSource, /aria-current=\{isActive \? 'page' : undefined\}/);
  assert.match(adminSidebarInvocation, /onNavigate=\{navigate\}/);
  for (const slug of slugs.filter((item) => item !== 'logout')) {
    assert.equal(adminSlugFromPath(adminPathForSlug(slug)), slug === 'categories' ? 'services' : slug);
  }
});

test('administrator Communication navigation has no redundant section tab', () => {
  assert.match(menuSource, /\['messages', 'nav\.admin\.groupCommunication', MessagesSquare\]/);
  assert.doesNotMatch(menuSource, /\['notifications', 'nav\.admin\.groupCommunication'/);
  assert.doesNotMatch(appSource, /id: 'communication',\s+label: 'nav\.admin\.groupCommunication'/);
  assert.doesNotMatch(appSource, /communication-section-tabs/);
});

test('administrator flat-menu destinations remain filtered by RBAC permissions', () => {
  const entries = [...menuSource.matchAll(/\['([^']+)',\s*'([^']+)'/g)]
    .map(([, slug, label]) => [slug, label]);
  const fullAdmin = {
    role: 'administrator',
    permissions: [
      'dashboard.view', 'users.view', 'posts.view', 'vendors.view', 'vendors.approve',
      'categories.view', 'events.view', 'bookings.view', 'payments.view', 'reports.view',
      'notifications.view', 'contact.view', 'system.settings.manage', 'audit_logs.view',
      'profile.view', 'profile.edit', 'reviews.view', 'roles.view', 'users.manage', 'loyalty.view',
    ],
  };
  const limitedAdmin = { role: 'administrator', permissions: ['dashboard.view', 'posts.view'] };
  const adminItems = filterAdminMenuItems(entries, fullAdmin);
  const limitedItems = filterAdminMenuItems(entries, limitedAdmin);

  assert.equal(adminItems.length, 15);
  assert.deepEqual(limitedItems.map(([slug]) => slug), [
    'overview', 'posts', 'logout',
  ]);
  assert.ok(limitedItems.length < adminItems.length);
});

test('all administrator dashboard destinations round-trip through their routes', () => {
  for (const slug of ADMIN_DASHBOARD_SLUGS) {
    assert.equal(adminSlugFromPath(adminPathForSlug(slug)), slug === 'categories' ? 'services' : slug);
  }
});

test('service management is an available admin destination and categories stay inside its page', () => {
  assert.equal(ADMIN_DASHBOARD_SLUGS.includes('services'), true);
  assert.equal(ADMIN_UNAVAILABLE_SLUGS.includes('services'), false);
  assert.equal(adminPermissionForSlug('services'), 'services.view');
  assert.equal(adminPathForSlug('services'), '/admin/services');
  assert.equal(adminSlugFromPath('/admin/services'), 'services');
  assert.equal(adminPathForSlug('categories'), '/admin/services?tab=categories');
  assert.equal(adminSlugFromPath('/admin/categories'), 'services');
});

test('role management stays accessible while Access Control remains only a legacy route', () => {
  assert.match(menuSource, /\['roles', 'nav\.admin\.groupRoleManagement', ShieldCheck\]/);
  assert.doesNotMatch(menuSource, /\['access-control',/);
  for (const slug of ['roles', 'access-control']) {
    assert.equal(adminPermissionForSlug(slug), 'roles.view');
    assert.equal(adminSlugFromPath(adminPathForSlug(slug)), slug);
  }
  assert.equal(adminPathForSlug('role-permissions'), '/admin/roles?tab=permissions');
  assert.equal(adminPathForSlug('permission-groups'), '/admin/roles?tab=groups');
  assert.equal(adminPathForSlug('assign-roles'), '/admin/roles?tab=assign');
  assert.equal(legacyRoleManagementTabForPath('/admin/role-permissions'), 'permissions');
  assert.equal(legacyRoleManagementTabForPath('/admin/permission-groups'), 'groups');
  assert.equal(legacyRoleManagementTabForPath('/admin/assign-roles'), 'assign');
  assert.equal(legacyRoleManagementTabForPath('/admin/roles/permissions'), 'permissions');
  assert.equal(legacyRoleManagementTabForPath('/admin/roles/groups'), 'groups');
  assert.equal(legacyRoleManagementTabForPath('/admin/roles/assign'), 'assign');
  assert.equal(adminSlugFromPath('/admin/role-permissions'), 'roles');
  assert.equal(adminSlugFromPath('/admin/roles/permissions'), 'roles');
  assert.equal(legacyRoleManagementTabForPath('/admin/access-control'), null);
  assert.equal(adminPathForSlug('access-control'), '/admin/access-control');
  assert.equal(translate('nav.admin.groupRoleManagement', 'en'), 'Role & Permission Management');
  assert.equal(translate('nav.dashboard.logout', 'en'), 'Logout');
});

test('provider management retains its operational routes without account-management pages', () => {
  assert.equal(adminPathForSlug('vendors'), '/admin/vendors');
  assert.equal(adminSlugFromPath('/admin/vendors'), 'vendors');
  for (const retainedSlug of ['users', 'customers', 'providers', 'roles', 'access-control', 'all-providers']) {
    assert.equal(ADMIN_DASHBOARD_SLUGS.includes(retainedSlug), true);
  }
  for (const movedSlug of ['role-permissions', 'permission-groups', 'assign-roles']) {
    assert.equal(ADMIN_DASHBOARD_SLUGS.includes(movedSlug), false);
  }
  assert.doesNotMatch(menuSource, /nav\.admin\.(allUsers|customers|providers|userRolesPermissions|allProviders)/);
  assert.equal(adminPathForSlug('pending-events'), '/admin/pending-events');
  assert.equal(adminPathForSlug('booking-disputes'), '/admin/booking-disputes');
  assert.equal(adminPathForSlug('system-analytics'), '/admin/overview');
  assert.equal(adminPathForSlug('provider-performance'), '/admin/provider-performance');
  assert.equal(adminPathForSlug('services'), '/admin/services');
  assert.equal(adminPathForSlug('about-us-content'), null);
});

test('Settings and Logout remain the final sidebar items', () => {
  assert.match(stylesSource, /\.dashboard-admin-shell \.sidebar nav,[\s\S]*?min-height:0;[\s\S]*?overflow-y:auto;/);
  assert.match(menuSource, /\['account-settings', 'nav\.admin\.groupAccount', Settings\]/);
  const menuSlugs = [...menuSource.matchAll(/\['([^']+)'/g)].map(([, slug]) => slug);
  assert.equal(menuSlugs.at(-2), 'account-settings');
  assert.equal(menuSlugs.at(-1), 'logout');
  assert.equal(adminPathForSlug('profile'), '/admin/profile');
  assert.equal(adminPathForSlug('account-settings'), '/admin/account-settings');
  assert.match(appSource, /slug === 'account-settings' \? <AdminAccountSettings user=\{user\} onUserChange=\{setUser\}\/>/);
  assert.match(appSource, /activePage=\{\['homepage-content', 'hero-images'\]\.includes\(slug\) \? 'posts' : slug\}/);
  assert.match(appSource, /showGlobalSearch=\{\['overview', 'account-settings'\]\.includes\(slug\)\}/);
  assert.equal(adminPathForSlug('logout'), '/admin/logout');
  assert.match(appSource, /onLogout=\{logout\}/);
  assert.doesNotMatch(sidebarSource, /admin-sidebar-account|admin-sidebar-profile|admin-sidebar-logout/);
});

test('administrator renders one sidebar without a duplicate collapsed navigation panel', () => {
  assert.equal((appSource.match(/className="admin-dashboard-sidebar"/g) || []).length, 1);
  assert.doesNotMatch(appSource, /sidebar-flyout|flyoutWhenCollapsed|setFlyout/);
  assert.doesNotMatch(stylesSource, /sidebar-flyout|has-collapsed-flyout/);
  assert.match(stylesSource, /\.dashboard-admin-shell\.sidebar-collapsed \.sidebar-group-items\{display:grid\}/);
});

test('administrator sidebar keeps collapse and mobile behavior without section accordions', () => {
  assert.match(dashboardHeaderSource, /aria-expanded=\{sidebarExpanded\}/);
  const adminSidebarStart = appSource.lastIndexOf('<DashboardSidebar', appSource.indexOf('className="admin-dashboard-sidebar"'));
  const adminSidebarInvocation = appSource.slice(adminSidebarStart, appSource.indexOf('/>', adminSidebarStart));
  assert.match(adminSidebarInvocation, /\bflat\b/);
  assert.match(sidebarSource, /isFlat\s*\?\s*<div className="sidebar-group-items">\{renderItems\(groups\.flatMap\(\(group\) => group\.items\)\)\}<\/div>/);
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

test('administrator overview links to provider review without duplicating the application list', () => {
  assert.match(overviewSource, /Pending provider verifications/);
  assert.match(overviewSource, /onNavigate\('verification-requests'\)/);
  assert.doesNotMatch(overviewSource, /AdminVendorVerification/);
  assert.match(vendorVerificationSource, /aria-label="Provider applications awaiting approval"/);
  assert.match(vendorVerificationSource, /status: applicationStatus/);
  assert.match(vendorVerificationSource, /application\.verification_status === 'pending' \? 'under_review' : 'verified'/);
  assert.match(vendorVerificationSource, /aria-labelledby="av-action-title"/);
  assert.match(vendorVerificationSource, /await apiClient\.patch\(`\/admin\/vendor-verification\/\$\{selectedId\}\/status`/);
});

test('administrator menu and direct routes require the matching database permission', () => {
  const menu = [
    ['overview', 'Dashboard'],
    ['vendors', 'Provider management'],
    ['logout', 'Logout'],
  ];
  const user = { permissions: ['dashboard.view', 'vendors.view'] };
  assert.deepEqual(filterAdminMenuItems(menu, user).map(([slug]) => slug), ['overview', 'vendors', 'logout']);
  assert.equal(adminPermissionForSlug('vendors'), 'vendors.view');
  assert.equal(adminPermissionForSlug('categories'), 'categories.view');
  assert.equal(adminPermissionForSlug('loyalty'), 'loyalty.view');
  assert.equal(adminPathForSlug('loyalty'), '/admin/loyalty');
  assert.equal(hasAdminPermission({ permissions: ['loyalty.view'] }, 'loyalty.view'), true);
  assert.equal(adminPermissionForSlug('reviews'), 'reviews.view');
  assert.equal(hasAdminPermission({ permissions: ['events.view'] }, 'categories.view'), true);
  assert.equal(hasAdminPermission({ permissions: ['posts.view'] }, 'reviews.view'), true);
  assert.equal(hasAdminPermission({ permissions: ['vendors.verify'] }, 'vendors.approve'), true);
  assert.equal(hasAdminPermission(user, 'payments.view'), false);
  assert.equal(new Set(ADMIN_DASHBOARD_SLUGS).size, ADMIN_DASHBOARD_SLUGS.length);
  assert.equal(adminPermissionForSlug('overview'), 'dashboard.view');
  assert.equal(hasAdminPermission({ role: 'admin', permissions: [] }, 'dashboard.view'), false);
  assert.equal(hasAdminPermission({ role: 'admin', permissions: ['dashboard.view'] }, 'dashboard.view'), true);
  assert.equal(hasAdminPermission({ role: 'admin', permissions: ['admin.*'] }, 'dashboard.view'), true);
  assert.equal(hasAdminPermission({ role: 'admin', permissions: ['*'] }, 'dashboard.view'), true);
  const menuEntries = [...menuSource.matchAll(/\['([^']+)',\s*'([^']+)'/g)]
    .map(([, slug, label]) => [slug, label]);
  assert.deepEqual(filterAdminMenuItems(menuEntries, { permissions: [] }), [
    ['logout', 'nav.dashboard.logout'],
  ]);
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
  assert.equal(firstAuthorizedAdminSlug({ permissions: ['vendors.view'] }, ['overview', 'vendors']), 'vendors');
  assert.equal(firstAuthorizedAdminSlug({ permissions: ['notifications.view'] }, ['overview', 'notifications']), 'notifications');
  assert.equal(adminPathForSlug('account-settings'), '/admin/account-settings');
  assert.equal(adminSlugFromPath('/admin/account-settings'), 'account-settings');
  assert.equal(firstAuthorizedAdminSlug({ permissions: [] }, ['overview', 'users']), null);
  assert.match(appSource, /canViewAdminNotifications = role !== 'admin' \|\| hasAdminPermission\(user, 'notifications.view'\)/);
  assert.match(appSource, /slug === 'notifications' \? <AdminNotifications canManage=\{hasAdminPermission\(user, 'notifications\.manage'\)\}\/>/);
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