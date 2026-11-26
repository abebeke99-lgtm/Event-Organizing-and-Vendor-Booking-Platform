ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS checkout_url TEXT,
  ADD COLUMN IF NOT EXISTS provider_transaction_id VARCHAR(190);

CREATE INDEX IF NOT EXISTS idx_payments_booking_status
  ON payments(booking_id, status, created_at);
