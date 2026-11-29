INSERT INTO permissions (permission_key, description)
VALUES
  ('favorites.manage_own', 'Manage owned saved vendors and services'),
  ('profile.view', 'View provider profile'),
  ('profile.edit', 'Edit provider profile')
ON CONFLICT (permission_key) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT provider.id, permission.id
FROM roles provider
CROSS JOIN permissions permission
WHERE LOWER(TRIM(provider.name)) = 'provider'
  AND provider.is_active = TRUE
  AND permission.permission_key IN (
    'favorites.manage_own',
    'profile.view',
    'profile.edit'
  )
ON CONFLICT (role_id, permission_id) DO NOTHING;
