ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS is_super_admin BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS main_role VARCHAR(16);

DO $$
BEGIN
  IF (
    SELECT COUNT(*) FROM roles WHERE LOWER(TRIM(name)) = 'admin'
  ) > 1 THEN
    RAISE EXCEPTION 'Multiple Admin role rows exist; resolve role duplicates before migration 044.';
  END IF;

  IF (
    SELECT COUNT(*) FROM roles WHERE LOWER(TRIM(name)) = 'customer'
  ) > 1 THEN
    RAISE EXCEPTION 'Multiple Customer role rows exist; resolve role duplicates before migration 044.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM roles
    WHERE LOWER(TRIM(name)) = 'admin'
      AND is_admin = FALSE
      AND is_super_admin = FALSE
  ) THEN
    RAISE EXCEPTION 'The Admin role is not marked administrative; review before migration 044.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM roles
    WHERE LOWER(TRIM(name)) = 'customer'
      AND (is_admin = TRUE OR is_super_admin = TRUE)
  ) THEN
    RAISE EXCEPTION 'The Customer role has administrative flags; review before migration 044.';
  END IF;
END $$;

INSERT INTO roles (name, description, is_admin, is_active, is_super_admin, main_role)
SELECT 'Admin', 'System administration', TRUE, TRUE, FALSE, 'admin'
WHERE NOT EXISTS (SELECT 1 FROM roles WHERE LOWER(TRIM(name)) = 'admin');

INSERT INTO roles (name, description, is_admin, is_active, is_super_admin, main_role)
SELECT 'Customer', 'Event discovery and personal account management', FALSE, TRUE, FALSE, 'customer'
WHERE NOT EXISTS (SELECT 1 FROM roles WHERE LOWER(TRIM(name)) = 'customer');

UPDATE roles
SET main_role = CASE
  WHEN is_admin = TRUE
    OR is_super_admin = TRUE
    OR LOWER(TRIM(name)) IN ('admin', 'administrator', 'super administrator', 'super_admin', 'super-admin')
    THEN 'admin'
  WHEN LOWER(TRIM(name)) IN (
    'organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor', 'provider'
  )
    THEN 'provider'
  WHEN LOWER(TRIM(name)) IN ('customer', 'visitor', 'guest')
    THEN 'customer'
  ELSE main_role
END
WHERE is_admin = TRUE
   OR is_super_admin = TRUE
   OR LOWER(TRIM(name)) IN (
     'admin', 'administrator', 'super administrator', 'super_admin', 'super-admin',
     'organizer', 'event organizer', 'event_organizer', 'event-organizer',
     'vendor', 'provider', 'customer', 'visitor', 'guest'
   );

CREATE INDEX IF NOT EXISTS idx_roles_main_role ON roles(main_role);
