ALTER TABLE events
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_events_active_provider_start
  ON events(organizer_id, start_date, id)
  WHERE archived_at IS NULL;
