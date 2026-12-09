CREATE TABLE IF NOT EXISTS event_ticket_attendance (
  booking_id BIGINT PRIMARY KEY REFERENCES event_ticket_bookings(id) ON DELETE RESTRICT,
  checked_in_at TIMESTAMPTZ,
  checked_in_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  checked_out_at TIMESTAMPTZ,
  checked_out_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (checked_out_at IS NULL OR checked_in_at IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_event_ticket_attendance_checked_in
  ON event_ticket_attendance(checked_in_at);
