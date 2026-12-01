ALTER TABLE users
  ADD COLUMN IF NOT EXISTS registration_review_status VARCHAR(16),
  ADD COLUMN IF NOT EXISTS registration_reviewed_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS registration_reviewed_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'users_registration_review_status_check'
      AND conrelid = 'users'::regclass
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT users_registration_review_status_check
      CHECK (registration_review_status IS NULL
        OR registration_review_status IN ('pending', 'approved', 'rejected'));
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_users_registration_review_pending
  ON users (created_at DESC)
  WHERE registration_review_status = 'pending';
