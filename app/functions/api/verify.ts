// GET /api/verify?hash=<sha256>  |  /api/verify?id=<documentId>
// Public authenticity check. The browser computes the SHA-256 of a signed PDF
// locally (the file never leaves the device) and asks whether it matches a
// signed document on record. Only someone holding the file (or its Document
// ID, printed on every page) can query it, and the signer's email is masked.
import type { Env } from "../lib/util";
import { json, apiError } from "../lib/util";
import { clientMeta, rateLimit } from "../lib/evidence";
import { maskEmail } from "../../shared/legal";
import type { VerifyDocumentResult, QuoteStatus } from "../../shared/types";

interface Row {
  id: string;
  title: string;
  status: QuoteStatus;
  original_sha256: string | null;
  signer_name: string | null;
  signer_email: string | null;
  signed_at: string | null;
  email_verified_at: string | null;
  signed_sha256: string | null;
}

const SELECT = `SELECT q.id, q.title, q.status, q.original_sha256,
  s.signer_name, s.signer_email, s.signed_at, s.email_verified_at, s.signed_sha256
  FROM quotes q LEFT JOIN signatures s ON s.quote_id = q.id`;

export const onRequestGet: PagesFunction<Env> = async ({ env, request }) => {
  const url = new URL(request.url);
  const hash = (url.searchParams.get("hash") ?? "").toLowerCase();
  const id = (url.searchParams.get("id") ?? "").trim().toLowerCase();

  const { ip } = clientMeta(request);
  if (!(await rateLimit(env, `verify:${ip ?? "unknown"}`, 60, 3600))) {
    return apiError("יותר מדי בדיקות. נסו שוב מאוחר יותר.", 429);
  }

  let row: Row | null = null;
  let matchedBy: "hash" | "id" | undefined;
  if (/^[0-9a-f]{64}$/.test(hash)) {
    row = await env.DB.prepare(`${SELECT} WHERE s.signed_sha256 = ? LIMIT 1`).bind(hash).first<Row>();
    matchedBy = "hash";
  } else if (/^[0-9a-f-]{36}$/.test(id)) {
    row = await env.DB.prepare(`${SELECT} WHERE q.id = ? LIMIT 1`).bind(id).first<Row>();
    matchedBy = "id";
  } else {
    return apiError("יש לספק קובץ או מזהה מסמך תקין");
  }

  if (!row) {
    const none: VerifyDocumentResult = { found: false };
    return json(none);
  }

  const result: VerifyDocumentResult = {
    found: true,
    matchedBy,
    documentId: row.id,
    title: row.title,
    status: row.status,
    signerName: row.signer_name,
    signerEmailMasked: row.signer_email ? maskEmail(row.signer_email) : null,
    signedAt: row.signed_at,
    emailVerified: !!row.email_verified_at,
    signedSha256: row.signed_sha256,
    originalSha256: row.original_sha256,
  };
  return json(result);
};
