ALTER TABLE events
  ADD COLUMN IF NOT EXISTS services_needed JSONB NOT NULL DEFAULT '[]'::jsonb;

INSERT INTO permissions (permission_key, description)
VALUES
  ('events.create_own', 'Create customer-owned events'),
  ('events.manage_own', 'Edit and cancel customer-owned events')
ON CONFLICT (permission_key) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT customer.id, permission.id
FROM roles customer
JOIN permissions permission
  ON permission.permission_key IN ('events.create_own', 'events.manage_own')
WHERE LOWER(TRIM(customer.name)) = 'customer'
  AND customer.is_active = TRUE
ON CONFLICT (role_id, permission_id) DO NOTHING;
