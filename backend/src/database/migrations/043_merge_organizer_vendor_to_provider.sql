ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS is_super_admin BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS main_role VARCHAR(16);

DO $$
BEGIN
  IF (
    SELECT COUNT(*)
    FROM roles
    WHERE LOWER(TRIM(name)) = 'provider'
  ) > 1 THEN
    RAISE EXCEPTION 'Multiple Provider role rows exist; resolve role duplicates before migration 043.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM roles
    WHERE LOWER(TRIM(name)) = 'provider'
      AND (is_admin = TRUE OR is_super_admin = TRUE)
  ) THEN
    RAISE EXCEPTION 'Provider role has administrative flags; review before migration 043.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM roles
    WHERE LOWER(TRIM(name)) = 'provider'
      AND is_active = FALSE
  ) THEN
    RAISE EXCEPTION 'Provider role is inactive; review before migration 043.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM roles
    WHERE LOWER(TRIM(name)) IN (
      'organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor'
    )
      AND (is_admin = TRUE OR is_super_admin = TRUE)
  ) THEN
    RAISE EXCEPTION 'Legacy provider role has administrative flags; review before migration 043.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM user_roles assignment
    JOIN roles legacy ON legacy.id = assignment.role_id
    WHERE LOWER(TRIM(legacy.name)) IN (
      'organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor'
    )
      AND legacy.is_active = FALSE
  ) THEN
    RAISE EXCEPTION 'Inactive legacy provider roles still have assignments; review before migration 043.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM roles provider
    JOIN role_permissions role_permission ON role_permission.role_id = provider.id
    JOIN permissions permission ON permission.id = role_permission.permission_id
    WHERE LOWER(TRIM(provider.name)) = 'provider'
      AND (
        permission.permission_key IN ('admin:*', 'admin.*', '*')
        OR permission.permission_key LIKE 'system.%'
        OR permission.permission_key LIKE 'roles.%'
        OR permission.permission_key LIKE 'users.%'
        OR permission.permission_key IN ('payments.refund', 'bookings.export', 'reports.export')
      )
  ) THEN
    RAISE EXCEPTION 'Provider role contains administrative permissions; review before migration 043.';
  END IF;
END $$;

INSERT INTO roles (name, description, is_admin, is_active, is_super_admin, main_role)
SELECT 'Provider', 'Event, service, and booking provider', FALSE, TRUE, FALSE, 'provider'
WHERE NOT EXISTS (
  SELECT 1 FROM roles WHERE LOWER(TRIM(name)) = 'provider'
);

CREATE TABLE IF NOT EXISTS provider_role_migration_history (
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  legacy_role_id BIGINT NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  provider_role_id BIGINT NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  provider_assignment_preexisting BOOLEAN NOT NULL,
  migrated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, legacy_role_id)
);

INSERT INTO provider_role_migration_history (
  user_id,
  legacy_role_id,
  provider_role_id,
  provider_assignment_preexisting
)
SELECT assignment.user_id,
       legacy.id,
       provider.id,
       EXISTS (
         SELECT 1
         FROM user_roles existing_assignment
         WHERE existing_assignment.user_id = assignment.user_id
           AND existing_assignment.role_id = provider.id
       )
FROM user_roles assignment
JOIN roles legacy ON legacy.id = assignment.role_id
JOIN roles provider ON LOWER(TRIM(provider.name)) = 'provider'
WHERE LOWER(TRIM(legacy.name)) IN (
  'organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor'
)
ON CONFLICT (user_id, legacy_role_id) DO NOTHING;

INSERT INTO permissions (permission_key, description)
VALUES
  ('dashboard.view', 'View provider dashboard'),
  ('dashboard.analytics', 'View provider analytics'),
  ('dashboard.reports', 'View provider reports'),
  ('events.view', 'View provider events'),
  ('events.create', 'Create provider events'),
  ('events.edit', 'Edit owned events'),
  ('events.publish', 'Publish owned events'),
  ('events.unpublish', 'Unpublish owned events'),
  ('events.manage_own', 'Manage owned events'),
  ('events.view_own', 'View owned events'),
  ('bookings.create', 'Create bookings'),
  ('bookings.view_own', 'View owned bookings'),
  ('bookings.cancel_own', 'Cancel owned bookings'),
  ('bookings.manage_status', 'Manage owned booking status'),
  ('bookings.accept_own', 'Accept owned bookings'),
  ('vendors.view', 'View provider vendor records'),
  ('vendors.view_own', 'View owned vendor records'),
  ('vendors.manage_own', 'Manage owned vendor records'),
  ('vendors.edit', 'Edit owned vendor profile'),
  ('services.view', 'View provider services'),
  ('services.create', 'Create provider services'),
  ('services.edit', 'Edit owned services'),
  ('services.publish', 'Publish owned services'),
  ('services.manage_own', 'Manage owned services'),
  ('quotes.manage_own', 'Manage owned quotations'),
  ('payments.view_own', 'View owned payment records'),
  ('reviews.view_own', 'View reviews for owned records'),
  ('favorites.manage_own', 'Manage owned saved vendors and services'),
  ('profile.view', 'View provider profile'),
  ('profile.edit', 'Edit provider profile'),
  ('notifications.view_own', 'View own notifications'),
  ('messages.view', 'View provider messages'),
  ('messages.send', 'Send provider messages')
ON CONFLICT (permission_key) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT provider.id, permission.id
FROM roles provider
CROSS JOIN permissions permission
WHERE LOWER(TRIM(provider.name)) = 'provider'
  AND permission.permission_key IN (
    'dashboard.view', 'dashboard.analytics', 'dashboard.reports',
    'events.view', 'events.create', 'events.edit', 'events.publish',
    'events.unpublish', 'events.manage_own', 'events.view_own',
    'bookings.create', 'bookings.view_own', 'bookings.cancel_own',
    'bookings.manage_status', 'bookings.accept_own',
    'vendors.view', 'vendors.view_own', 'vendors.manage_own', 'vendors.edit',
    'services.view', 'services.create', 'services.edit', 'services.publish',
    'services.manage_own', 'quotes.manage_own', 'payments.view_own',
    'reviews.view_own', 'favorites.manage_own', 'profile.view', 'profile.edit',
    'notifications.view_own', 'messages.view', 'messages.send'
  )
ON CONFLICT (role_id, permission_id) DO NOTHING;

INSERT INTO user_roles (user_id, role_id)
SELECT history.user_id, history.provider_role_id
FROM provider_role_migration_history history
ON CONFLICT (user_id, role_id) DO NOTHING;

DELETE FROM user_roles assignment
USING roles legacy
WHERE assignment.role_id = legacy.id
  AND LOWER(TRIM(legacy.name)) IN (
    'organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor'
  );

UPDATE roles
SET is_active = FALSE,
    main_role = 'provider'
WHERE LOWER(TRIM(name)) IN (
  'organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor'
);

UPDATE roles
SET main_role = 'provider'
WHERE LOWER(TRIM(name)) = 'provider';
