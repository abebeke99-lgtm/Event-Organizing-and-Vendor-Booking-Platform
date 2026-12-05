CREATE INDEX IF NOT EXISTS idx_audit_created_at_desc
  ON audit_logs(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_actor_created_at_desc
  ON audit_logs(actor_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_action_created_at_desc
  ON audit_logs(action, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_entity_lookup
  ON audit_logs(entity_type, entity_id);

CREATE INDEX IF NOT EXISTS idx_audit_request_id
  ON audit_logs(request_id);

CREATE INDEX IF NOT EXISTS idx_audit_severity_created_at_desc
  ON audit_logs(severity, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_outcome_created_at_desc
  ON audit_logs(outcome, created_at DESC);

CREATE OR REPLACE VIEW v_audit_logs_readable AS
SELECT
  a.id,
  a.actor_id,
  u.full_name AS actor_name,
  actor_roles.actor_role,
  a.action,
  split_part(a.action, '.', 1) AS module,
  a.entity_type,
  a.entity_id,
  a.details,
  a.ip_address,
  a.request_id,
  a.user_agent,
  a.outcome,
  a.severity,
  a.created_at
FROM audit_logs a
LEFT JOIN users u ON u.id = a.actor_id
LEFT JOIN LATERAL (
  SELECT STRING_AGG(DISTINCT r.name, ', ' ORDER BY r.name) AS actor_role
  FROM user_roles ur
  JOIN roles r ON r.id = ur.role_id
  WHERE ur.user_id = a.actor_id
) actor_roles ON TRUE;

CREATE OR REPLACE FUNCTION reject_audit_log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Audit log records are immutable'
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS audit_logs_reject_update ON audit_logs;
CREATE TRIGGER audit_logs_reject_update
BEFORE UPDATE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION reject_audit_log_mutation();

DROP TRIGGER IF EXISTS audit_logs_reject_delete ON audit_logs;
CREATE TRIGGER audit_logs_reject_delete
BEFORE DELETE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION reject_audit_log_mutation();
