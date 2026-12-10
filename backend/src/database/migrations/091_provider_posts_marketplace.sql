ALTER TABLE posts
  ADD COLUMN post_type VARCHAR(16) NOT NULL DEFAULT 'business'
    CHECK (post_type IN ('product', 'service', 'business')),
  ADD COLUMN price NUMERIC(12, 2)
    CHECK (price IS NULL OR price >= 0),
  ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'ETB'
    CHECK (currency = 'ETB'),
  ADD COLUMN availability VARCHAR(200) NOT NULL DEFAULT '',
  ADD COLUMN business_contact VARCHAR(500) NOT NULL DEFAULT '',
  ADD COLUMN location VARCHAR(200) NOT NULL DEFAULT '',
  ADD COLUMN visibility VARCHAR(16) NOT NULL DEFAULT 'public'
    CHECK (visibility IN ('public', 'unlisted')),
  ADD COLUMN approval_status VARCHAR(16) NOT NULL DEFAULT 'approved'
    CHECK (approval_status IN ('draft', 'pending', 'approved', 'rejected')),
  ADD COLUMN rejection_reason VARCHAR(1000),
  ADD COLUMN image_object_keys JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(image_object_keys) = 'array'),
  ADD COLUMN promotion_status VARCHAR(16) NOT NULL DEFAULT 'none'
    CHECK (promotion_status IN ('none', 'requested')),
  ADD COLUMN promotion_request_note VARCHAR(1000) NOT NULL DEFAULT '',
  ADD COLUMN promotion_requested_at TIMESTAMPTZ,
  ADD COLUMN idempotency_key UUID;

UPDATE posts
SET approval_status = CASE WHEN status = 'published' THEN 'approved' ELSE 'draft' END;

CREATE UNIQUE INDEX idx_posts_author_idempotency_key
  ON posts(author_id, idempotency_key)
  WHERE author_id IS NOT NULL AND idempotency_key IS NOT NULL;

CREATE INDEX idx_posts_public_approval_visibility
  ON posts(status, approval_status, visibility, published_at DESC)
  WHERE status = 'published';
