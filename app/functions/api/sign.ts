// POST /api/sign  -> legally-documented signature.
// Requires a fresh email verification (verifyToken from /api/otp/verify) and
// explicit consent. Verifies the original document's integrity, builds the
// signed PDF + Certificate of Completion, stores fingerprints and evidence,
// locks the quote, and emails the signed copy to BOTH the owner and the
// signer's verified address. Public (token-gated) endpoint.
import type { Env } from "../lib/util";
import { json, apiError, uuid, nowIso, dataUrlToBytes, baseUrl } from "../lib/util";
import { getQuoteByToken, getSignatureByQuoteId } from "../lib/db";
import type { VerificationRow } from "../lib/db";
import { buildSignedPdf } from "../lib/pdf";
import { loadFonts } from "../lib/fonts";
import { clientMeta, logEvent, listEvents, sha256Hex, bytesToBase64 } from "../lib/evidence";
import { sendEmail, ownerSignedHtml, signerCopyHtml } from "../lib/email";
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
  if (!body.signatureDataUrl?.startsWith("data:image/png")) return apiError("invalid signature");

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

    // ---- admin (sender) signature, if any ----
    let admin = null;
    if (quote.admin_signature_key && quote.admin_sig_x != null) {
      const obj = await env.FILES.get(quote.admin_signature_key);
      if (obj) {
        admin = {
          png: new Uint8Array(await obj.arrayBuffer()),
          field: {
            page: quote.admin_sig_page ?? 1,
            x: quote.admin_sig_x,
            y: quote.admin_sig_y as number,
            w: quote.admin_sig_w as number,
            h: quote.admin_sig_h as number,
          },
          signedAt: quote.admin_signed_at ?? quote.created_at,
        };
      }
    }

    // ---- audit trail up to and including this signature ----
    const events = await listEvents(env, quote.id);
    events.push({ event: "signed", at: signedAt, ip: meta.ip, userAgent: meta.userAgent, detail: null });

    const base = baseUrl(env, request);
    const verifyUrl = `${base}/verify`;
    const signedPdf = await buildSignedPdf({
      originalBytes,
      fileType: quote.file_type,
      fonts: await loadFonts(env, request),
      documentId: quote.id,
      title: quote.title,
      originalSha256,
      senderName: env.MAIL_FROM_NAME || "EZ.Path.AI",
      client: {
        png: sigBytes,
        field: { page: quote.sig_page, x: quote.sig_x, y: quote.sig_y, w: quote.sig_w, h: quote.sig_h },
        name: signerName,
        email: signerEmail,
        method: body.method,
        signedAt,
        emailVerifiedAt: verification.verified_at,
        ip: meta.ip,
        userAgent: meta.userAgent,
      },
      admin,
      events,
      consentText: CONSENT_TEXT,
      consentVersion: CONSENT_VERSION,
      verifyUrl,
    });
    const signedSha256 = await sha256Hex(signedPdf);

    // ---- store files ----
    const signatureKey = `signatures/${quote.id}/signature.png`;
    const signedPdfKey = `quotes/${quote.id}/signed.pdf`;
    await env.FILES.put(signatureKey, sigBytes, { httpMetadata: { contentType: "image/png" } });
    await env.FILES.put(signedPdfKey, signedPdf, { httpMetadata: { contentType: "application/pdf" } });

    // ---- lock the quote atomically, then record the evidence ----
    const lock = await env.DB.prepare(
      "UPDATE quotes SET status = 'signed', original_sha256 = ? WHERE id = ? AND status != 'signed'",
    )
      .bind(originalSha256, quote.id)
      .run();
    if (!lock.meta.changes) {
      await release();
      return apiError("המסמך כבר נחתם", 409);
    }

    await env.DB.prepare(
      `INSERT INTO signatures
        (id, quote_id, signer_email, signer_name, method, signature_key, signed_pdf_key, signed_at,
         signer_ip, user_agent, client_wants_copy, email_verified_at, verification_method, consent_text,
         original_sha256, signed_sha256)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'email-otp', ?, ?, ?)`,
    )
      .bind(
        uuid(),
        quote.id,
        signerEmail,
        signerName,
        body.method,
        signatureKey,
        signedPdfKey,
        signedAt,
        meta.ip,
        meta.userAgent,
        verification.verified_at,
        `[${CONSENT_VERSION}] ${CONSENT_TEXT}`,
        originalSha256,
        signedSha256,
      )
      .run();

    await logEvent(env, quote.id, "signed", meta, `${signerName} <${maskEmail(signerEmail)}>`, signedAt);

    // ---- deliver the signed copy to both parties ----
    const pdfBase64 = bytesToBase64(signedPdf);
    const attachment = [{ filename: `${safeFileName(quote.title)} - חתום.pdf`, content: pdfBase64 }];
    await Promise.all([
      sendEmail(env, {
        to: quote.notify_email,
        subject: `✅ נחתמה הצעת מחיר: ${quote.title}`,
        html: ownerSignedHtml({
          title: quote.title,
          signerName,
          signerEmail,
          signedAt,
          ip: meta.ip,
          documentId: quote.id,
          verifyUrl,
        }),
        attachments: attachment,
      })
        .then(() => logEvent(env, quote.id, "email_owner", null, maskEmail(quote.notify_email)))
        .catch((err) => {
          console.error("owner email failed", err);
          return logEvent(env, quote.id, "email_failed", null, `owner: ${String(err).slice(0, 180)}`);
        }),
      sendEmail(env, {
        to: signerEmail,
        subject: `המסמך החתום שלך: ${quote.title}`,
        html: signerCopyHtml({ title: quote.title, signerName, signedAt, documentId: quote.id, verifyUrl }),
        attachments: attachment,
      })
        .then(() => logEvent(env, quote.id, "email_signer", null, maskEmail(signerEmail)))
        .catch((err) => {
          console.error("signer email failed", err);
          return logEvent(env, quote.id, "email_failed", null, `signer: ${String(err).slice(0, 180)}`);
        }),
    ]);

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

function isPng(b: Uint8Array): boolean {
  return b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
}

function safeFileName(title: string): string {
  return title.replace(/[^\p{L}\p{N}\-_ ]/gu, "").trim().slice(0, 60) || "signed-quote";
}
