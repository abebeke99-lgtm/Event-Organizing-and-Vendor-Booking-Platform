CREATE INDEX IF NOT EXISTS idx_provider_booking_scheduled_status
  ON bookings (vendor_id, status, scheduled_date);

CREATE INDEX IF NOT EXISTS idx_provider_booking_payments_latest
  ON payments (booking_id, created_at DESC, id DESC);
