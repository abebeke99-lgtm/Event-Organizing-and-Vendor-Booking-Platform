UPDATE roles
SET is_active = FALSE
WHERE is_super_admin = FALSE
  AND LOWER(TRIM(name)) NOT IN ('admin', 'provider', 'customer');
