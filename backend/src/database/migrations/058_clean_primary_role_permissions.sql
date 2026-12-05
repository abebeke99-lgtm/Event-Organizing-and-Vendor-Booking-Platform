DO $$
DECLARE
  target_role RECORD;
BEGIN
  FOR target_role IN
    SELECT id, name
    FROM roles
    WHERE LOWER(TRIM(name)) IN ('admin', 'administrator', 'provider', 'customer')
      AND is_super_admin = FALSE
  LOOP
    DELETE FROM role_permissions
    WHERE role_id = target_role.id;
  END LOOP;
END $$;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.permission_key IN (
  'dashboard.view', 'dashboard.analytics', 'dashboard.reports', 'dashboard.export',
  'users.view', 'users.create', 'users.edit', 'users.activate', 'users.deactivate',
  'users.assign_role', 'users.manage',
  'roles.view', 'roles.create', 'roles.edit', 'roles.activate', 'roles.deactivate',
  'roles.assign_permissions', 'roles.manage', 'roles.permissions.manage',
  'permissions.view', 'permissions.assign',
  'events.view', 'events.create', 'events.edit', 'events.publish', 'events.unpublish',
  'events.approve', 'events.reject', 'events.manage_all',
  'vendors.view', 'vendors.verify', 'vendors.reject', 'vendors.manage',
  'services.view', 'services.create', 'services.edit', 'services.approve',
  'services.reject', 'services.publish', 'services.manage_own',
  'categories.view', 'categories.create', 'categories.edit', 'categories.delete',
  'bookings.view', 'bookings.create', 'bookings.edit', 'bookings.cancel',
  'bookings.manage_status', 'bookings.view_all', 'bookings.manage', 'bookings.moderate',
  'payments.view', 'payments.process', 'payments.refund', 'payments.manage',
  'payments.export', 'payments.reports',
  'content.view', 'content.create', 'content.edit', 'content.publish', 'content.manage',
  'posts.view', 'posts.create', 'posts.edit', 'posts.delete', 'posts.publish',
  'notifications.view', 'notifications.manage',
  'messages.view', 'messages.send', 'messages.delete',
  'reviews.view', 'reviews.moderate',
  'reports.view', 'reports.generate', 'reports.export',
  'profile.view', 'profile.edit',
  'settings.view', 'settings.edit', 'settings.manage', 'system.settings.manage',
  'audit_logs.view', 'audit_logs.export',
  'contact.view', 'contact.manage', 'complaints.manage'
)
WHERE r.is_admin = TRUE
  AND r.is_super_admin = FALSE
  AND LOWER(TRIM(r.name)) IN ('admin', 'administrator')
ON CONFLICT (role_id, permission_id) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.permission_key IN (
  'dashboard.view', 'dashboard.analytics', 'dashboard.reports',
  'events.view', 'events.create', 'events.edit', 'events.publish', 'events.unpublish',
  'events.manage_own', 'events.view_own',
  'vendors.view', 'vendors.view_own', 'vendors.manage_own', 'vendors.edit',
  'services.view', 'services.create', 'services.edit', 'services.publish', 'services.manage_own',
  'bookings.create', 'bookings.view_own', 'bookings.cancel_own',
  'bookings.manage_status', 'bookings.accept_own',
  'payments.view_own', 'reviews.view_own',
  'favorites.manage_own', 'profile.view', 'profile.edit',
  'notifications.view_own', 'messages.view', 'messages.send', 'posts.manage_own'
)
WHERE LOWER(TRIM(r.name)) = 'provider'
  AND r.is_super_admin = FALSE
ON CONFLICT (role_id, permission_id) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.permission_key IN (
  'dashboard.view',
  'bookings.create', 'bookings.view_own', 'bookings.cancel_own',
  'vendors.view', 'events.view_own', 'payments.view_own',
  'favorites.manage_own', 'messages.view_own', 'notifications.view_own',
  'reviews.create', 'reviews.view'
)
WHERE LOWER(TRIM(r.name)) = 'customer'
  AND r.is_super_admin = FALSE
ON CONFLICT (role_id, permission_id) DO NOTHING;
