INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE LOWER(r.name) = 'admin'
  AND r.is_admin = TRUE
  AND r.is_super_admin = FALSE
  AND p.permission_key = 'dashboard.view'
ON CONFLICT DO NOTHING;
