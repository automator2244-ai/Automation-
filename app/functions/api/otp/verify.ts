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

  // Idempotent: already verified and not yet used.
  if (row.verified_at && row.verify_token && !row.used_at) {
    const result: VerifyOtpResult = { ok: true, verifyToken: row.verify_token };
    return json(result);
  }
  if (row.used_at) return apiError("הקוד כבר נוצל. בקשו קוד חדש.", 410);
  if (Date.now() > Date.parse(row.expires_at)) return apiError("תוקף הקוד פג. בקשו קוד חדש.", 410);
  if (row.attempts >= MAX_ATTEMPTS) return apiError("יותר מדי ניסיונות שגויים. בקשו קוד חדש.", 429);

  const meta = clientMeta(request);
  const expected = await otpHash(quote.id, row.id, code);
  if (!timingSafeEqual(expected, row.code_hash)) {
    await env.DB.prepare("UPDATE email_verifications SET attempts = attempts + 1 WHERE id = ?").bind(row.id).run();
    await logEvent(env, quote.id, "otp_failed", meta, maskEmail(row.email));
    const left = MAX_ATTEMPTS - (row.attempts + 1);
    return json(
      { error: left > 0 ? `הקוד שגוי. נותרו ${left} ניסיונות.` : "הקוד שגוי. בקשו קוד חדש.", attemptsLeft: left },
      400,
    );
  }

  const verifyToken = randomToken(32);
  const verifiedAt = nowIso();
  await env.DB.prepare("UPDATE email_verifications SET verified_at = ?, verify_token = ? WHERE id = ?")
    .bind(verifiedAt, verifyToken, row.id)
    .run();
  await logEvent(env, quote.id, "otp_verified", meta, `${row.signer_name} <${maskEmail(row.email)}>`, verifiedAt);

  const result: VerifyOtpResult = { ok: true, verifyToken };
  return json(result);
};
