-- Signed documents are completed in small staged steps (stamp -> certificate
-- -> assemble -> deliver), each in its own request, to stay inside the
-- Cloudflare free-plan CPU budget. These columns track that process.
ALTER TABLE signatures ADD COLUMN finalize_lock INTEGER;  -- epoch ms of the running step (NULL = free)
ALTER TABLE signatures ADD COLUMN delivered_at TEXT;      -- when the signed copy was emailed to both parties
-- Documents signed before this change were already produced and emailed.
UPDATE signatures SET delivered_at = signed_at WHERE signed_pdf_key IS NOT NULL AND delivered_at IS NULL;
