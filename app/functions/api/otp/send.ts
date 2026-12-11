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
import { isDev, cleanText } from "../../lib/security";

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_S = 45;

export const onRequestPost: PagesFunction<Env> = async ({ env, request }) => {
  let body: SendOtpPayload;
  try {
    body = await request.json();
  } catch {
    return apiError("invalid body");
  }

  const email = String(body.email ?? "").trim().toLowerCase();
  const name = cleanText(String(body.name ?? ""), 200);
  if (!body.token || typeof body.token !== "string") return apiError("missing token");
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
  // Daily caps: stop anyone holding a link from mass-mailing codes, and keep
  // the free email quota (100/day) for real signers and signed copies.
  if (
    !(await rateLimit(env, `otp-quote-day:${quote.id}`, 20, 86400)) ||
    !(await rateLimit(env, "otp-all-day", 60, 86400))
  ) {
    return apiError("הגענו למכסת קודי האימות להיום. נסו שוב מחר או פנו לשולח המסמך.", 429);
  }

  await purgeStale(env);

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
    ...(isDev(env, request) ? { devCode: code } : {}),
  };
  return json(result);
};

// Data minimisation: drop rate-limit windows older than two days and code
// requests that never led to a signature after 30 days (they hold a name,
// email and IP). Verifications used for a signature are kept as evidence.
async function purgeStale(env: Env): Promise<void> {
  try {
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM rate_limits WHERE window_start < ?").bind(Math.floor(now / 1000) - 2 * 86400),
      env.DB.prepare("DELETE FROM email_verifications WHERE used_at IS NULL AND created_at < ?").bind(
        new Date(now - 30 * 86400 * 1000).toISOString(),
      ),
    ]);
  } catch (err) {
    console.error("purge failed", err);
  }
}
