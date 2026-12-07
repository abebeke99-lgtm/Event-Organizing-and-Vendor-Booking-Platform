CREATE TABLE IF NOT EXISTS customer_discover_favorites (
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_type VARCHAR(16) NOT NULL CHECK (item_type IN ('event', 'service', 'provider')),
  item_id BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, item_type, item_id)
);

CREATE INDEX IF NOT EXISTS idx_customer_discover_favorites_item
  ON customer_discover_favorites (item_type, item_id);

CREATE INDEX IF NOT EXISTS idx_events_discover_category_date
  ON events (event_type, start_date DESC)
  WHERE status IN ('active', 'published', 'upcoming', 'open', 'booked', 'in_progress')
    OR (status = 'completed' AND published_at IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_events_discover_search
  ON events USING GIN (to_tsvector('simple',
    COALESCE(title, '') || ' ' || COALESCE(event_type, '') || ' ' || COALESCE(description, '')
      || ' ' || COALESCE(city, '') || ' ' || COALESCE(venue, '')))
  WHERE status IN ('active', 'published', 'upcoming', 'open', 'booked', 'in_progress')
    OR (status = 'completed' AND published_at IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_events_discover_location
  ON events USING GIN (to_tsvector('simple', COALESCE(city, '') || ' ' || COALESCE(venue, '')))
  WHERE status IN ('active', 'published', 'upcoming', 'open', 'booked', 'in_progress')
    OR (status = 'completed' AND published_at IS NOT NULL);

CREATE INDEX IF NOT EXISTS idx_services_discover_category_price
  ON services (category_id, price)
  WHERE status = 'active' AND approval_status = 'approved';
CREATE INDEX IF NOT EXISTS idx_services_discover_search
  ON services USING GIN (to_tsvector('simple', COALESCE(title, '') || ' ' || COALESCE(description, '')))
  WHERE status = 'active' AND approval_status = 'approved';

CREATE INDEX IF NOT EXISTS idx_vendor_profiles_discover_search
  ON vendor_profiles USING GIN (to_tsvector('simple',
    COALESCE(business_name, '') || ' ' || COALESCE(description, '') || ' ' || COALESCE(city, '')))
  WHERE verification_status = 'verified' AND approval_status = 'approved';
CREATE INDEX IF NOT EXISTS idx_vendor_profiles_discover_location
  ON vendor_profiles USING GIN (to_tsvector('simple', COALESCE(city, '')))
  WHERE verification_status = 'verified' AND approval_status = 'approved';
