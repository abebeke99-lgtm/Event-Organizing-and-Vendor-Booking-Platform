import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getAdminRoutesWithoutPermissionPolicies,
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
    ['GET', '/api/admin/loyalty-programs', 'loyalty.view'],
    ['POST', '/api/admin/loyalty-programs', 'loyalty.create'],
    ['PATCH', '/api/admin/loyalty-programs/8', 'loyalty.edit'],
    ['GET', '/api/admin/loyalty-customers', 'loyalty.view'],
    ['GET', '/api/admin/loyalty-customers/8/transactions', 'loyalty.view'],
    ['POST', '/api/admin/loyalty-customers/8/adjustments', 'loyalty.adjust'],
    ['POST', '/api/admin/users/8/resend-invite', 'users.edit'],
    ['POST', '/api/admin/users/8/password-reset', 'users.edit'],
    ['GET', '/api/admin/settings', 'settings.view'],
    ['GET', '/api/admin/backups/status', 'system.backups.manage'],
    ['GET', '/api/admin/backups?page=1&pageSize=20', 'system.backups.manage'],
    ['POST', '/api/admin/backups', 'system.backups.manage'],
    ['POST', '/api/admin/backups/12/verify', 'system.backups.manage'],
    ['DELETE', '/api/admin/backups/12', 'system.backups.manage'],
    ['PUT', '/api/admin/backups/settings', 'system.backups.manage'],
    ['GET', '/api/admin/backups/12/download-url', 'system.backups.manage'],
    ['GET', '/api/users/me/avatar', 'profile.view'],
    ['POST', '/api/users/me/avatar', 'profile.edit'],
    ['GET', '/api/admin/notifications', 'notifications.view'],
    ['GET', '/api/admin/notifications/management', 'notifications.view'],
    ['GET', '/api/admin/notifications/recipients?q=alex', 'notifications.manage'],
    ['GET', '/api/admin/notifications/campaigns/12', 'notifications.manage'],
    ['POST', '/api/admin/notifications/campaigns', 'notifications.manage'],
    ['PATCH', '/api/admin/notifications/campaigns/12', 'notifications.manage'],
    ['DELETE', '/api/admin/notifications/campaigns/12', 'notifications.manage'],
    ['POST', '/api/admin/notifications/bulk', 'notifications.manage'],
    ['GET', '/api/admin/complaints', 'contact.view'],
    ['PATCH', '/api/admin/complaints/8', 'contact.manage'],
    ['GET', '/api/admin/reviews', 'reviews.view'],
    ['PATCH', '/api/admin/reviews/8/moderation', 'reviews.moderate'],
    ['GET', '/api/admin/content-categories', 'posts.view'],
    ['POST', '/api/admin/content-categories', 'posts.create'],
    ['PATCH', '/api/admin/content-categories/8', 'posts.edit'],
    ['PATCH', '/api/admin/content-categories/8/status', 'posts.edit'],
    ['DELETE', '/api/admin/content-categories/8', 'posts.delete'],
    ['GET', '/api/admin/content-management', 'posts.view'],
    ['GET', '/api/admin/content-management/overview', 'posts.view'],
    ['GET', '/api/admin/vendor-verification', 'vendors.approve'],
    ['GET', '/api/admin/services?page=1&pageSize=10', 'services.view'],
    ['GET', '/api/admin/services/options', 'services.view'],
    ['GET', '/api/admin/services/8', 'services.view'],
    ['GET', '/api/admin/services/8/media/4', 'services.view'],
    ['POST', '/api/admin/services', 'services.create'],
    ['PATCH', '/api/admin/services/8', 'services.edit'],
    ['PUT', '/api/admin/services/8/image', 'services.edit'],
    ['DELETE', '/api/admin/services/8', 'services.delete'],
    ['POST', '/api/admin/services/8/approve', 'services.approve'],
    ['POST', '/api/admin/services/8/reconsider', 'services.approve'],
    ['POST', '/api/admin/services/8/reject', 'services.reject'],
    ['PATCH', '/api/admin/services/8/featured', 'services.publish'],
    ['GET', '/api/admin/categories', 'categories.view'],
    ['GET', '/api/admin/categories/8/image', 'categories.view'],
    ['GET', '/api/admin/categories/8/history', 'categories.view'],
    ['POST', '/api/admin/categories', 'categories.create'],
    ['PATCH', '/api/admin/categories/8/status', 'categories.edit'],
    ['PATCH', '/api/admin/categories/8', 'categories.edit'],
    ['PUT', '/api/admin/categories/8/image', 'categories.edit'],
    ['DELETE', '/api/admin/categories/8/image', 'categories.edit'],
    ['DELETE', '/api/admin/categories/8', 'categories.delete'],
    ['GET', '/api/admin/service-categories', 'categories.view'],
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

test('admin route coverage check detects only routes without a policy', () => {
  const missing = getAdminRoutesWithoutPermissionPolicies([
    {
      mountPath: '/api/admin',
      router: {
        stack: [
          { route: { path: '/services/:id', methods: { get: true } } },
          { route: { path: '/unmapped/:id', methods: { get: true } } },
          {
            regexp: { source: '^\\/services\\/?(?=\\/|$)' },
            keys: [],
            handle: { stack: [{ route: { path: '/options', methods: { get: true } } }] },
          },
        ],
      },
    },
  ]);
  assert.deepEqual(missing, [{ method: 'GET', path: '/api/admin/unmapped/:id' }]);
});

test('unmapped administrator paths fail closed and denied permissions return 403', () => {
  assert.equal(getAdminRequestPermission({ method: 'GET', originalUrl: '/api/admin/unknown' }), null);

  const missingPolicyResponse = {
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
    originalUrl: '/api/admin/unknown',
    admin: { is_super_admin: false, permissions: ['admin:*'] },
    permissions: ['admin:*'],
  }, missingPolicyResponse, () => {
    assert.fail('An unmapped route must not be authorized by a wildcard permission.');
  });
  assert.equal(missingPolicyResponse.statusCode, 403);
  assert.deepEqual(missingPolicyResponse.body, {
    message: process.env.NODE_ENV === 'production'
      ? 'Access denied.'
      : 'Access denied. No permission policy is configured for this endpoint.',
    requiredPermission: null,
  });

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
  assert.deepEqual(response.body, { message: 'Access denied.', requiredPermission: 'roles.view' });
  assert.equal(nextCalled, false);
});
