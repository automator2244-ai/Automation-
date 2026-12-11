import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import TopBar from "../components/TopBar";
import { getQuoteDetail, type QuoteDetail } from "../lib/api";
import { EVENT_LABELS } from "../../shared/legal";

const STATUS_LABEL = { sent: "נשלח", viewed: "נצפה", signed: "נחתם" } as const;
const fmt = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" }) : "—";

export default function AdminQuote() {
  const { id } = useParams();
  const [quote, setQuote] = useState<QuoteDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    getQuoteDetail(id)
      .then(setQuote)
      .catch((e) => setError(e instanceof Error ? e.message : "שגיאה"));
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
                {row("נוצר", fmt(quote.createdAt))}
                {quote.viewedAt && row("נצפה לראשונה", fmt(quote.viewedAt))}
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
                    ? `קוד חד-פעמי לאימייל · אומת ${fmt(sig.emailVerifiedAt)}`
                    : "לא בוצע (חתימה מגרסה קודמת)",
                )}
                {row("שיטת חתימה", sig.method === "draw" ? "ציור ביד" : "הקלדת שם")}
                {row("מועד החתימה", fmt(sig.signedAt))}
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
                {sig.signedPdfUrl && (
                  <div style={{ marginTop: 14 }}>
                    <a className="btn block" href={sig.signedPdfUrl} target="_blank" rel="noreferrer">
                      הורד PDF חתום (כולל תעודת השלמה)
                    </a>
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
                      <div className="when">{fmt(ev.at)}</div>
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
