import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const menuSource = appSource.slice(appSource.indexOf('const menuGroups = ['), appSource.indexOf('const adminSectionTabs ='));
const adminSectionsSource = appSource.slice(
  appSource.indexOf('const adminSectionTabs ='),
  appSource.indexOf('const menu ='),
);
const overviewSource = await readFile(
  new URL('../src/AdminDashboardOverview.jsx', import.meta.url),
  'utf8',
);
const verificationSource = await readFile(
  new URL('../src/AdminVendorVerification.jsx', import.meta.url),
  'utf8',
);
const roleManagementSource = await readFile(
  new URL('../src/AdminRoleManagement.jsx', import.meta.url),
  'utf8',
);
const legacyAdminMenuSource = await readFile(
  new URL('../src/components/dashboard/admin/AdminMenuItems.jsx', import.meta.url),
  'utf8',
);
const legacyAdminPageSource = await readFile(
  new URL('../src/components/dashboard/admin/AdminDashboardPage.jsx', import.meta.url),
  'utf8',
);

test('administrator navigation hides loyalty and payment subsection links', () => {
  assert.doesNotMatch(menuSource, /\['loyalty', 'nav\.admin\.loyaltyPrograms'/);
  assert.match(menuSource, /\['payments', 'nav\.admin\.groupFinancialManagement'/);
  assert.doesNotMatch(adminSectionsSource, /nav\.admin\.(allPayments|transactions|refundManagement)/);
});

test('administrator navigation separates user and role management into permission-gated sections', () => {
  assert.match(appSource, /function AdminSectionNavigation\(\{ activeSlug, onNavigate, user, language \}\)/);
  assert.match(appSource, /<AdminSectionNavigation activeSlug=\{slug\} onNavigate=\{navigate\} user=\{user\} language=\{language\}\/>/);
  assert.match(appSource, /section\.id === 'providers'/);
  assert.match(appSource, /filterAdminMenuItems\(section\.items, user\)/);
  assert.match(appSource, /\['users', 'nav\.admin\.groupUserManagement', Users\]/);
  assert.match(appSource, /\['roles', 'nav\.admin\.groupRoleManagement', ShieldCheck\]/);
  assert.doesNotMatch(menuSource, /\['access-control', 'nav\.admin\.accessControl'\]/);
  assert.doesNotMatch(appSource, /hasRoleSubmenu|admin-role-submenu/);
  assert.doesNotMatch(appSource, /\['role-permissions', 'nav\.admin\.rolePermissions'\]/);
  assert.doesNotMatch(appSource, /\['permission-groups', 'nav\.admin\.permissionGroups'\]/);
  assert.doesNotMatch(appSource, /\['assign-roles', 'nav\.admin\.assignRoles'\]/);
  assert.match(appSource, /legacyRoleManagementTabForPath\(routePath\)/);
  assert.doesNotMatch(appSource, /\['logout', 'nav\.dashboard\.logout', LogOut\]/);
  const sectionsStart = appSource.indexOf('const adminSectionTabs =');
  const userSectionStart = appSource.indexOf("id: 'users',", sectionsStart);
  const providerSectionStart = appSource.indexOf("id: 'providers',", userSectionStart);
  assert.doesNotMatch(appSource.slice(userSectionStart, providerSectionStart), /'roles'/);
  assert.match(appSource, /AdminUserManagement/);
  assert.match(appSource, /AdminRoleManagement/);
  assert.doesNotMatch(legacyAdminMenuSource, /id: '(users|roles|customers|providers|all-providers)'/);
  assert.doesNotMatch(legacyAdminPageSource, /AdminUsersList|users:/);
  assert.match(appSource, /aria-label=\{translate\(section\.label, language\)\}/);
  assert.match(appSource, /\['all-providers', 'nav\.admin\.allProviders'\]/);
});

test('role management summaries and edits use database-backed APIs with protected administrator grants', () => {
  assert.match(roleManagementSource, /apiClient\.get\('\/admin\/roles'/);
  assert.match(roleManagementSource, /apiClient\.get\('\/admin\/permissions'/);
  assert.match(roleManagementSource, /user_count/);
  assert.match(roleManagementSource, /permission_count/);
  assert.match(roleManagementSource, /ROLE_CATEGORIES = \[/);
  assert.match(roleManagementSource, /Dashboard Permissions/);
  assert.match(roleManagementSource, /System Settings Permissions/);
  assert.match(roleManagementSource, /apiClient\.patch\(`\/admin\/roles\/\$\{selectedMatrixRole\.id\}\/permissions`/);
  assert.match(roleManagementSource, /window\.confirm\(`Save permission changes/);
  assert.match(roleManagementSource, /roleKind\(role\) === 'admin'/);
});

test('role-management views are query-synced tabs and only the active view fetches its data', () => {
  for (const tab of ['roles', 'permissions', 'groups', 'assign']) {
    assert.match(roleManagementSource, new RegExp(`id: '${tab}'`));
  }
  assert.match(roleManagementSource, /role="tablist"/);
  assert.match(roleManagementSource, /role="tab"/);
  assert.match(roleManagementSource, /aria-selected=\{activeTab === tab\.id\}/);
  assert.match(roleManagementSource, /current\.set\('tab', nextTab\)/);
  assert.match(roleManagementSource, /activeTab !== 'roles' \|\| activeView === 'access-control'/);
  assert.match(roleManagementSource, /activeTab === 'assign' && activeView !== 'access-control' && canAssign/);
  assert.match(roleManagementSource, /activeTab !== 'permissions' \|\| activeView === 'access-control'/);
  assert.match(roleManagementSource, /navigateToTab\('permissions', role\.id\)/);
  assert.match(roleManagementSource, /navigateToTab\('assign', role\.id\)/);
});

test('provider approvals use the monitoring link without a duplicate application list', () => {
  assert.match(overviewSource, /Pending provider verifications/);
  assert.match(overviewSource, /onNavigate\('verification-requests'\)/);
  assert.match(overviewSource, /hasAdminPermission\(adminUser, 'vendors\.approve'\)/);
  assert.doesNotMatch(overviewSource, /AdminVendorVerification/);
  assert.doesNotMatch(overviewSource, /admin-dashboard-approvals/);
  assert.match(verificationSource, /application\.verification_status === 'pending' \? 'under_review' : 'verified'/);
  assert.match(verificationSource, /textarea rows="4" minLength="5" maxLength="1000" required/);
});
