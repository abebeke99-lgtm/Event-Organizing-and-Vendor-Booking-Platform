CREATE TABLE IF NOT EXISTS integration_test_results (
  integration_key VARCHAR(32) PRIMARY KEY
    CHECK (integration_key IN ('email', 'google', 'microsoft', 'payment', 'r2')),
  status VARCHAR(16) NOT NULL
    CHECK (status IN ('configured', 'working', 'failed')),
  tested_at TIMESTAMPTZ NOT NULL,
  duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
  safe_message VARCHAR(240) NOT NULL,
  tested_by BIGINT REFERENCES users(id) ON DELETE SET NULL
);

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
