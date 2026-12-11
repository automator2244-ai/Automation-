// Document completion, in small staged steps.
//
// The legally important act (verified identity + consent + signature + audit
// trail) is committed by /api/sign in a light request. The signed PDF and its
// Certificate of Completion are then produced here, ONE step per request, so
// each request stays inside Cloudflare's free-plan CPU budget:
//
//   stamp       -> original + both signatures + captions + Document ID
//   certificate -> the Certificate of Completion pages (text only)
//   assemble    -> merge + place signature images + metadata, store the
//                  final signed.pdf and its SHA-256 fingerprint
//   deliver     -> email the signed copy to the owner and the signer
//
// Intermediate results live in R2 (quotes/<id>/work/...). Every step is
// idempotent and guarded by a short lock, so it is safe to call repeatedly
// (client loop, admin "complete now", automatic retries).
import type { Env } from "./util";
import { baseUrl } from "./util";
import { getQuoteById, getSignatureByQuoteId } from "./db";
import type { QuoteRow, SignatureRow } from "./db";
import { stampDocument, buildCertificate, assemblePdf } from "./pdf";
import type { SignedPdfInput, SignatureSlot } from "./pdf";
import { loadFonts } from "./fonts";
import { listEvents, logEvent, sha256Hex, bytesToBase64 } from "./evidence";
import { sendEmail, ownerSignedHtml, signerCopyHtml } from "./email";
import { CONSENT_TEXT, CONSENT_VERSION, maskEmail } from "../../shared/legal";
import type { FinalizeResult, FinalizeStage } from "../../shared/types";

const LOCK_STALE_MS = 45_000;

const workKey = (quoteId: string, name: string) => `quotes/${quoteId}/work/${name}`;
export const signedPdfKeyFor = (quoteId: string) => `quotes/${quoteId}/signed.pdf`;

export function isCompleted(sig: Pick<SignatureRow, "signed_pdf_key" | "delivered_at"> | null): boolean {
  return !!sig?.signed_pdf_key && !!sig.delivered_at;
}

// Which step runs next, judged from what already exists.
async function nextStage(env: Env, quote: QuoteRow, sig: SignatureRow): Promise<FinalizeStage> {
  if (sig.signed_pdf_key) return sig.delivered_at ? "done" : "deliver";
  const [stamped, cert] = await Promise.all([
    env.FILES.head(workKey(quote.id, "stamped.pdf")),
    env.FILES.head(workKey(quote.id, "certificate.pdf")),
  ]);
  if (!stamped) return "stamp";
  if (!cert) return "certificate";
  return "assemble";
}

// Runs the next pending step (at most one) and reports where things stand.
export async function finalizeStep(
  env: Env,
  request: Request,
  quoteId: string,
): Promise<FinalizeResult | { error: string; status: number }> {
  const quote = await getQuoteById(env, quoteId);
  if (!quote) return { error: "not found", status: 404 };
  const sig = await getSignatureByQuoteId(env, quoteId);
  if (!sig) return { error: "המסמך עדיין לא נחתם", status: 409 };

  const stage = await nextStage(env, quote, sig);
  if (stage === "done") return { done: true, stage };

  // One step at a time per document.
  const now = Date.now();
  const claim = await env.DB.prepare(
    "UPDATE signatures SET finalize_lock = ? WHERE id = ? AND (finalize_lock IS NULL OR finalize_lock < ?)",
  )
    .bind(now, sig.id, now - LOCK_STALE_MS)
    .run();
  if (!claim.meta.changes) return { done: false, stage, busy: true };

  try {
    // Re-check after taking the lock (another request may have just finished).
    const fresh = (await getSignatureByQuoteId(env, quoteId)) ?? sig;
    const current = await nextStage(env, quote, fresh);
    if (current === "stamp") await runStamp(env, request, quote, fresh);
    else if (current === "certificate") await runCertificate(env, request, quote, fresh);
    else if (current === "assemble") await runAssemble(env, quote, fresh);
    else if (current === "deliver") await runDeliver(env, request, quote, fresh);

    const after = (await getSignatureByQuoteId(env, quoteId)) ?? fresh;
    const next = await nextStage(env, quote, after);
    return { done: next === "done", stage: next };
  } catch (err) {
    console.error(`finalize ${stage} failed`, err);
    await logEvent(env, quote.id, "finalize_failed", null, `${stage}: ${String(err).slice(0, 160)}`);
    return { error: "השלמת המסמך נכשלה זמנית — מנסים שוב", status: 500 };
  } finally {
    await env.DB.prepare("UPDATE signatures SET finalize_lock = NULL WHERE id = ? AND finalize_lock = ?")
      .bind(sig.id, now)
      .run();
  }
}

