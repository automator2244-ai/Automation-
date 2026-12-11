import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import TopBar from "../components/TopBar";
import { getQuoteDetail, adminFinalize, adminResend, type QuoteDetail } from "../lib/api";
import { EVENT_LABELS } from "../../shared/legal";
import { fmtIL } from "../lib/format";

const STATUS_LABEL = { sent: "נשלח", viewed: "נצפה", signed: "נחתם" } as const;
const fmt = fmtIL;
// Dates stay on one line, left-to-right.
const when = (iso: string | null | undefined) => (
  <span dir="ltr" style={{ whiteSpace: "nowrap" }}>{fmtIL(iso)}</span>
);

export default function AdminQuote() {
  const { id } = useParams();
  const [quote, setQuote] = useState<QuoteDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [completing, setCompleting] = useState<"idle" | "working" | "failed">("idle");
  const [resend, setResend] = useState<"idle" | "working" | "sent" | "failed">("idle");

  function load(autoComplete: boolean) {
    if (!id) return;
    getQuoteDetail(id)
      .then((q) => {
        setQuote(q);
        // A signed document whose PDF/emails were not finished (e.g. the
        // signer closed the page) is completed automatically.
        if (autoComplete && q.signature && (!q.signature.completed || !q.signature.deliveredAt)) complete();
      })
      .catch((e) => setError(e instanceof Error ? e.message : "שגיאה"));
  }

  function complete() {
    if (!id) return;
    setCompleting("working");
    adminFinalize(id).then((ok) => {
      setCompleting(ok ? "idle" : "failed");
      load(false);
    });
  }

  async function resendCopy() {
    if (!id || !confirm("לשלוח שוב את העותק החתום אליך ואל החותם?")) return;
    setResend("working");
    try {
      await adminResend(id);
      setResend("sent");
      load(false);
    } catch {
      setResend("failed");
    }
  }

  useEffect(() => {
    load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  function row(label: string, value: ReactNode, ltr = false) {
    return (
      <div className="quote-row">
        <span className="muted">{label}</span>
        <span style={{ fontWeight: 600, textAlign: "start", wordBreak: "break-all" }} dir={ltr ? "ltr" : undefined}>
          {value}
        </span>
      </div>
    );
  }

  const sig = quote?.signature;

  return (
    <>
      <TopBar right={<Link className="btn ghost small" to="/admin">חזרה</Link>} />
      <div className="container">
        {error && <div className="card error">{error}</div>}
        {!quote && !error && (
          <div className="card" style={{ display: "flex", justifyContent: "center" }}>
            <div className="spinner" />
          </div>
        )}

        {quote && (
          <>
            <div className="card">
              <div className="row" style={{ justifyContent: "space-between" }}>
                <h1>{quote.title}</h1>
                <span className={`pill ${quote.status}`}>{STATUS_LABEL[quote.status]}</span>
              </div>
              <div style={{ marginTop: 8 }}>
                {row("מזהה מסמך", quote.id, true)}
                {row("נוצר", when(quote.createdAt))}
                {quote.viewedAt && row("נצפה לראשונה", when(quote.viewedAt))}
                {quote.originalSha256 && row("טביעת אצבע של המקור", <code>{quote.originalSha256}</code>, true)}
              </div>
              <div className="row" style={{ marginTop: 12 }}>
                <a className="btn secondary small" href={quote.fileUrl} target="_blank" rel="noreferrer">
                  צפה בקובץ המקורי
                </a>
                <button className="btn ghost small" onClick={() => navigator.clipboard.writeText(quote.signUrl)}>
                  העתק קישור לחתימה
                </button>
              </div>
            </div>

            {sig ? (
              <div className="card">
                <div className="row" style={{ justifyContent: "space-between", marginBottom: 10 }}>
                  <h2>תיק ראיות — חתימה</h2>
                  {sig.verificationMethod === "email-otp" && <span className="pill signed">זהות מאומתת</span>}
                </div>
                {row("שם החותם", sig.signerName ?? "—")}
                {row("אימייל", sig.signerEmail, true)}
                {row(
                  "אימות זהות",
                  sig.verificationMethod === "email-otp"
                    ? <>קוד חד-פעמי לאימייל · אומת {when(sig.emailVerifiedAt)}</>
                    : "לא בוצע (חתימה מגרסה קודמת)",
                )}
                {row("שיטת חתימה", sig.method === "draw" ? "ציור ביד" : "הקלדת שם")}
                {row("מועד החתימה", when(sig.signedAt))}
                {sig.signerIp && row("כתובת IP", sig.signerIp, true)}
                {sig.userAgent && row("מכשיר / דפדפן", <span style={{ fontWeight: 400, fontSize: 13 }}>{sig.userAgent}</span>, true)}
                {sig.signedSha256 && row("טביעת אצבע של הקובץ החתום", <code>{sig.signedSha256}</code>, true)}
                {sig.consentText && (
                  <details style={{ marginTop: 10 }}>
                    <summary className="muted" style={{ cursor: "pointer" }}>
                      הצהרת החותם שאושרה
                    </summary>
                    <p className="consent-text" style={{ marginTop: 8 }}>{sig.consentText}</p>
                  </details>
                )}
                {(!sig.completed || !sig.deliveredAt) && (
                  <div className={`delivery-status ${completing === "failed" ? "delayed" : "working"}`} style={{ marginTop: 14 }}>
                    {completing === "working" && <span className="spinner small" />}
                    <span>
                      {completing === "failed"
                        ? "השלמת המסמך החתום לא הסתיימה. החתימה עצמה שמורה ותקפה."
                        : "מפיק את המסמך החתום ותעודת ההשלמה ושולח לשני הצדדים…"}
                      {completing === "failed" && (
                        <>
                          <br />
                          <button className="btn ghost small" onClick={complete} style={{ marginTop: 8 }}>
                            נסה שוב
                          </button>
                        </>
                      )}
                    </span>
                  </div>
                )}
                {sig.deliveredAt && row("עותק חתום נשלח לשני הצדדים", when(sig.deliveredAt))}
                {sig.signedPdfUrl && (
                  <div className="stack" style={{ marginTop: 14 }}>
                    <a className="btn block" href={sig.signedPdfUrl} target="_blank" rel="noreferrer">
                      הורד PDF חתום (כולל תעודת השלמה)
                    </a>
                    {sig.deliveredAt && (
                      <button className="btn ghost small" onClick={resendCopy} disabled={resend === "working"}>
                        {resend === "working"
                          ? "שולח…"
                          : resend === "sent"
                            ? "✓ העותק נשלח שוב"
                            : resend === "failed"
                              ? "השליחה נכשלה — נסה שוב"
                              : "שלח שוב את העותק החתום לשני הצדדים"}
                      </button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="card">
                <p className="muted">ההצעה עדיין לא נחתמה.</p>
              </div>
            )}

            {quote.events.length > 0 && (
              <div className="card">
                <h2 style={{ marginBottom: 10 }}>היסטוריית אירועים</h2>
                <ol className="timeline">
                  {quote.events.map((ev, i) => (
                    <li key={i} className={`ev-${ev.event}`}>
                      <div className="when" dir="ltr" style={{ textAlign: "start" }}>{fmt(ev.at)}</div>
                      <div className="what">
                        {EVENT_LABELS[ev.event] ?? ev.event}
                        {ev.detail && <span className="muted"> — {ev.detail}</span>}
                      </div>
                      {ev.ip && (
                        <div className="ip" dir="ltr">
                          {ev.ip}
                        </div>
                      )}
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}
