ALTER TABLE complaints
  DROP CONSTRAINT IF EXISTS complaints_support_category_check;

ALTER TABLE complaints
  ADD CONSTRAINT complaints_support_category_check
  CHECK (category IN ('bookings', 'services', 'payments', 'account', 'events', 'other'));

ALTER TABLE complaint_messages
  DROP CONSTRAINT IF EXISTS complaint_messages_sender_role_check;

ALTER TABLE complaint_messages
  ADD CONSTRAINT complaint_messages_sender_role_check
  CHECK (sender_role IN ('customer', 'provider', 'admin'));

INSERT INTO permissions (permission_key, description)
VALUES
  ('support.tickets.view_own', 'View own support tickets'),
  ('support.tickets.create_own', 'Create support tickets'),
  ('support.tickets.reply_own', 'Reply to and manage own support tickets')
ON CONFLICT (permission_key) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT provider.id, permission.id
FROM roles provider
JOIN permissions permission
  ON permission.permission_key IN (
    'support.tickets.view_own',
    'support.tickets.create_own',
    'support.tickets.reply_own'
  )
WHERE LOWER(TRIM(provider.name)) = 'provider'
  AND provider.is_active = TRUE
ON CONFLICT (role_id, permission_id) DO NOTHING;
