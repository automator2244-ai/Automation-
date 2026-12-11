// POST /api/sign  -> legally-documented signature.
// Requires a fresh email verification (verifyToken from /api/otp/verify) and
// explicit consent. Verifies the original document's integrity, stores the
// signature image and all evidence, and locks the quote — atomically, in one
// light request. The signed PDF + Certificate of Completion are then produced
// by /api/sign/finalize in small steps (see lib/finalize.ts), which also
// emails the signed copy to BOTH the owner and the signer's verified address.
// Public (token-gated) endpoint.
import type { Env } from "../lib/util";
import { json, apiError, uuid, nowIso, dataUrlToBytes } from "../lib/util";
import { getQuoteByToken, getSignatureByQuoteId } from "../lib/db";
import type { VerificationRow } from "../lib/db";
import { clientMeta, logEvent, sha256Hex } from "../lib/evidence";
import { isPng } from "../lib/security";
import { CONSENT_TEXT, CONSENT_VERSION, maskEmail } from "../../shared/legal";
import type { SubmitSignaturePayload, SubmitSignatureResult } from "../../shared/types";

const VERIFICATION_MAX_AGE_MS = 30 * 60 * 1000;
const MAX_SIGNATURE_BYTES = 1_500_000;

export const onRequestPost: PagesFunction<Env> = async ({ env, request }) => {
  let body: SubmitSignaturePayload;
  try {
    body = await request.json();
  } catch {
    return apiError("invalid body");
  }

  if (!body.token || !body.verifyToken) return apiError("נדרש אימות זהות לפני החתימה", 401);
  if (body.consent !== true) return apiError("נדרש אישור הצהרת החותם");
  if (body.consentVersion !== CONSENT_VERSION) return apiError("נוסח ההצהרה עודכן — רעננו את הדף", 409);
  if (body.method !== "draw" && body.method !== "type") return apiError("invalid method");
  if (
    typeof body.signatureDataUrl !== "string" ||
    !body.signatureDataUrl.startsWith("data:image/png") ||
    body.signatureDataUrl.length > MAX_SIGNATURE_BYTES * 1.4
  ) {
    return apiError("invalid signature");
  }
  if (typeof body.token !== "string" || typeof body.verifyToken !== "string") return apiError("invalid body");

  const quote = await getQuoteByToken(env, body.token);
  if (!quote) return apiError("not found", 404);
  if (quote.status === "signed" || (await getSignatureByQuoteId(env, quote.id))) {
    return apiError("המסמך כבר נחתם", 409);
  }

  // ---- identity: the verification must be fresh, unused and for this quote ----
  const verification = await env.DB.prepare(
    "SELECT * FROM email_verifications WHERE verify_token = ? AND quote_id = ?",
  )
    .bind(body.verifyToken, quote.id)
    .first<VerificationRow>();
  if (!verification || !verification.verified_at) return apiError("אימות הזהות לא נמצא — אמתו שוב", 401);
  if (verification.used_at) return apiError("אימות זה כבר נוצל — אמתו שוב", 401);
  if (Date.now() - Date.parse(verification.verified_at) > VERIFICATION_MAX_AGE_MS) {
    return apiError("תוקף האימות פג — אמתו שוב", 401);
  }

  // Claim the verification atomically (prevents double submission).
  const signedAt = nowIso();
  const claim = await env.DB.prepare(
    "UPDATE email_verifications SET used_at = ? WHERE id = ? AND used_at IS NULL",
  )
    .bind(signedAt, verification.id)
    .run();
  if (!claim.meta.changes) return apiError("אימות זה כבר נוצל — אמתו שוב", 409);
  const release = () =>
    env.DB.prepare("UPDATE email_verifications SET used_at = NULL WHERE id = ?").bind(verification.id).run();

  const meta = clientMeta(request);
  const signerEmail = verification.email;
  const signerName = verification.signer_name;

  try {
    // ---- signature image ----
    const { bytes: sigBytes } = dataUrlToBytes(body.signatureDataUrl);
    if (sigBytes.length > MAX_SIGNATURE_BYTES || !isPng(sigBytes)) {
      await release();
      return apiError("invalid signature image");
    }

    // ---- document integrity: what is signed == what was uploaded ----
    const original = await env.FILES.get(quote.file_key);
    if (!original) {
      await release();
      return apiError("quote file missing", 500);
    }
    const originalBytes = new Uint8Array(await original.arrayBuffer());
    const originalSha256 = await sha256Hex(originalBytes);
    if (quote.original_sha256 && quote.original_sha256 !== originalSha256) {
      await logEvent(env, quote.id, "integrity_failed", meta, "original document fingerprint mismatch");
      await release();
      return apiError("בדיקת שלמות המסמך נכשלה — לא ניתן לחתום", 409);
    }

    // ---- store the signature image ----
    const signatureKey = `signatures/${quote.id}/signature.png`;
    await env.FILES.put(signatureKey, sigBytes, { httpMetadata: { contentType: "image/png" } });

    // ---- lock the quote and record the evidence in ONE transaction ----
    // The INSERT only happens if this request is the one that flipped the
    // quote to 'signed' (changes() = 1), so a quote can never end up signed
    // without its evidence, nor signed twice.
    const [, inserted] = await env.DB.batch([
      env.DB.prepare(
        "UPDATE quotes SET status = 'signed', original_sha256 = ? WHERE id = ? AND status != 'signed'",
      ).bind(originalSha256, quote.id),
      env.DB.prepare(
        `INSERT INTO signatures
          (id, quote_id, signer_email, signer_name, method, signature_key, signed_pdf_key, signed_at,
           signer_ip, user_agent, client_wants_copy, email_verified_at, verification_method, consent_text,
           original_sha256, signed_sha256)
         SELECT ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 1, ?, 'email-otp', ?, ?, NULL
         WHERE changes() = 1`,
      ).bind(
        uuid(),
        quote.id,
        signerEmail,
        signerName,
        body.method,
        signatureKey,
        signedAt,
        meta.ip,
        meta.userAgent,
        verification.verified_at,
        `[${CONSENT_VERSION}] ${CONSENT_TEXT}`,
        originalSha256,
      ),
    ]);
    if (!inserted.meta.changes) {
      await release();
      return apiError("המסמך כבר נחתם", 409);
    }

    await logEvent(env, quote.id, "signed", meta, `${signerName} <${maskEmail(signerEmail)}>`, signedAt);

    const result: SubmitSignatureResult = {
      ok: true,
      signedAt,
      documentId: quote.id,
      emailedTo: maskEmail(signerEmail),
    };
    return json(result);
  } catch (err) {
    console.error("sign failed", err);
    await release();
    return apiError("אירעה שגיאה בשמירת החתימה. נסו שוב.", 500);
  }
};
