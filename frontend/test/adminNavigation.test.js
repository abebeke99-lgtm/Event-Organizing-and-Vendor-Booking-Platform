import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  ADMIN_DASHBOARD_SLUGS,
  adminPathForSlug,
  adminPermissionForSlug,
  adminSlugFromPath,
  filterAdminMenuItems,
  hasAdminPermission,
} from '../src/adminNavigation.js';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const overviewSource = await readFile(new URL('../src/AdminDashboardOverview.jsx', import.meta.url), 'utf8');
const menuSource = appSource.slice(appSource.indexOf('const menu = ['), appSource.indexOf('const menuGroups ='));

test('marked administrator sidebar and live-status elements are not rendered', () => {
  for (const label of [
    "'Homepage Content Management'",
    "'Vendor Verification'",
    "'Categories'",
    "'Refund Management'",
    "'Contact Messages'",
  ]) {
    assert.equal(menuSource.includes(label), false, `unexpected hidden navigation label: ${label}`);
  }
  assert.doesNotMatch(appSource, /className="dashboard-brand" href="\/"/);
  assert.doesNotMatch(overviewSource, /className="live-dot"/);
  assert.match(menuSource, /\['roles','Role Management',Shield\]/);
  assert.match(menuSource, /\['bookings','Booking Management',ClipboardList\]/);
});

test('all administrator dashboard destinations round-trip through their routes', () => {
  for (const slug of ADMIN_DASHBOARD_SLUGS) {
    assert.equal(adminSlugFromPath(adminPathForSlug(slug)), slug);
  }
});

test('system settings keeps its own route instead of opening account preferences', () => {
  assert.equal(adminPathForSlug('settings'), '/admin/settings');
  assert.equal(adminSlugFromPath('/admin/settings'), 'settings');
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
  assert.equal(adminPathForSlug('overview'), '/admin');
  assert.equal(adminSlugFromPath('/admin'), 'overview');
  assert.equal(adminSlugFromPath('/admin/not-a-section'), 'overview');
  assert.equal(adminSlugFromPath('/customer/dashboard'), null);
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
  assert.equal(hasAdminPermission(user, adminPermissionForSlug('roles')), true);
  assert.equal(hasAdminPermission(user, adminPermissionForSlug('users')), false);
  assert.equal(new Set(ADMIN_DASHBOARD_SLUGS).size, ADMIN_DASHBOARD_SLUGS.length);
});