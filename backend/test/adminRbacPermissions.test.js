import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getAdminRequestPermission,
  hasPermission,
  requireAdminRequestPermission,
} from '../src/lib/rbac.js';

test('administrator API paths map to the permissions used by their handlers', () => {
  const cases = [
    ['GET', '/api/admin/roles', 'roles.view'],
    ['POST', '/api/admin/roles', 'roles.create'],
    ['PATCH', '/api/admin/roles/8', 'roles.edit'],
    ['PATCH', '/api/admin/roles/8/status', 'roles.edit'],
    ['DELETE', '/api/admin/roles/8', 'roles.delete'],
    ['PATCH', '/api/admin/roles/8/permissions', 'roles.manage'],
    ['POST', '/api/admin/roles/8/users', 'users.manage'],
    ['GET', '/api/admin/bookings', 'bookings.view'],
    ['GET', '/api/admin/bookings/export', 'bookings.export'],
    ['PATCH', '/api/admin/bookings/8/status', 'bookings.manage'],
    ['GET', '/api/admin/settings', 'settings.view'],
    ['GET', '/api/admin/notifications', 'notifications.view'],
    ['GET', '/api/admin/complaints', 'contact.view'],
    ['PATCH', '/api/admin/complaints/8', 'contact.manage'],
    ['GET', '/api/admin/reviews', 'reviews.view'],
    ['PATCH', '/api/admin/reviews/8/moderation', 'reviews.moderate'],
    ['GET', '/api/admin/vendor-verification', 'vendors.approve'],
  ];

  for (const [method, originalUrl, permission] of cases) {
    assert.equal(getAdminRequestPermission({ method, originalUrl }), permission, originalUrl);
  }
});

test('legacy route permissions resolve from the canonical permission matrix', () => {
  assert.equal(hasPermission(['events.create'], 'categories.create'), true);
  assert.equal(hasPermission(['events.delete'], 'categories.delete'), true);
  assert.equal(hasPermission(['posts.view'], 'reviews.view'), true);
  assert.equal(hasPermission(['posts.approve'], 'reviews.moderate'), true);
  assert.equal(hasPermission(['payments.approve'], 'payments.refund'), true);
  assert.equal(hasPermission(['settings.manage'], 'system.settings.manage'), true);
});

test('unmapped administrator paths fail closed and denied permissions return 403', () => {
  assert.equal(getAdminRequestPermission({ method: 'GET', originalUrl: '/api/admin/unknown' }), null);

  let nextCalled = false;
  const response = {
    statusCode: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
  requireAdminRequestPermission({
    method: 'GET',
    originalUrl: '/api/admin/roles',
    admin: { is_super_admin: false, permissions: ['users.view'] },
    permissions: ['users.view'],
  }, response, () => {
    nextCalled = true;
  });
  assert.equal(response.statusCode, 403);
  assert.deepEqual(response.body, { error: 'Access denied.' });
  assert.equal(nextCalled, false);
});
