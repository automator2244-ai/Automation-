-- Round 3 migration: legal-grade electronic signature evidence.
-- Purely additive (new tables + new nullable columns) — safe on a live DB.

-- Full audit trail: every meaningful event in a quote's life.
CREATE TABLE IF NOT EXISTS audit_events (
  id          TEXT PRIMARY KEY,
  quote_id    TEXT NOT NULL,
  event       TEXT NOT NULL,   -- created | viewed | otp_sent | otp_failed | otp_verified | signed | email_owner | email_signer
  at          TEXT NOT NULL,   -- ISO-8601 UTC (server clock)
  ip          TEXT,
  user_agent  TEXT,
  detail      TEXT             -- short human/JSON note
);
CREATE INDEX IF NOT EXISTS idx_events_quote ON audit_events(quote_id, at);

-- Signer identity verification by one-time email code (OTP).
CREATE TABLE IF NOT EXISTS email_verifications (
  id            TEXT PRIMARY KEY,
  quote_id      TEXT NOT NULL,
  email         TEXT NOT NULL,
  signer_name   TEXT NOT NULL,
  code_hash     TEXT NOT NULL,   -- SHA-256 of the code (never stored in clear)
  expires_at    TEXT NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 0,
  verified_at   TEXT,
  verify_token  TEXT,            -- random token issued after successful verification
  used_at       TEXT,            -- set when consumed by a signature
  created_at    TEXT NOT NULL,
  ip            TEXT,
  user_agent    TEXT
);
CREATE INDEX IF NOT EXISTS idx_verif_quote ON email_verifications(quote_id, created_at);
CREATE INDEX IF NOT EXISTS idx_verif_token ON email_verifications(verify_token);

-- Simple fixed-window rate limiting (login, OTP sends).
CREATE TABLE IF NOT EXISTS rate_limits (
  key           TEXT PRIMARY KEY,
  window_start  INTEGER NOT NULL,
  count         INTEGER NOT NULL
);

-- Document integrity + admin signing time.
ALTER TABLE quotes ADD COLUMN original_sha256 TEXT;
ALTER TABLE quotes ADD COLUMN admin_signed_at TEXT;

-- Signature evidence.
ALTER TABLE signatures ADD COLUMN email_verified_at TEXT;
ALTER TABLE signatures ADD COLUMN verification_method TEXT;
ALTER TABLE signatures ADD COLUMN consent_text TEXT;
ALTER TABLE signatures ADD COLUMN original_sha256 TEXT;
ALTER TABLE signatures ADD COLUMN signed_sha256 TEXT;
CREATE INDEX IF NOT EXISTS idx_sig_signed_hash ON signatures(signed_sha256);
