INSERT INTO permissions (permission_key, description)
VALUES
  ('services.view', 'View services'),
  ('services.create', 'Create services'),
  ('services.edit', 'Edit services'),
  ('services.delete', 'Delete services'),
  ('services.approve', 'Approve services'),
  ('services.reject', 'Reject services'),
  ('services.publish', 'Feature services'),
  ('services.manage_own', 'Manage owned services'),
  ('categories.view', 'View service categories'),
  ('categories.create', 'Create service categories'),
  ('categories.edit', 'Edit service categories'),
  ('categories.delete', 'Delete service categories')
ON CONFLICT (permission_key) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT admin_role.id, permission.id
FROM roles admin_role
CROSS JOIN permissions permission
WHERE admin_role.is_admin = TRUE
  AND admin_role.is_super_admin = FALSE
  AND LOWER(TRIM(admin_role.name)) IN ('admin', 'administrator')
  AND permission.permission_key IN (
    'services.view',
    'services.create',
    'services.edit',
    'services.delete',
    'services.approve',
    'services.reject',
    'services.publish',
    'services.manage_own',
    'categories.view',
    'categories.create',
    'categories.edit',
    'categories.delete'
  )
ON CONFLICT (role_id, permission_id) DO NOTHING;
