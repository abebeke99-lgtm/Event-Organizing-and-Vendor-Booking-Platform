ALTER TABLE vendor_profiles
  ADD COLUMN IF NOT EXISTS approval_status VARCHAR(50) NOT NULL DEFAULT 'pending';

UPDATE vendor_profiles
SET approval_status = 'approved'
WHERE approval_status IS NULL
  AND verification_status = 'verified';

UPDATE vendor_profiles
SET approval_status = 'pending'
WHERE approval_status IS NULL;
