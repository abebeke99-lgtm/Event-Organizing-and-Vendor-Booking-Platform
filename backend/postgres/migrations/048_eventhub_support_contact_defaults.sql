INSERT INTO system_settings (setting_key, setting_value)
VALUES
  ('support_phone', '+251986481821'),
  ('support_email', 'bekelea906@gmail.com')
ON CONFLICT (setting_key) DO UPDATE
SET setting_value = EXCLUDED.setting_value
WHERE BTRIM(system_settings.setting_value) = '';
