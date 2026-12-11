// Legal wording shared by the signing page (what the signer sees) and the
// server (what gets recorded in the evidence + certificate). Changing the text
// requires bumping CONSENT_VERSION so old signatures keep their exact wording.

export const CONSENT_VERSION = "2026-12-v2";

export const CONSENT_TEXT =
  "אני מאשר/ת כי קראתי את המסמך במלואו והבנתי את תוכנו, כי אני מסכים/ה לחתום עליו באמצעים אלקטרוניים, " +
  "וכי אני מסכים/ה שחתימתי האלקטרונית תחייב אותי כמו חתימה בכתב יד (חוק חתימה אלקטרונית, התשס\"א-2001). " +
  "ידוע לי כי זהותי אומתה באמצעות קוד חד-פעמי שנשלח לכתובת האימייל שלי, וכי פרטי החתימה " +
  "(שם, אימייל, מועד, כתובת IP ופרטי המכשיר) נשמרים לצורך תיעוד והוכחת החתימה, כמפורט במדיניות הפרטיות.";

// Notice at collection (Privacy Protection Law, s. 11 as amended by Amendment
// 13): purpose, voluntary vs. required, consequences, recipients, rights.
export const PRIVACY_NOTICE =
  "השם והאימייל נדרשים כדי לאמת את זהותך בקוד חד-פעמי, לתעד את החתימה ולשלוח לך עותק חתום. " +
  "אין חובה חוקית למסור אותם, אך בלעדיהם לא ניתן לחתום דיגיטלית. " +
  "הפרטים (וגם כתובת IP ופרטי המכשיר) יישמרו אצל שולח המסמך, EZ.Path.AI, ואצל ספקי האחסון והדיוור שלו, " +
  "ולא ישמשו לשיווק. באפשרותך לעיין בהם ולבקש לתקנם.";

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