// ---------------------------------------------------------------------------
// Steps

async function runStamp(env: Env, request: Request, quote: QuoteRow, sig: SignatureRow) {
  const input = await loadInput(env, request, quote, sig, { original: true });
  const stamped = await stampDocument(input);
  await env.FILES.put(workKey(quote.id, "stamped.pdf"), stamped.bytes, {
    httpMetadata: { contentType: "application/pdf" },
    customMetadata: {
      pageCount: String(stamped.pageCount),
      clientImage: stamped.images.client,
      adminImage: stamped.images.admin ?? "",
    },
  });
}

async function runCertificate(env: Env, request: Request, quote: QuoteRow, sig: SignatureRow) {
  const head = await env.FILES.head(workKey(quote.id, "stamped.pdf"));
  if (!head) throw new Error("stamped document missing");
  const pageCount = Number(head.customMetadata?.pageCount) || 1;
  const input = await loadInput(env, request, quote, sig, { original: false });
  const cert = await buildCertificate(input, pageCount);
  await env.FILES.put(workKey(quote.id, "certificate.pdf"), cert.bytes, {
    httpMetadata: { contentType: "application/pdf" },
    customMetadata: { slots: JSON.stringify(cert.slots) },
  });
}

async function runAssemble(env: Env, quote: QuoteRow, sig: SignatureRow) {
  const [stampedObj, certObj] = await Promise.all([
    env.FILES.get(workKey(quote.id, "stamped.pdf")),
    env.FILES.get(workKey(quote.id, "certificate.pdf")),
  ]);
  if (!stampedObj || !certObj) throw new Error("work files missing");
  const slots = JSON.parse(certObj.customMetadata?.slots || "[]") as SignatureSlot[];
  const signedPdf = await assemblePdf(
    {
      bytes: new Uint8Array(await stampedObj.arrayBuffer()),
      images: {
        client: stampedObj.customMetadata?.clientImage ?? "",
        admin: stampedObj.customMetadata?.adminImage || null,
      },
    },
    { bytes: new Uint8Array(await certObj.arrayBuffer()), slots },
    {
      title: quote.title,
      senderName: env.MAIL_FROM_NAME || "EZ.Path.AI",
      documentId: quote.id,
      originalSha256: sig.original_sha256 ?? "",
      client: { email: sig.signer_email, signedAt: sig.signed_at },
    },
  );
  const signedSha256 = await sha256Hex(signedPdf);
  const key = signedPdfKeyFor(quote.id);
  await env.FILES.put(key, signedPdf, { httpMetadata: { contentType: "application/pdf" } });
  await env.DB.prepare("UPDATE signatures SET signed_pdf_key = ?, signed_sha256 = ? WHERE id = ?")
    .bind(key, signedSha256, sig.id)
    .run();
  await logEvent(env, quote.id, "completed", null, `SHA-256 ${signedSha256.slice(0, 16)}…`);
  // Work files are no longer needed.
  await env.FILES.delete([workKey(quote.id, "stamped.pdf"), workKey(quote.id, "certificate.pdf")]);
}

async function runDeliver(env: Env, request: Request, quote: QuoteRow, sig: SignatureRow) {
  const obj = sig.signed_pdf_key ? await env.FILES.get(sig.signed_pdf_key) : null;
  if (!obj) throw new Error("signed document missing");
  const signedPdf = new Uint8Array(await obj.arrayBuffer());
  const verifyUrl = `${baseUrl(env, request)}/verify`;
  const signerName = sig.signer_name ?? sig.signer_email;
  const attachment = [{ filename: `${safeFileName(quote.title)} - חתום.pdf`, content: bytesToBase64(signedPdf) }];

  // Failures are recorded in the audit trail; delivery is not retried
  // automatically so nobody receives duplicates (the admin can resend).
  await Promise.all([
    sendEmail(env, {
      to: quote.notify_email,
      subject: `✅ נחתמה הצעת מחיר: ${quote.title}`,
      html: ownerSignedHtml({
        title: quote.title,
        signerName,
        signerEmail: sig.signer_email,
        signedAt: sig.signed_at,
        ip: sig.signer_ip,
        documentId: quote.id,
        verifyUrl,
      }),
      attachments: attachment,
    })
      .then(() => logEvent(env, quote.id, "email_owner", null, maskEmail(quote.notify_email)))
      .catch((err) => logEvent(env, quote.id, "email_failed", null, `owner: ${String(err).slice(0, 180)}`)),
    sendEmail(env, {
      to: sig.signer_email,
      subject: `המסמך החתום שלך: ${quote.title}`,
      html: signerCopyHtml({ title: quote.title, signerName, signedAt: sig.signed_at, documentId: quote.id, verifyUrl }),
      attachments: attachment,
    })
      .then(() => logEvent(env, quote.id, "email_signer", null, maskEmail(sig.signer_email)))
      .catch((err) => logEvent(env, quote.id, "email_failed", null, `signer: ${String(err).slice(0, 180)}`)),
  ]);
  await env.DB.prepare("UPDATE signatures SET delivered_at = ? WHERE id = ?")
    .bind(new Date().toISOString(), sig.id)
    .run();
}

