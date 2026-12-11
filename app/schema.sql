-- EZ.Path.AI signature app — D1 (SQLite) schema (fresh install).
-- Existing databases: apply migrations/*.sql in order instead.
-- Run: npm run db:init:local   (local dev)  /  npm run db:init:remote  (production)

CREATE TABLE IF NOT EXISTS quotes (
  id            TEXT PRIMARY KEY,           -- internal uuid (also the public Document ID)
  token         TEXT NOT NULL UNIQUE,       -- unguessable public link token
  title         TEXT NOT NULL,
  file_key      TEXT NOT NULL,              -- R2 key of the uploaded quote
  file_type     TEXT NOT NULL,              -- 'pdf' | 'image'
  sig_page      INTEGER NOT NULL DEFAULT 1, -- CLIENT signature box (fractions 0..1)
  sig_x         REAL NOT NULL,
  sig_y         REAL NOT NULL,
  sig_w         REAL NOT NULL,
  sig_h         REAL NOT NULL,
  status        TEXT NOT NULL DEFAULT 'sent', -- 'sent' | 'viewed' | 'signed'
  notify_email  TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  viewed_at     TEXT,
  -- Optional ADMIN signature box (signed at creation time).
  admin_sig_page       INTEGER,
  admin_sig_x          REAL,
  admin_sig_y          REAL,
  admin_sig_w          REAL,
  admin_sig_h          REAL,
  admin_signature_key  TEXT,
  admin_sig_method     TEXT,
  -- Integrity
  original_sha256      TEXT,                -- SHA-256 of the uploaded original
  admin_signed_at      TEXT
);

CREATE TABLE IF NOT EXISTS signatures (
  id                  TEXT PRIMARY KEY,
  quote_id            TEXT NOT NULL,
  signer_email        TEXT NOT NULL,         -- verified email
  signer_name         TEXT,                  -- full name as entered at verification
  method              TEXT NOT NULL,         -- 'draw' | 'type'
  signature_key       TEXT NOT NULL,
  signed_pdf_key      TEXT,
  signed_at           TEXT NOT NULL,
  signer_ip           TEXT,
  user_agent          TEXT,
  client_wants_copy   INTEGER NOT NULL DEFAULT 0,
  email_verified_at   TEXT,
  verification_method TEXT,                  -- 'email-otp'
  consent_text        TEXT,                  -- exact consent statement agreed to
  original_sha256     TEXT,                  -- hash of the document that was signed
  signed_sha256       TEXT,                  -- hash of the final signed PDF
  finalize_lock       INTEGER,               -- epoch ms of the running completion step
  delivered_at        TEXT,                  -- signed copy emailed to both parties
  FOREIGN KEY (quote_id) REFERENCES quotes(id)
);

CREATE TABLE IF NOT EXISTS audit_events (
  id          TEXT PRIMARY KEY,
  quote_id    TEXT NOT NULL,
  event       TEXT NOT NULL,
  at          TEXT NOT NULL,
  ip          TEXT,
  user_agent  TEXT,
  detail      TEXT
);

CREATE TABLE IF NOT EXISTS email_verifications (
  id            TEXT PRIMARY KEY,
  quote_id      TEXT NOT NULL,
  email         TEXT NOT NULL,
  signer_name   TEXT NOT NULL,
  code_hash     TEXT NOT NULL,
  expires_at    TEXT NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 0,
  verified_at   TEXT,
  verify_token  TEXT,
  used_at       TEXT,
  created_at    TEXT NOT NULL,
  ip            TEXT,
  user_agent    TEXT
);

CREATE TABLE IF NOT EXISTS rate_limits (
  key           TEXT PRIMARY KEY,
  window_start  INTEGER NOT NULL,
  count         INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_quotes_token ON quotes(token);
CREATE INDEX IF NOT EXISTS idx_signatures_quote ON signatures(quote_id);
CREATE INDEX IF NOT EXISTS idx_sig_signed_hash ON signatures(signed_sha256);
CREATE INDEX IF NOT EXISTS idx_events_quote ON audit_events(quote_id, at);
CREATE INDEX IF NOT EXISTS idx_verif_quote ON email_verifications(quote_id, created_at);
CREATE INDEX IF NOT EXISTS idx_verif_token ON email_verifications(verify_token);
