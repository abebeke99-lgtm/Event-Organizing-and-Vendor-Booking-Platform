CREATE INDEX IF NOT EXISTS idx_user_roles_role_user
  ON user_roles (role_id, user_id);
