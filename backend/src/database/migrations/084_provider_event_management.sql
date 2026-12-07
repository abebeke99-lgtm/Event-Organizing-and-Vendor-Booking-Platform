ALTER TABLE events
  ADD COLUMN IF NOT EXISTS ticket_price NUMERIC(12, 2)
    CHECK (ticket_price IS NULL OR ticket_price >= 0),
  ADD COLUMN IF NOT EXISTS currency CHAR(3) NOT NULL DEFAULT 'ETB'
    CHECK (currency ~ '^[A-Z]{3}$');