// Re-send the signed copy (admin action), e.g. after a delivery failure.
export async function resendSignedCopy(env: Env, request: Request, quoteId: string): Promise<boolean> {
  const quote = await getQuoteById(env, quoteId);
  const sig = quote ? await getSignatureByQuoteId(env, quoteId) : null;
  if (!quote || !sig?.signed_pdf_key) return false;
  await runDeliver(env, request, quote, sig);
  return true;
}

// ---------------------------------------------------------------------------
// Inputs

async function loadInput(
  env: Env,
  request: Request,
  quote: QuoteRow,
  sig: SignatureRow,
  opts: { original: boolean },
): Promise<SignedPdfInput> {
  const [originalObj, sigObj, adminObj, fonts, events] = await Promise.all([
    opts.original ? env.FILES.get(quote.file_key) : Promise.resolve(null),
    env.FILES.get(sig.signature_key),
    quote.admin_signature_key ? env.FILES.get(quote.admin_signature_key) : Promise.resolve(null),
    loadFonts(env, request),
    opts.original ? Promise.resolve([]) : listEvents(env, quote.id),
  ]);
  if (opts.original && !originalObj) throw new Error("original document missing");
  if (!sigObj) throw new Error("signature image missing");

  const admin =
    adminObj && quote.admin_sig_x != null
      ? {
          png: new Uint8Array(await adminObj.arrayBuffer()),
          field: {
            page: quote.admin_sig_page ?? 1,
            x: quote.admin_sig_x,
            y: quote.admin_sig_y as number,
            w: quote.admin_sig_w as number,
            h: quote.admin_sig_h as number,
          },
          signedAt: quote.admin_signed_at ?? quote.created_at,
        }
      : null;

  const consentText = (sig.consent_text ?? CONSENT_TEXT).replace(/^\[[^\]]+\]\s*/, "");
  const consentVersion = /^\[([^\]]+)\]/.exec(sig.consent_text ?? "")?.[1] ?? CONSENT_VERSION;

  return {
    originalBytes: originalObj ? new Uint8Array(await originalObj.arrayBuffer()) : new Uint8Array(),
    fileType: quote.file_type,
    fonts,
    documentId: quote.id,
    title: quote.title,
    originalSha256: sig.original_sha256 ?? "",
    senderName: env.MAIL_FROM_NAME || "EZ.Path.AI",
    client: {
      png: new Uint8Array(await sigObj.arrayBuffer()),
      field: { page: quote.sig_page, x: quote.sig_x, y: quote.sig_y, w: quote.sig_w, h: quote.sig_h },
      name: sig.signer_name ?? sig.signer_email,
      email: sig.signer_email,
      method: sig.method,
      signedAt: sig.signed_at,
      emailVerifiedAt: sig.email_verified_at ?? sig.signed_at,
      ip: sig.signer_ip,
      userAgent: sig.user_agent,
    },
    admin,
    // The certificate's audit trail covers everything up to the signature;
    // internal completion/delivery events are recorded after it.
    events: events.filter(
      (e) => !e.event.startsWith("email_") && e.event !== "completed" && e.event !== "finalize_failed",
    ),
    consentText,
    consentVersion,
    verifyUrl: `${baseUrl(env, request)}/verify`,
  };
}

function safeFileName(title: string): string {
  return title.replace(/[^\p{L}\p{N}\-_ ]/gu, "").trim().slice(0, 60) || "signed-quote";
}
