// GET    /api/admin/quote?id=<id>  -> full detail incl. signature audit trail
// DELETE /api/admin/quote?id=<id>  -> permanently delete the quote + its files
import type { Env } from "../../lib/util";
import { json, apiError, baseUrl } from "../../lib/util";
import { getQuoteById, getSignatureByQuoteId } from "../../lib/db";
import { listEvents } from "../../lib/evidence";

export const onRequestGet: PagesFunction<Env> = async ({ env, request }) => {
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return apiError("missing id");

  const quote = await getQuoteById(env, id);
  if (!quote) return apiError("not found", 404);

  const sig = await getSignatureByQuoteId(env, id);
  const base = baseUrl(env, request);
  const events = await listEvents(env, id);

  return json({
    id: quote.id,
    token: quote.token,
    title: quote.title,
    fileType: quote.file_type,
    status: quote.status,
    field: {
      page: quote.sig_page,
      x: quote.sig_x,
      y: quote.sig_y,
      w: quote.sig_w,
      h: quote.sig_h,
    },
    createdAt: quote.created_at,
    viewedAt: quote.viewed_at,
    originalSha256: quote.original_sha256,
    adminSignedAt: quote.admin_signed_at,
    events,
    signUrl: `${base}/s/${quote.token}`,
    fileUrl: `${base}/api/admin/file?id=${quote.id}&kind=original`,
    signature: sig
      ? {
          signerEmail: sig.signer_email,
          signerName: sig.signer_name,
          method: sig.method,
          signedAt: sig.signed_at,
          signerIp: sig.signer_ip,
          userAgent: sig.user_agent,
          clientWantsCopy: !!sig.client_wants_copy,
          emailVerifiedAt: sig.email_verified_at,
          verificationMethod: sig.verification_method,
          consentText: sig.consent_text,
          originalSha256: sig.original_sha256,
          signedSha256: sig.signed_sha256,
          completed: !!sig.signed_pdf_key,
          deliveredAt: sig.delivered_at,
          signedPdfUrl: sig.signed_pdf_key
            ? `${base}/api/admin/file?id=${quote.id}&kind=signed`
            : null,
        }
      : null,
  });
};

export const onRequestDelete: PagesFunction<Env> = async ({ env, request }) => {
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return apiError("missing id");

  const quote = await getQuoteById(env, id);
  if (!quote) return apiError("not found", 404);

  const sig = await getSignatureByQuoteId(env, id);

  // Remove all stored files for this quote (best-effort): the known keys plus
  // anything else under its folders (e.g. leftovers of an interrupted step).
  const keys = new Set(
    [
      quote.file_key,
      quote.admin_signature_key,
      sig?.signature_key,
      sig?.signed_pdf_key,
      `quotes/${id}/work/stamped.pdf`,
      `quotes/${id}/work/certificate.pdf`,
    ].filter((k): k is string => !!k),
  );
  for (const prefix of [`quotes/${id}/`, `signatures/${id}/`]) {
    try {
      const listed = await env.FILES.list({ prefix });
      for (const o of listed.objects) keys.add(o.key);
    } catch {
      /* best-effort */
    }
  }
  await Promise.all([...keys].map((k) => env.FILES.delete(k).catch(() => {})));

  await env.DB.batch([
    env.DB.prepare("DELETE FROM signatures WHERE quote_id = ?").bind(id),
    env.DB.prepare("DELETE FROM audit_events WHERE quote_id = ?").bind(id),
    env.DB.prepare("DELETE FROM email_verifications WHERE quote_id = ?").bind(id),
    env.DB.prepare("DELETE FROM quotes WHERE id = ?").bind(id),
    env.DB.prepare("DELETE FROM rate_limits WHERE key IN (?, ?, ?)").bind(
      `otp-quote:${id}`,
      `otp-quote-day:${id}`,
      `finalize:${id}`,
    ),
  ]);

  return json({ ok: true });
};
