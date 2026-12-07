CREATE INDEX IF NOT EXISTS idx_provider_dashboard_bookings_vendor_created
  ON bookings (vendor_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_provider_dashboard_bookings_vendor_status_created
  ON bookings (vendor_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_provider_dashboard_events_organizer_status_date
  ON events (organizer_id, status, start_date);

CREATE INDEX IF NOT EXISTS idx_provider_dashboard_reviews_booking_created
  ON reviews (booking_id, status, created_at DESC);
