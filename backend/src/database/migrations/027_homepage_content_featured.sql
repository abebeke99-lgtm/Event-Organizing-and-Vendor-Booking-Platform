ALTER TABLE homepage_content
  ADD COLUMN is_featured BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE homepage_content
SET is_featured = TRUE
WHERE status = 'published'
  AND published_at IS NOT NULL
  AND published_at <= NOW()
  AND image_data IS NOT NULL;

CREATE INDEX idx_homepage_content_featured
  ON homepage_content (display_position, published_at DESC, id DESC)
  WHERE status = 'published' AND is_featured = TRUE;
