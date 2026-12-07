ALTER TABLE users
  ADD COLUMN IF NOT EXISTS city VARCHAR(120),
  ADD COLUMN IF NOT EXISTS bio VARCHAR(280);

CREATE TABLE IF NOT EXISTS customer_settings (
  user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  notification_preferences JSONB NOT NULL DEFAULT '{
    "bookings": {"email": true, "inApp": true, "sms": false},
    "payments": {"email": true, "inApp": true, "sms": false},
    "messages": {"email": true, "inApp": true, "sms": false},
    "announcements": {"email": true, "inApp": true, "sms": false}
  }'::jsonb,
  default_currency VARCHAR(3),
  date_format VARCHAR(24) NOT NULL DEFAULT 'MMM d, yyyy',
  timezone VARCHAR(64) NOT NULL DEFAULT 'Africa/Addis_Ababa',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT customer_settings_currency_check CHECK (default_currency ~ '^[A-Z]{3}$'),
  CONSTRAINT customer_settings_date_format_check
    CHECK (date_format IN ('yyyy-MM-dd', 'MMM d, yyyy', 'dd/MM/yyyy', 'MM/dd/yyyy'))
);
