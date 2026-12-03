ALTER TABLE account_verification_otps
  ADD COLUMN IF NOT EXISTS verification_token_hash CHAR(64);
