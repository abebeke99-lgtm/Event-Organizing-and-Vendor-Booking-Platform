ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS is_super_admin BOOLEAN NOT NULL DEFAULT FALSE;

WITH protected_role AS (
  SELECT id
  FROM roles
  WHERE is_admin = TRUE
    AND LOWER(name) IN ('admin', 'administrator')
  ORDER BY CASE WHEN LOWER(name) = 'admin' THEN 0 ELSE 1 END, id
  LIMIT 1
)
UPDATE roles
SET is_super_admin = (id = (SELECT id FROM protected_role))
WHERE is_admin = TRUE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_single_super_admin
  ON roles (is_super_admin)
  WHERE is_super_admin = TRUE;

CREATE INDEX IF NOT EXISTS idx_user_roles_role_user
  ON user_roles (role_id, user_id);

INSERT INTO permissions (permission_key, description)
SELECT module.key || '.' || action.key,
       action.label || ' ' || module.label
FROM (VALUES
  ('dashboard', 'Dashboard'),
  ('users', 'User Management'),
  ('events', 'Event Management'),
  ('bookings', 'Booking Management'),
  ('vendors', 'Vendor Management'),
  ('payments', 'Payment Management'),
  ('posts', 'Posts & Announcements'),
  ('reports', 'Reports & Analytics'),
  ('notifications', 'Notifications'),
  ('settings', 'System Settings'),
  ('audit_logs', 'Audit Logs'),
  ('contact', 'Contact Management'),
  ('roles', 'Role Management'),
  ('profile', 'Administrator Profile')
) AS module(key, label)
CROSS JOIN (VALUES
  ('view', 'View'),
  ('create', 'Create'),
  ('edit', 'Edit'),
  ('delete', 'Delete'),
  ('approve', 'Approve'),
  ('export', 'Export'),
  ('manage', 'Manage')
) AS action(key, label)
ON CONFLICT (permission_key) DO NOTHING;
