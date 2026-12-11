// POST /api/otp/verify  { token, verificationId, code }
// Checks the one-time code. On success issues a random verifyToken that the
// signing request must present (binds the signature to the verified email).
import type { Env } from "../../lib/util";
import { json, apiError, nowIso, randomToken } from "../../lib/util";
import { getQuoteByToken } from "../../lib/db";
import type { VerificationRow } from "../../lib/db";
import { clientMeta, logEvent, otpHash } from "../../lib/evidence";
import { timingSafeEqual } from "../../lib/auth";
import { maskEmail } from "../../../shared/legal";
import type { VerifyOtpPayload, VerifyOtpResult } from "../../../shared/types";

const MAX_ATTEMPTS = 5;

export const onRequestPost: PagesFunction<Env> = async ({ env, request }) => {
  let body: VerifyOtpPayload;
  try {
    body = await request.json();
  } catch {
    return apiError("invalid body");
  }
  if (!body.token || !body.verificationId) return apiError("missing fields");
  const code = String(body.code ?? "").replace(/\D/g, "");
  if (code.length !== 6) return apiError("יש להזין קוד בן 6 ספרות");

  const quote = await getQuoteByToken(env, body.token);
  if (!quote) return apiError("not found", 404);
  if (quote.status === "signed") return apiError("המסמך כבר נחתם", 409);

  const row = await env.DB.prepare("SELECT * FROM email_verifications WHERE id = ? AND quote_id = ?")
    .bind(body.verificationId, quote.id)
    .first<VerificationRow>();
  if (!row) return apiError("הקוד לא נמצא. בקשו קוד חדש.", 404);

  if (row.used_at) return apiError("הקוד כבר נוצל. בקשו קוד חדש.", 410);
  if (!row.verified_at && Date.now() > Date.parse(row.expires_at)) {
    return apiError("תוקף הקוד פג. בקשו קוד חדש.", 410);
  }

  // Count the attempt atomically BEFORE checking the code, so parallel
  // requests cannot exceed MAX_ATTEMPTS guesses per code.
  const attempt = await env.DB.prepare(
    "UPDATE email_verifications SET attempts = attempts + 1 WHERE id = ? AND attempts < ?",
  )
    .bind(row.id, MAX_ATTEMPTS)
    .run();
  if (!attempt.meta.changes) return apiError("יותר מדי ניסיונות שגויים. בקשו קוד חדש.", 429);

  const meta = clientMeta(request);
  const expected = await otpHash(quote.id, row.id, code);
  if (!timingSafeEqual(expected, row.code_hash)) {
    await logEvent(env, quote.id, "otp_failed", meta, maskEmail(row.email));
    const left = MAX_ATTEMPTS - (row.attempts + 1);
    return json(
      { error: left > 0 ? `הקוד שגוי. נותרו ${left} ניסיונות.` : "הקוד שגוי. בקשו קוד חדש.", attemptsLeft: left },
      400,
    );
  }

  // Correct code for an already-verified (unused) code: idempotent.
  if (row.verified_at && row.verify_token) {
    const again: VerifyOtpResult = { ok: true, verifyToken: row.verify_token };
    return json(again);
  }

  let verifyToken = randomToken(32);
  const verifiedAt = nowIso();
  const set = await env.DB.prepare(
    "UPDATE email_verifications SET verified_at = ?, verify_token = ? WHERE id = ? AND verified_at IS NULL",
  )
    .bind(verifiedAt, verifyToken, row.id)
    .run();
  if (!set.meta.changes) {
    // A parallel request verified it first; return that token.
    const cur = await env.DB.prepare("SELECT verify_token FROM email_verifications WHERE id = ?")
      .bind(row.id)
      .first<{ verify_token: string | null }>();
    if (!cur?.verify_token) return apiError("האימות נכשל. נסו שוב.", 409);
    verifyToken = cur.verify_token;
  } else {
    await logEvent(env, quote.id, "otp_verified", meta, `${row.signer_name} <${maskEmail(row.email)}>`, verifiedAt);
  }

  const result: VerifyOtpResult = { ok: true, verifyToken };
  return json(result);
};
