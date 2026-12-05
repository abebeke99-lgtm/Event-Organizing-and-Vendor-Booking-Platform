ALTER TABLE admin_sessions
  ADD COLUMN IF NOT EXISTS ip_address VARCHAR(45),
  ADD COLUMN IF NOT EXISTS user_agent VARCHAR(500),
  ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE audit_logs
  ADD COLUMN IF NOT EXISTS user_agent VARCHAR(500);

CREATE TABLE IF NOT EXISTS system_login_attempts (
  identifier_hash CHAR(64) PRIMARY KEY,
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_system_login_attempts_updated
  ON system_login_attempts(updated_at);

INSERT INTO system_settings (setting_key, setting_value)
VALUES
  ('platform_date_format', 'yyyy-MM-dd'),
  ('admin_session_timeout_minutes', '480'),
  ('security_password_min_length', '8'),
  ('security_password_max_length', '72'),
  ('security_require_uppercase', 'true'),
  ('security_require_lowercase', 'true'),
  ('security_require_number', 'true'),
  ('security_require_special', 'true'),
  ('security_max_failed_login_attempts', '5'),
  ('security_lockout_duration_minutes', '15')
ON CONFLICT (setting_key) DO NOTHING;

INSERT INTO permissions (permission_key, description)
VALUES
  ('settings.view', 'View System Settings'),
  ('settings.edit', 'Edit System Settings'),
  ('settings.manage', 'Manage System Settings'),
  ('system.manage', 'Manage System Operations'),
  ('system.security', 'View System Security'),
  ('system.settings.manage', 'Manage System Settings'),
  ('system.security.manage', 'Manage System Security'),
  ('audit_logs.view', 'View Audit Logs'),
  ('audit_logs.export', 'Export Audit Logs')
ON CONFLICT (permission_key) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.is_admin = TRUE
  AND r.is_super_admin = FALSE
  AND LOWER(TRIM(r.name)) IN ('admin', 'administrator')
  AND p.permission_key IN (
    'settings.view',
    'settings.edit',
    'settings.manage',
    'system.manage',
    'system.security',
    'system.settings.manage',
    'system.security.manage',
    'audit_logs.view',
    'audit_logs.export'
  )
ON CONFLICT (role_id, permission_id) DO NOTHING;
