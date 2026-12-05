ALTER TABLE vendor_verification_documents
  ADD COLUMN IF NOT EXISTS document_type VARCHAR(80),
  ADD COLUMN IF NOT EXISTS document_number VARCHAR(120),
  ADD COLUMN IF NOT EXISTS expiration_date DATE;
