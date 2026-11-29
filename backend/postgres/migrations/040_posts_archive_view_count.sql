ALTER TABLE posts
  ADD COLUMN view_count BIGINT NOT NULL DEFAULT 0;

ALTER TABLE posts
  ADD CONSTRAINT posts_view_count_nonnegative CHECK (view_count >= 0);

ALTER TABLE posts
  DROP CONSTRAINT posts_status_check,
  ADD CONSTRAINT posts_status_check CHECK (status IN ('draft', 'published', 'archived'));

CREATE INDEX idx_posts_recommended
  ON posts (view_count DESC, is_featured DESC, published_at DESC, id DESC)
  WHERE status = 'published' AND published_at IS NOT NULL;
