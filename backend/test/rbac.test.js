import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ROLE_PERMISSION_MATRIX,
  normalizePermissionKeys,
  hasPermission,
  getRolePermissionPolicy,
  getMainRoleName,
  getAdminRequestPermission,
  isCriticalPermission,
  getSystemLockState,
  getModuleLockState,
} from '../src/lib/rbac.js';
import { buildRoleRedirect } from '../src/lib/authFlow.js';
import {
  requirePlatformRole,
  requirePlatformRoleOrProviderCapability,
  requireProviderCapability,
} from '../src/middleware/requirePlatformUser.js';

test('role permission matrix exposes only the three canonical main roles', () => {
  assert.ok(ROLE_PERMISSION_MATRIX.admin.includes('admin:*'));
  assert.deepEqual(Object.keys(ROLE_PERMISSION_MATRIX).sort(), ['admin', 'customer', 'provider']);
  assert.ok(ROLE_PERMISSION_MATRIX.provider.includes('events.manage_own'));
  assert.ok(ROLE_PERMISSION_MATRIX.provider.includes('services.manage_own'));
  assert.ok(ROLE_PERMISSION_MATRIX.provider.includes('bookings.accept_own'));
  assert.ok(ROLE_PERMISSION_MATRIX.provider.includes('quotes.manage_own'));
  assert.equal(ROLE_PERMISSION_MATRIX.provider.includes('admin:*'), false);
  assert.ok(ROLE_PERMISSION_MATRIX.customer.includes('bookings.view_own'));
  assert.ok(ROLE_PERMISSION_MATRIX.provider.includes('posts.manage_own'));
  assert.equal(ROLE_PERMISSION_MATRIX.customer.includes('posts.manage_own'), false);
});

test('permission checks honor wildcard and nested permissions', () => {
  assert.equal(hasPermission(['admin:*'], 'users.view'), true);
  assert.equal(hasPermission(['events.manage_own', 'bookings.view_own'], 'events.manage_own'), true);
  assert.equal(hasPermission(['events.manage_own'], 'events.view_own'), false);
  assert.equal(hasPermission(['system:*'], 'system.modules.manage'), true);
  assert.equal(hasPermission(['posts.approve'], 'posts.publish'), true);
});

test('homepage content publication uses the dedicated publish permission', () => {
  assert.equal(getAdminRequestPermission({
    originalUrl: '/api/admin/homepage-content/12/status',
    method: 'PATCH',
  }), 'posts.publish');
});

test('financial report and transfer routes require scoped payment permissions', () => {
  assert.equal(getAdminRequestPermission({
    originalUrl: '/api/admin/financial/overview',
    method: 'GET',
  }), 'payments.reports');
  assert.equal(getAdminRequestPermission({
    originalUrl: '/api/bank-transfers',
    method: 'POST',
  }), 'payments.manage');
  assert.equal(getAdminRequestPermission({
    originalUrl: '/api/bank-transfers/14/decision',
    method: 'PATCH',
  }), 'payments.process');
  assert.equal(getAdminRequestPermission({
    originalUrl: '/api/bank-transfers/export',
    method: 'GET',
  }), 'payments.export');
});

test('permission normalization removes duplicates and empty values', () => {
  const result = normalizePermissionKeys([' users.view ', 'users.view', '', 'bookings.create']);
  assert.deepEqual(result, ['users.view', 'bookings.create']);
});

test('unknown role names cannot resolve inherited object properties as permissions', () => {
  assert.deepEqual(getRolePermissionPolicy('constructor'), []);
  assert.deepEqual(getRolePermissionPolicy('__proto__'), []);
});

test('legacy provider names map to the unified provider permission policy', () => {
  assert.equal(getMainRoleName('Super Administrator'), 'admin');
  assert.equal(getMainRoleName('super_admin'), 'admin');
  assert.equal(getMainRoleName('administrator'), 'admin');
  assert.equal(getMainRoleName('Event Organizer'), 'provider');
  assert.equal(getMainRoleName('vendor'), 'provider');
  assert.equal(getMainRoleName('customer'), 'customer');
  assert.equal(getMainRoleName('visitor'), 'customer');
  assert.equal(getMainRoleName('unrecognized'), null);
  for (const role of ['organizer', 'event organizer', 'vendor', 'provider']) {
    assert.equal(getRolePermissionPolicy(role).includes('events.manage_own'), true);
    assert.equal(getRolePermissionPolicy(role).includes('services.manage_own'), true);
  }
});

test('login redirects to the canonical dashboard for each main role', () => {
  assert.equal(buildRoleRedirect('administrator'), '/admin/dashboard');
  assert.equal(buildRoleRedirect('Super Administrator'), '/admin/dashboard');
  assert.equal(buildRoleRedirect('super_admin'), '/admin/dashboard');
  assert.equal(buildRoleRedirect('organizer'), '/provider/dashboard');
  assert.equal(buildRoleRedirect('vendor'), '/provider/dashboard');
  assert.equal(buildRoleRedirect('customer'), '/customer/dashboard');
});

