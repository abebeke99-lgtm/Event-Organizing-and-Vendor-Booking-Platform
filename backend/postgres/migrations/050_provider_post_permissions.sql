INSERT INTO permissions (permission_key, description)
VALUES ('posts.manage_own', 'Create and manage posts authored by the provider')
ON CONFLICT (permission_key) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT provider.id, permission.id
FROM roles provider
CROSS JOIN permissions permission
WHERE LOWER(TRIM(provider.name)) = 'provider'
  AND provider.is_active = TRUE
  AND permission.permission_key = 'posts.manage_own'
ON CONFLICT (role_id, permission_id) DO NOTHING;
