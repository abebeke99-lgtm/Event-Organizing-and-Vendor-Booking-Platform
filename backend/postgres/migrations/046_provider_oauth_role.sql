CREATE TABLE IF NOT EXISTS oauth_registration_role_migration_history (
  state_hash CHAR(64) PRIMARY KEY,
  previous_registration_role VARCHAR(32) NOT NULL
);

INSERT INTO oauth_registration_role_migration_history (state_hash, previous_registration_role)
SELECT state_hash, registration_role
FROM oauth_login_states
WHERE registration_role IN ('organizer', 'vendor')
ON CONFLICT (state_hash) DO NOTHING;

UPDATE oauth_login_states
SET registration_role = 'provider'
WHERE registration_role IN ('organizer', 'vendor');

ALTER TABLE oauth_login_states
  DROP CONSTRAINT IF EXISTS oauth_login_states_registration_role_check;

ALTER TABLE oauth_login_states
  ADD CONSTRAINT oauth_login_states_registration_role_check
  CHECK (registration_role IS NULL OR registration_role IN ('customer', 'provider')) NOT VALID;

ALTER TABLE oauth_login_states
  VALIDATE CONSTRAINT oauth_login_states_registration_role_check;
