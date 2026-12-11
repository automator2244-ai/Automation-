// POST /api/otp/send  { token, email, name }
// Starts signer identity verification: emails a 6-digit one-time code.
// Protected by a per-quote cooldown + hourly caps (per quote and per IP).
import type { Env } from "../../lib/util";
import { json, apiError, uuid, nowIso, isValidEmail } from "../../lib/util";
import { getQuoteByToken } from "../../lib/db";
import { clientMeta, logEvent, rateLimit, generateOtp, otpHash } from "../../lib/evidence";
import { sendEmail, otpHtml } from "../../lib/email";
import { maskEmail } from "../../../shared/legal";
import type { SendOtpPayload, SendOtpResult } from "../../../shared/types";

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_S = 45;

export const onRequestPost: PagesFunction<Env> = async ({ env, request }) => {
  let body: SendOtpPayload;
  try {
    body = await request.json();
  } catch {
    return apiError("invalid body");
  }

  const email = (body.email ?? "").trim().toLowerCase();
  const name = (body.name ?? "").replace(/\s+/g, " ").trim();
  if (!body.token) return apiError("missing token");
  if (!isValidEmail(email) || email.length > 254) return apiError("כתובת אימייל לא תקינה");
  if (name.length < 3 || name.length > 80 || !name.includes(" ")) {
    return apiError("נא להזין שם מלא (שם פרטי ושם משפחה)");
  }

  const quote = await getQuoteByToken(env, body.token);
  if (!quote) return apiError("not found", 404);
  if (quote.status === "signed") return apiError("המסמך כבר נחתם", 409);

  const meta = clientMeta(request);

  // Cooldown between sends (checked before consuming the hourly quota).
  const last = await env.DB.prepare(
    "SELECT created_at FROM email_verifications WHERE quote_id = ? ORDER BY created_at DESC LIMIT 1",
  )
    .bind(quote.id)
    .first<{ created_at: string }>();
  if (last) {
    const elapsed = (Date.now() - Date.parse(last.created_at)) / 1000;
    if (elapsed < RESEND_COOLDOWN_S) {
      const wait = Math.ceil(RESEND_COOLDOWN_S - elapsed);
      return json({ error: `אפשר לבקש קוד חדש בעוד ${wait} שניות`, retryAfter: wait }, 429);
    }
  }

  if (!(await rateLimit(env, `otp-quote:${quote.id}`, 6, 3600))) {
    return apiError("יותר מדי בקשות קוד. נסו שוב בעוד שעה.", 429);
  }
  if (meta.ip && !(await rateLimit(env, `otp-ip:${meta.ip}`, 15, 3600))) {
    return apiError("יותר מדי בקשות קוד. נסו שוב בעוד שעה.", 429);
  }

  const id = uuid();
  const code = generateOtp();
  const createdAt = nowIso();
  const expiresAt = new Date(Date.now() + CODE_TTL_MS).toISOString();

  await env.DB.prepare(
    `INSERT INTO email_verifications
      (id, quote_id, email, signer_name, code_hash, expires_at, attempts, created_at, ip, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
  )
    .bind(id, quote.id, email, name, await otpHash(quote.id, id, code), expiresAt, createdAt, meta.ip, meta.userAgent)
    .run();

  try {
    await sendEmail(env, {
      to: email,
      subject: `קוד אימות לחתימה: ${code}`,
      html: otpHtml({ code, title: quote.title, name }),
    });
  } catch (err) {
    console.error("otp email failed", err);
    await env.DB.prepare("DELETE FROM email_verifications WHERE id = ?").bind(id).run();
    return apiError("שליחת קוד האימות נכשלה. בדקו את כתובת האימייל ונסו שוב.", 502);
  }

  await logEvent(env, quote.id, "otp_sent", meta, `${name} <${maskEmail(email)}>`, createdAt);

  const result: SendOtpResult = {
    ok: true,
    verificationId: id,
    maskedEmail: maskEmail(email),
    expiresAt,
    resendAfterSeconds: RESEND_COOLDOWN_S,
    ...(env.DEV_MODE ? { devCode: code } : {}),
  };
  return json(result);
};
