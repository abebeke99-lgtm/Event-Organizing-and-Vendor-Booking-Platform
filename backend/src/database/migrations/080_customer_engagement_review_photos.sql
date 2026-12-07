ALTER TABLE reviews
  ADD COLUMN IF NOT EXISTS photos JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'reviews_photos_array_check'
      AND conrelid = 'reviews'::regclass
  ) THEN
    ALTER TABLE reviews
      ADD CONSTRAINT reviews_photos_array_check
      CHECK (jsonb_typeof(photos) = 'array');
  END IF;
END $$;

INSERT INTO permissions (permission_key, description)
VALUES
  ('reviews.edit', 'Edit reviews for completed customer bookings'),
  ('reviews.delete', 'Delete reviews for completed customer bookings')
ON CONFLICT (permission_key) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT customer.id, permission.id
FROM roles customer
JOIN permissions permission
  ON permission.permission_key IN ('reviews.edit', 'reviews.delete')
WHERE LOWER(TRIM(customer.name)) = 'customer'
  AND customer.is_active = TRUE
ON CONFLICT (role_id, permission_id) DO NOTHING;
