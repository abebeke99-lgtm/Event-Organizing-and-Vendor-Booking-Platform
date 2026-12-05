INSERT INTO system_settings (setting_key, setting_value)
VALUES
  ('public_registration_enabled', 'true'),
  ('default_registration_role', 'customer'),
  ('currencies_in_use', '["ETB"]'),
  ('vendor_verification_status', 'always')
ON CONFLICT (setting_key) DO NOTHING;

ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS section VARCHAR(80),
  ADD COLUMN IF NOT EXISTS is_secret BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;
