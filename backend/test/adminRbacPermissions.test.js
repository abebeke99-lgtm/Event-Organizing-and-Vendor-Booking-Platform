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
    ['GET', '/api/admin/rbac/matrix', 'roles.view'],
    ['PATCH', '/api/admin/roles/8', 'roles.edit'],
    ['PATCH', '/api/admin/roles/8/status', 'roles.edit'],
    ['DELETE', '/api/admin/roles/8', 'roles.delete'],
    ['PATCH', '/api/admin/roles/8/permissions', 'roles.manage'],
    ['POST', '/api/admin/roles/8/users', 'users.manage'],
    ['GET', '/api/admin/bookings', 'bookings.view'],
    ['GET', '/api/admin/bookings/export', 'bookings.export'],
    ['PATCH', '/api/admin/bookings/8/status', 'bookings.manage'],
    ['POST', '/api/admin/users/8/resend-invite', 'users.edit'],
    ['POST', '/api/admin/users/8/password-reset', 'users.edit'],
    ['GET', '/api/admin/settings', 'settings.view'],
    ['GET', '/api/users/me/avatar', 'profile.view'],
    ['POST', '/api/users/me/avatar', 'profile.edit'],
    ['GET', '/api/admin/notifications', 'notifications.view'],
    ['GET', '/api/admin/complaints', 'contact.view'],
    ['PATCH', '/api/admin/complaints/8', 'contact.manage'],
    ['GET', '/api/admin/reviews', 'reviews.view'],
    ['PATCH', '/api/admin/reviews/8/moderation', 'reviews.moderate'],
    ['GET', '/api/admin/vendor-verification', 'vendors.approve'],
    ['PATCH', '/api/admin/posts/8/publish', 'posts.publish'],
    ['PATCH', '/api/admin/posts/8/archive', 'posts.publish'],
  ];

  for (const [method, originalUrl, permission] of cases) {
    assert.equal(getAdminRequestPermission({ method, originalUrl }), permission, originalUrl);
  }
});

test('legacy route permissions resolve from the canonical permission matrix', () => {
  assert.equal(hasPermission(['events.create'], 'categories.create'), true);
  assert.equal(hasPermission(['events.delete'], 'categories.delete'), true);
  assert.equal(hasPermission(['messages.view'], 'contact.view'), true);
  assert.equal(hasPermission(['messages.send'], 'contact.manage'), true);
  assert.equal(hasPermission(['content.view'], 'posts.view'), true);
  assert.equal(hasPermission(['content.edit'], 'posts.edit'), true);
  assert.equal(hasPermission(['content.publish'], 'posts.publish'), true);
  assert.equal(hasPermission(['vendors.verify'], 'vendors.approve'), true);
  assert.equal(hasPermission(['system.settings.manage'], 'settings.manage'), true);
  assert.equal(hasPermission(['posts.view'], 'reviews.view'), true);
  assert.equal(hasPermission(['reviews.moderate'], 'reviews.view'), true);
  assert.equal(hasPermission(['notifications.manage'], 'notifications.view'), true);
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
