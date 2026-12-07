INSERT INTO permissions (permission_key, description)
VALUES ('quotes.manage_own', 'Manage owned quotations')
ON CONFLICT (permission_key) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT provider.id, permission.id
FROM roles provider
JOIN permissions permission ON permission.permission_key = 'quotes.manage_own'
WHERE LOWER(TRIM(provider.name)) = 'provider'
  AND provider.is_active = TRUE
ON CONFLICT (role_id, permission_id) DO NOTHING;