test('provider route authorization accepts mapped Provider identities but not customers', async () => {
  const providerMiddleware = requirePlatformRole('provider');
  for (const role of ['organizer', 'vendor']) {
    let nextCalled = false;
    await providerMiddleware({
      cookies: { platform_session: 'session' },
      platformUser: { id: 8, role, email_verified: true },
    }, {
      headersSent: false,
      status() { return this; },
      json() { throw new Error('Legacy provider role was denied.'); },
    }, () => { nextCalled = true; });
    assert.equal(nextCalled, true, `${role} should map to provider`);
  }

  let deniedStatus;
  await providerMiddleware({
    cookies: { platform_session: 'session' },
    platformUser: { id: 9, role: 'customer', email_verified: true },
  }, {
    headersSent: false,
    status(code) { deniedStatus = code; return this; },
    json() {},
  }, () => {
    throw new Error('Customer must not enter the provider API.');
  });
  assert.equal(deniedStatus, 403);
});

test('Customer-only role middleware rejects Providers and unauthenticated users', async () => {
  const customerMiddleware = requirePlatformRole('customer');

  let deniedStatus;
  await customerMiddleware({
    cookies: { platform_session: 'provider-session' },
    platformUser: { id: 8, role: 'provider', is_organizer: true, email_verified: true },
  }, {
    headersSent: false,
    status(code) { deniedStatus = code; return this; },
    json() {},
  }, () => {
    throw new Error('Provider must not enter a customer-only route.');
  });
  assert.equal(deniedStatus, 403);

  deniedStatus = undefined;
  await customerMiddleware({
    cookies: {},
  }, {
    headersSent: false,
    status(code) { deniedStatus = code; return this; },
    json() {},
  }, () => {
    throw new Error('Unauthenticated customer route must be rejected.');
  });
  assert.equal(deniedStatus, 401);
});

test('provider capability guards preserve feature access without treating legacy names as roles', async () => {
  const serviceMiddleware = requireProviderCapability('services');
  const eventMiddleware = requireProviderCapability('events');
  for (const isVendor of [false, true]) {
    let nextCalled = false;
    let status;
    await serviceMiddleware({
      cookies: { platform_session: 'session' },
      platformUser: { id: 8, role: 'provider', is_vendor: isVendor, email_verified: true },
    }, {
      headersSent: false,
      status(code) { status = code; return this; },
      json() {},
    }, () => { nextCalled = true; });
    assert.equal(nextCalled, isVendor);
    if (!isVendor) assert.equal(status, 403);
  }

  for (const isOrganizer of [false, true]) {
    let nextCalled = false;
    let status;
    await eventMiddleware({
      cookies: { platform_session: 'session' },
      platformUser: { id: 8, role: 'provider', is_organizer: isOrganizer, email_verified: true },
    }, {
      headersSent: false,
      status(code) { status = code; return this; },
      json() {},
    }, () => { nextCalled = true; });
    assert.equal(nextCalled, isOrganizer);
    if (!isOrganizer) assert.equal(status, 403);
  }

  assert.throws(() => requireProviderCapability('organizer'), TypeError);
  const customerOrEventProvider = requirePlatformRoleOrProviderCapability('customer', 'events');
  for (const [platformUser, expected] of [
    [{ id: 9, role: 'customer', email_verified: true }, true],
    [{ id: 8, role: 'provider', is_organizer: true, email_verified: true }, true],
    [{ id: 7, role: 'provider', is_vendor: true, email_verified: true }, false],
  ]) {
    let nextCalled = false;
    let status;
    await customerOrEventProvider({
      cookies: { platform_session: 'session' },
      platformUser,
    }, {
      headersSent: false,
      status(code) { status = code; return this; },
      json() {},
    }, () => { nextCalled = true; });
    assert.equal(nextCalled, expected);
    if (!expected) assert.equal(status, 403);
  }
});

test('refund and export permissions are protected from platform-role assignment', () => {
  assert.equal(isCriticalPermission('payments.refund'), true);
  assert.equal(isCriticalPermission('bookings.export'), true);
  assert.equal(isCriticalPermission('events.create'), false);
});

test('system lock and module lock helpers resolve the lock state', () => {
  const system = getSystemLockState({ platform_status: 'locked', maintenance_mode: true });
  assert.equal(system.locked, true);
  assert.equal(system.reason, 'Platform maintenance');
  assert.deepEqual(getModuleLockState({ users: true }, 'users'), { locked: true, reason: 'Module locked by administrator' });
  assert.deepEqual(getModuleLockState({}, 'users'), { locked: false, reason: null });
});
