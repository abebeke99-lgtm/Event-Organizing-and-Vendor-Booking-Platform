INSERT INTO system_settings (setting_key, setting_value, section, version)
SELECT 'maintenance_enabled',
       CASE
         WHEN EXISTS (
           SELECT 1 FROM system_settings
           WHERE setting_key = 'maintenance_mode'
             AND LOWER(TRIM(setting_value)) IN ('true', '1', 'yes', 'on')
         ) OR EXISTS (
           SELECT 1 FROM system_settings
           WHERE setting_key = 'platform_status'
             AND LOWER(TRIM(setting_value)) = 'maintenance'
         ) THEN 'true'
         ELSE 'false'
       END,
       'maintenance',
       1
ON CONFLICT (setting_key) DO NOTHING;

INSERT INTO system_settings (setting_key, setting_value, section, version)
VALUES
  ('maintenance_message', 'We are performing scheduled maintenance. Please check back soon.', 'maintenance', 1),
  ('maintenance_start_at', '', 'maintenance', 1),
  ('maintenance_end_at', '', 'maintenance', 1),
  ('maintenance_updated_by', '', 'maintenance', 1)
ON CONFLICT (setting_key) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'system_settings_maintenance_enabled_boolean') THEN
    ALTER TABLE system_settings
      ADD CONSTRAINT system_settings_maintenance_enabled_boolean
      CHECK (setting_key <> 'maintenance_enabled' OR setting_value IN ('true', 'false')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'system_settings_maintenance_message_length') THEN
    ALTER TABLE system_settings
      ADD CONSTRAINT system_settings_maintenance_message_length
      CHECK (setting_key <> 'maintenance_message' OR char_length(setting_value) <= 300) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'system_settings_maintenance_start_timestamp') THEN
    ALTER TABLE system_settings
      ADD CONSTRAINT system_settings_maintenance_start_timestamp
      CHECK (
        setting_key <> 'maintenance_start_at'
        OR setting_value = ''
        OR pg_input_is_valid(setting_value, 'timestamptz')
      ) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'system_settings_maintenance_end_timestamp') THEN
    ALTER TABLE system_settings
      ADD CONSTRAINT system_settings_maintenance_end_timestamp
      CHECK (
        setting_key <> 'maintenance_end_at'
        OR setting_value = ''
        OR pg_input_is_valid(setting_value, 'timestamptz')
      ) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'system_settings_maintenance_updated_by') THEN
    ALTER TABLE system_settings
      ADD CONSTRAINT system_settings_maintenance_updated_by
      CHECK (
        setting_key <> 'maintenance_updated_by'
        OR setting_value = ''
        OR setting_value ~ '^[0-9]+$'
      ) NOT VALID;
  END IF;
END
$$;

INSERT INTO permissions (permission_key, description)
VALUES ('system.settings.manage', 'Manage System Settings')
ON CONFLICT (permission_key) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.permission_key = 'system.settings.manage'
WHERE r.is_admin = TRUE
  AND r.is_super_admin = FALSE
  AND LOWER(TRIM(r.name)) IN ('admin', 'administrator')
ON CONFLICT (role_id, permission_id) DO NOTHING;
