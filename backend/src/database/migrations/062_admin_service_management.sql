ALTER TABLE services
  ADD COLUMN IF NOT EXISTS approval_status VARCHAR(16),
  ADD COLUMN IF NOT EXISTS rejection_reason VARCHAR(1000),
  ADD COLUMN IF NOT EXISTS reviewed_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE services
SET approval_status = CASE WHEN status = 'active' THEN 'approved' ELSE 'pending' END
WHERE approval_status IS NULL;

ALTER TABLE services
  ALTER COLUMN approval_status SET DEFAULT 'pending',
  ALTER COLUMN approval_status SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'services_approval_status_check'
  ) THEN
    ALTER TABLE services
      ADD CONSTRAINT services_approval_status_check
      CHECK (approval_status IN ('pending', 'approved', 'rejected'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_services_admin_approval
  ON services(approval_status, status, is_featured, created_at DESC);
