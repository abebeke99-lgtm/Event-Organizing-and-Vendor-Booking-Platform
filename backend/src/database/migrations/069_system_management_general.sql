ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS section VARCHAR(80),
  ADD COLUMN IF NOT EXISTS is_secret BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_system_settings_section_key
  ON system_settings(section, setting_key);

INSERT INTO system_settings (setting_key, setting_value)
VALUES
  ('currencies_in_use', '["ETB"]'),
  ('vendor_verification_status', 'always')
ON CONFLICT (setting_key) DO NOTHING;

UPDATE system_settings
SET section = CASE
  WHEN setting_key LIKE 'platform_%' OR setting_key LIKE 'branding_%' THEN 'general'
  WHEN setting_key LIKE 'support_%' OR setting_key LIKE 'office_%' OR setting_key = 'social_links' THEN 'contact'
  WHEN setting_key LIKE 'booking_%' THEN 'booking'
  WHEN setting_key LIKE 'vendor_%' THEN 'vendor'
  WHEN setting_key LIKE 'refund_%' OR setting_key LIKE '%currency%' THEN 'payment'
  WHEN setting_key LIKE 'security_%' OR setting_key LIKE 'admin_session_%' THEN 'security'
  ELSE 'system'
END
WHERE section IS NULL;

CREATE OR REPLACE VIEW v_system_settings_general AS
SELECT
  MAX(updated_at) AS updated_at,
  MAX(updated_by)::BIGINT AS updated_by,
  MAX(version)::INTEGER AS version,
  jsonb_object_agg(setting_key, to_jsonb(setting_value)) AS settings
FROM system_settings
WHERE section IN ('general', 'contact', 'booking', 'vendor', 'payment');
