// Legal wording shared by the signing page (what the signer sees) and the
// server (what gets recorded in the evidence + certificate). Changing the text
// requires bumping CONSENT_VERSION so old signatures keep their exact wording.

export const CONSENT_VERSION = "2026-12-v1";

export const CONSENT_TEXT =
  "אני מאשר/ת כי קראתי את המסמך במלואו והבנתי את תוכנו, כי אני מסכים/ה לחתום עליו באמצעים אלקטרוניים, " +
  "וכי חתימתי האלקטרונית מחייבת אותי משפטית כמו חתימה בכתב יד, בהתאם לחוק חתימה אלקטרונית, התשס\"א-2001. " +
  "ידוע לי כי זהותי אומתה באמצעות קוד חד-פעמי שנשלח לכתובת האימייל שלי, וכי פרטי החתימה " +
  "(שם, אימייל, מועד, כתובת IP ופרטי המכשיר) נשמרים לצורך תיעוד והוכחת החתימה.";

export const PRIVACY_NOTICE =
  "לצורך חתימה מחייבת נאמת את זהותך באמצעות קוד חד-פעמי שיישלח לאימייל שלך. " +
  "הפרטים ישמשו לתיעוד החתימה בלבד.";

export const LEGAL_BASIS = 'חוק חתימה אלקטרונית, התשס"א-2001';

// Human-readable labels for audit-trail events (Hebrew).
export const EVENT_LABELS: Record<string, string> = {
  created: "ההצעה נוצרה",
  admin_signed: "השולח חתם על המסמך",
  viewed: "המסמך נצפה",
  otp_sent: "נשלח קוד אימות לאימייל",
  otp_failed: "הוזן קוד אימות שגוי",
  otp_verified: "כתובת האימייל אומתה",
  signed: "המסמך נחתם",
  completed: "המסמך החתום ותעודת ההשלמה הופקו",
  finalize_failed: "תקלה זמנית בהפקת המסמך (נוסה שוב)",
  integrity_failed: "בדיקת שלמות המסמך נכשלה",
  email_owner: "עותק חתום נשלח לשולח",
  email_signer: "עותק חתום נשלח לחותם",
  email_failed: "שליחת מייל נכשלה",
};

export function maskEmail(email: string): string {
  const [user, domain] = email.split("@");
  if (!domain) return email;
  const shown = user.length <= 2 ? (user[0] ?? "") : user.slice(0, 2);
  return `${shown}${"*".repeat(Math.max(user.length - shown.length, 2))}@${domain}`;
}
