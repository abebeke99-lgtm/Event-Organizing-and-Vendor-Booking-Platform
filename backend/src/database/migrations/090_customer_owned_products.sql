ALTER TABLE products
  ALTER COLUMN vendor_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS customer_id BIGINT REFERENCES users(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS customer_create_key UUID;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'products_exactly_one_owner'
      AND conrelid = 'products'::regclass
  ) THEN
    ALTER TABLE products
      ADD CONSTRAINT products_exactly_one_owner
      CHECK ((vendor_id IS NOT NULL AND customer_id IS NULL)
          OR (vendor_id IS NULL AND customer_id IS NOT NULL)) NOT VALID;
  END IF;
END $$;

ALTER TABLE products VALIDATE CONSTRAINT products_exactly_one_owner;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'products_id_customer_id_key'
      AND conrelid = 'products'::regclass
  ) THEN
    ALTER TABLE products
      ADD CONSTRAINT products_id_customer_id_key UNIQUE (id, customer_id);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_products_customer_create_key
  ON products(customer_id, customer_create_key)
  WHERE customer_id IS NOT NULL AND customer_create_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_products_customer_status
  ON products(customer_id, status, created_at DESC)
  WHERE customer_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS customer_product_images (
  product_id BIGINT PRIMARY KEY,
  customer_id BIGINT NOT NULL,
  content_type VARCHAR(80) NOT NULL
    CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  file_size INTEGER NOT NULL CHECK (file_size BETWEEN 1 AND 5242880),
  content BYTEA NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (product_id, customer_id)
    REFERENCES products(id, customer_id) ON DELETE CASCADE
);
