// Transactional email via Resend. Hebrew RTL templates in the EZ.Path.AI brand.
import type { Env } from "./util";
import { resendApiKey } from "./util";

interface Attachment {
  filename: string;
  content: string; // base64
}

interface SendArgs {
  to: string | string[];
  subject: string;
  html: string;
  attachments?: Attachment[];
}

export async function sendEmail(env: Env, args: SendArgs): Promise<void> {
  // In local dev without a key we skip real sending but log to the console so
  // the flow can be exercised end-to-end. In production a missing key is a real
  // error — surface it instead of pretending the mail was sent.
  const apiKey = resendApiKey(env);
  if (!apiKey) {
    if (env.DEV_MODE) {
      console.log("[email:skipped-no-key]", args.subject, "->", args.to);
      return;
    }
    throw new Error("RESEND_API_KEY not configured");
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      from: `${env.MAIL_FROM_NAME} <${env.MAIL_FROM}>`,
      to: Array.isArray(args.to) ? args.to : [args.to],
      subject: args.subject.replace(/[\r\n\t]+/g, " "),
      html: args.html,
      attachments: args.attachments,
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Resend failed (${res.status}): ${body}`);
  }
}

function shell(bodyHtml: string): string {
  return `<!doctype html><html lang="he" dir="rtl"><body style="margin:0;background:#f0fdf4;font-family:Heebo,Arial,Helvetica,sans-serif;color:#0f172a">
  <div style="max-width:560px;margin:0 auto;padding:32px 20px">
    <div style="background:#fff;border:1px solid #bbf7d0;border-radius:16px;overflow:hidden">
      <div style="background:linear-gradient(135deg,#22c55e,#16a34a);padding:20px 28px">
        <span style="color:#fff;font-size:20px;font-weight:700;letter-spacing:.5px">EZ.Path.AI</span>
      </div>
      <div style="padding:28px">${bodyHtml}</div>
    </div>
    <p style="text-align:center;color:#64748b;font-size:12px;margin-top:16px">הודעה זו נשלחה אוטומטית ממערכת החתימות של EZ.Path.AI</p>
  </div></body></html>`;
}

const row = (label: string, value: string) =>
  `<tr><td style="padding:7px 0;color:#64748b;white-space:nowrap;vertical-align:top">${label}</td><td style="padding:7px 12px 7px 0;font-weight:600;word-break:break-all">${escapeHtml(value)}</td></tr>`;

function whenIL(iso: string): string {
  return new Date(iso).toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" });
}

// One-time verification code sent to the signer.
export function otpHtml(opts: { code: string; title: string; name: string }): string {
  return shell(`
    <h2 style="margin:0 0 8px;font-size:22px">קוד האימות שלך</h2>
    <p style="margin:0 0 18px;color:#475569">שלום ${escapeHtml(opts.name)}, זה הקוד לאימות זהותך לצורך חתימה על <strong>${escapeHtml(opts.title)}</strong>:</p>
    <div style="font-size:34px;font-weight:800;letter-spacing:10px;text-align:center;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;padding:16px 0;color:#15803d;direction:ltr">${escapeHtml(opts.code)}</div>
    <p style="margin:18px 0 0;color:#64748b;font-size:13px">הקוד תקף ל-10 דקות. אם לא ביקשת לחתום על מסמך — אפשר להתעלם מהודעה זו. לעולם אל תמסור/י את הקוד לאחרים.</p>
  `);
}

// Sent to the business owner whenever a quote is signed.
export function ownerSignedHtml(opts: {
  title: string;
  signerName: string;
  signerEmail: string;
  signedAt: string;
  ip?: string | null;
  documentId: string;
  verifyUrl: string;
}): string {
  return shell(`
    <h2 style="margin:0 0 8px;font-size:22px">✅ הצעת מחיר נחתמה</h2>
    <p style="margin:0 0 20px;color:#475569">הלקוח אימת את זהותו וחתם על המסמך. ה-PDF החתום (כולל תעודת השלמת חתימה) מצורף.</p>
    <table style="width:100%;border-collapse:collapse;font-size:15px">
      ${row("הצעה", opts.title)}
      ${row("שם החותם", opts.signerName)}
      ${row("אימייל (מאומת)", opts.signerEmail)}
      ${row("מועד החתימה", whenIL(opts.signedAt))}
      ${opts.ip ? row("כתובת IP", opts.ip) : ""}
      ${row("מזהה מסמך", opts.documentId)}
    </table>
    <p style="margin:18px 0 0;color:#64748b;font-size:13px">ניתן לאמת את מקוריות המסמך בכל עת: <a href="${opts.verifyUrl}" style="color:#16a34a">${opts.verifyUrl}</a></p>
  `);
}

// Sent automatically to the signer's verified email after signing.
export function signerCopyHtml(opts: {
  title: string;
  signerName: string;
  signedAt: string;
  documentId: string;
  verifyUrl: string;
}): string {
  return shell(`
    <h2 style="margin:0 0 8px;font-size:22px">המסמך החתום שלך 📄</h2>
    <p style="margin:0 0 14px;color:#475569">שלום ${escapeHtml(opts.signerName)}, תודה שחתמת על <strong>${escapeHtml(opts.title)}</strong>. מצורף עותק ה-PDF החתום, כולל תעודת השלמת חתימה.</p>
    <table style="width:100%;border-collapse:collapse;font-size:15px">
      ${row("מועד החתימה", whenIL(opts.signedAt))}
      ${row("מזהה מסמך", opts.documentId)}
    </table>
    <p style="margin:18px 0 0;color:#64748b;font-size:13px">שמור/י את הקובץ. ניתן לאמת את מקוריותו בכתובת: <a href="${opts.verifyUrl}" style="color:#16a34a">${opts.verifyUrl}</a></p>
    <p style="margin:12px 0 0;color:#475569">נשמח לעמוד לשירותך. — צוות EZ.Path.AI</p>
  `);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string,
  );
}
