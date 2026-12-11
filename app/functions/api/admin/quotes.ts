// GET  /api/admin/quotes  -> list all quotes (newest first)
// POST /api/admin/quotes  -> create a quote from a multipart upload
//   fields: file (File), title (string), field (JSON SignatureField)
import type { Env } from "../../lib/util";
import { json, apiError, uuid, randomToken, nowIso, baseUrl, dataUrlToBytes } from "../../lib/util";
import type { QuoteRow } from "../../lib/db";
import { clientMeta, logEvent, sha256Hex } from "../../lib/evidence";
import type { QuoteSummary, SignatureField, CreateQuoteResult } from "../../../shared/types";
import { sniffFile, isPng, cleanText } from "../../lib/security";

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_SIGNATURE_BYTES = 1_500_000;

export const onRequestGet: PagesFunction<Env> = async ({ env, request }) => {
  const { results } = await env.DB.prepare(
    `SELECT q.*, s.signer_email AS s_email, s.signer_name AS s_name, s.signed_at AS s_at
     FROM quotes q
     LEFT JOIN signatures s ON s.quote_id = q.id
     ORDER BY q.created_at DESC`,
  ).all<QuoteRow & { s_email: string | null; s_name: string | null; s_at: string | null }>();

  const base = baseUrl(env, request);
  const summaries: QuoteSummary[] = (results ?? []).map((q) => ({
    id: q.id,
    token: q.token,
    title: q.title,
    fileType: q.file_type,
    status: q.status,
    createdAt: q.created_at,
    viewedAt: q.viewed_at,
    signedAt: q.s_at,
    signerEmail: q.s_email,
    signerName: q.s_name,
    signUrl: `${base}/s/${q.token}`,
  }));
  return json({ quotes: summaries });
};

export const onRequestPost: PagesFunction<Env> = async ({ env, request }) => {
  const form = await request.formData();
  const fileEntry = form.get("file");
  const title = cleanText(String(form.get("title") ?? ""), 150);
  const fieldRaw = String(form.get("field") ?? "");
  const adminFieldRaw = String(form.get("adminField") ?? "");
  const adminSignatureDataUrl = String(form.get("adminSignatureDataUrl") ?? "");
  const adminMethod = form.get("adminMethod") === "type" ? "type" : "draw";

  // In the Workers runtime an uploaded file is a File/Blob; a text field is a
  // string. Guard on the string case, then treat the rest as a Blob.
  if (!fileEntry || typeof fileEntry === "string") return apiError("missing file");
  const file = fileEntry as unknown as Blob;
  if (!title) return apiError("missing title");

  // Box position as fractions of the page (0..1) on a real page number.
  const validField = (f: unknown): f is SignatureField => {
    if (!f || typeof f !== "object") return false;
    const r = f as Record<string, unknown>;
    const num = (k: string) => typeof r[k] === "number" && Number.isFinite(r[k] as number);
    if (!["x", "y", "w", "h"].every(num)) return false;
    const { x, y, w, h } = r as unknown as SignatureField;
    if (r.page !== undefined && !(Number.isInteger(r.page) && (r.page as number) >= 1 && (r.page as number) <= 1000)) {
      return false;
    }
    return x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 1.01 && y + h <= 1.01;
  };

  let field: SignatureField;
  try {
    field = JSON.parse(fieldRaw);
  } catch {
    return apiError("invalid field");
  }
  if (!validField(field)) return apiError("invalid field coordinates");

  // Optional admin signature box.
  let adminField: SignatureField | null = null;
  if (adminFieldRaw) {
    try {
      const parsed = JSON.parse(adminFieldRaw);
      if (validField(parsed)) adminField = parsed;
    } catch {
      /* ignore malformed admin field */
    }
  }

  if (file.size > MAX_FILE_BYTES) return apiError("הקובץ גדול מדי (עד 20MB)");
  const fileBytes = new Uint8Array(await file.arrayBuffer());
  // Trust the file's content, not its claimed type: PDF, PNG or JPEG only.
  const sniffed = sniffFile(fileBytes);
  if (!sniffed) return apiError("סוג קובץ לא נתמך — יש להעלות PDF, PNG או JPG");
  const fileType = sniffed.fileType;

  const id = uuid();
  const token = randomToken();
  const createdAt = nowIso();
  const fileKey = `quotes/${id}/original.${sniffed.ext}`;

  // Digital fingerprint of the original, re-checked at signing time.
  const originalSha256 = await sha256Hex(fileBytes);

  let adminSigBytes: Uint8Array | null = null;
  if (adminField && adminSignatureDataUrl) {
    if (!adminSignatureDataUrl.startsWith("data:image/png") || adminSignatureDataUrl.length > MAX_SIGNATURE_BYTES * 1.4) {
      return apiError("invalid admin signature");
    }
    adminSigBytes = dataUrlToBytes(adminSignatureDataUrl).bytes;
    if (!isPng(adminSigBytes) || adminSigBytes.length > MAX_SIGNATURE_BYTES) return apiError("invalid admin signature");
  }

  await env.FILES.put(fileKey, fileBytes, {
    httpMetadata: { contentType: sniffed.contentType },
  });

  // Store the admin's own signature (if they signed their box now).
  let adminSignatureKey: string | null = null;
  if (adminSigBytes) {
    adminSignatureKey = `quotes/${id}/admin-signature.png`;
    await env.FILES.put(adminSignatureKey, adminSigBytes, { httpMetadata: { contentType: "image/png" } });
  }

  await env.DB.prepare(
    `INSERT INTO quotes
      (id, token, title, file_key, file_type, sig_page, sig_x, sig_y, sig_w, sig_h,
       admin_sig_page, admin_sig_x, admin_sig_y, admin_sig_w, admin_sig_h, admin_signature_key, admin_sig_method,
       status, notify_email, created_at, original_sha256, admin_signed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?, ?, ?)`,
  )
    .bind(
      id,
      token,
      title,
      fileKey,
      fileType,
      field.page || 1,
      field.x,
      field.y,
      field.w,
      field.h,
      adminField ? adminField.page || 1 : null,
      adminField ? adminField.x : null,
      adminField ? adminField.y : null,
      adminField ? adminField.w : null,
      adminField ? adminField.h : null,
      adminSignatureKey,
      adminSignatureKey ? adminMethod : null,
      env.NOTIFY_EMAIL,
      createdAt,
      originalSha256,
      adminSignatureKey ? createdAt : null,
    )
    .run();

  const meta = clientMeta(request);
  await logEvent(env, id, "created", meta, undefined, createdAt);
  if (adminSignatureKey) await logEvent(env, id, "admin_signed", meta, undefined, createdAt);

  const result: CreateQuoteResult = {
    id,
    token,
    signUrl: `${baseUrl(env, request)}/s/${token}`,
  };
  return json(result, 201);
};
