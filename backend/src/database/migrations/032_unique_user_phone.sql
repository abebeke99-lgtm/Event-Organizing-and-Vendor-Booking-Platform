UPDATE users
SET phone = CASE
  WHEN normalized.phone ~ '^0[79][0-9]{8}$' THEN '+251' || SUBSTRING(normalized.phone FROM 2)
  WHEN normalized.phone ~ '^251[79][0-9]{8}$' THEN '+' || normalized.phone
  ELSE users.phone
END
FROM (
  SELECT id, regexp_replace(phone, '[[:space:].()-]', '', 'g') AS phone
  FROM users
  WHERE phone IS NOT NULL AND BTRIM(phone) <> ''
) AS normalized
WHERE users.id = normalized.id;

DO $$
BEGIN
  IF EXISTS (
    SELECT phone
    FROM users
    WHERE phone IS NOT NULL AND BTRIM(phone) <> ''
    GROUP BY phone
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Cannot enforce unique user phone numbers until existing duplicates are resolved.';
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_phone
  ON users (phone)
  WHERE phone IS NOT NULL AND BTRIM(phone) <> '';
