DELETE FROM role_permissions rp
USING permissions p, roles r
WHERE rp.permission_id = p.id
  AND rp.role_id = r.id
  AND p.permission_key IN ('admin:*', 'admin.*', '*')
  AND r.is_super_admin = FALSE;
