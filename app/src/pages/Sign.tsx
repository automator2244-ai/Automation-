import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useParams, Link } from "react-router-dom";
import TopBar from "../components/TopBar";
import QuoteViewer from "../components/QuoteViewer";
import SignaturePad from "../components/SignaturePad";
import { getPublicQuote, submitSignature, sendOtp, verifyOtp, finalizeSigned, ApiError } from "../lib/api";
import type { PublicQuote, SignMethod, SignatureField, SubmitSignatureResult } from "../../shared/types";
import { PRIVACY_NOTICE, LEGAL_BASIS } from "../../shared/legal";
import { isEmail } from "../lib/validate";
import { fmtIL } from "../lib/format";

type Stage = "loading" | "view" | "done" | "already";

interface Identity {
  name: string;
  email: string;
  maskedEmail: string;
  verifyToken: string;
}

export default function Sign() {
  const { token = "" } = useParams();
  const [stage, setStage] = useState<Stage>("loading");
  const [quote, setQuote] = useState<PublicQuote | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [identity, setIdentity] = useState<Identity | null>(null);
  const [identityOpen, setIdentityOpen] = useState(false);
  const [pad, setPad] = useState(false);
  const [sig, setSig] = useState<{ dataUrl: string; method: SignMethod } | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SubmitSignatureResult | null>(null);
  // Producing + emailing the signed PDF happens in small server steps after
  // the signature itself is safely recorded.
  const [delivery, setDelivery] = useState<"working" | "ok" | "delayed">("working");

  function completeDocument() {
    setDelivery("working");
    finalizeSigned(token).then((ok) => setDelivery(ok ? "ok" : "delayed"));
  }

  useEffect(() => {
    getPublicQuote(token)
      .then((q) => {
        setQuote(q);
        setStage(q.status === "signed" ? "already" : "view");
        // Re-opening a signed link also resumes an unfinished completion
        // (idempotent; does nothing when the document is already complete).
        if (q.status === "signed") finalizeSigned(token).catch(() => {});
      })
      .catch(() => setError("ההצעה לא נמצאה או שהקישור אינו תקין"));
  }, [token]);

  // Tapping the signature box: verify identity first, then draw.
  function startSigning() {
    setError(null);
    if (!identity) setIdentityOpen(true);
    else setPad(true);
  }

  async function confirmSign() {
    if (!sig || !consent || !identity || !quote) return;
    setBusy(true);
    setError(null);
    try {
      const res = await submitSignature({
        token,
        verifyToken: identity.verifyToken,
        method: sig.method,
        signatureDataUrl: sig.dataUrl,
        consent: true,
        consentVersion: quote.consentVersion,
      });
      setResult(res);
      setStage("done");
      completeDocument();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && /נחתם/.test(e.message)) {
        setStage("already");
      } else if (e instanceof ApiError && e.status === 401) {
        // Verification expired/used — verify again, keep the drawn signature.
        setIdentity(null);
        setError(e.message);
        setIdentityOpen(true);
      } else {
        setError(e instanceof Error ? e.message : "אירעה שגיאה בשמירת החתימה. נסו שוב.");
      }
    } finally {
      setBusy(false);
    }
  }

  // ---------- simple states ----------
  if (error && !quote) {
    return (
      <Shell>
        <div className="card" style={{ textAlign: "center", maxWidth: 420 }}>
          <div style={{ fontSize: 40 }}>⚠️</div>
          <h1 style={{ margin: "8px 0" }}>הקישור אינו תקין</h1>
          <p className="muted">{error}</p>
        </div>
      </Shell>
    );
  }

  if (stage === "loading" || !quote) {
    return (
      <Shell>
        <div className="spinner" />
      </Shell>
    );
  }

  if (stage === "already") {
    return (
      <Shell>
        <div className="card" style={{ textAlign: "center", maxWidth: 440 }}>
          <div style={{ fontSize: 44 }}>✅</div>
          <h1 style={{ margin: "8px 0" }}>המסמך כבר נחתם</h1>
          <p className="muted">"{quote.title}" נחתם בהצלחה. עותק חתום נשלח לכתובת האימייל המאומתת של החותם.</p>
        </div>
      </Shell>
    );
  }

  if (stage === "done" && result) {
    return (
      <Shell>
        <div className="card" style={{ maxWidth: 480, width: "100%", textAlign: "center" }}>
          <div className="success-mark">✓</div>
          <h1 style={{ margin: "10px 0 6px" }}>המסמך נחתם בהצלחה</h1>
          {delivery === "working" && (
            <div className="delivery-status working" role="status">
              <span className="spinner small" />
              <span>
                מפיקים את המסמך החתום ותעודת ההשלמה ושולחים אותם אליך…
                <br />
                <small className="muted">זה לוקח כמה שניות</small>
              </span>
            </div>
          )}
          {delivery === "ok" && (
            <p className="muted" style={{ marginBottom: 18 }}>
              תודה {identity?.name}! עותק חתום של המסמך, כולל תעודת השלמת חתימה, נשלח אל
              <br />
              <b dir="ltr">{result.emailedTo}</b>
            </p>
          )}
          {delivery === "delayed" && (
            <div className="delivery-status delayed" role="status">
              <span>
                החתימה שלך נשמרה ותקפה. הפקת העותק החתום מתעכבת מעט — הוא יישלח אל{" "}
                <b dir="ltr">{result.emailedTo}</b> בהקדם.
                <br />
                <button className="btn ghost small" onClick={completeDocument} style={{ marginTop: 8 }}>
                  נסו שוב עכשיו
                </button>
              </span>
            </div>
          )}
          <div className="evidence-box">
            <div>
              <span className="muted">מזהה מסמך</span>
              <code dir="ltr">{result.documentId}</code>
            </div>
            <div>
              <span className="muted">מועד החתימה</span>
              <b dir="ltr">{fmtIL(result.signedAt)}</b>
            </div>
          </div>
          <p className="muted" style={{ fontSize: 13, marginTop: 16 }}>
            החתימה בוצעה בהתאם ל{LEGAL_BASIS}. ניתן לאמת את מקוריות המסמך בכל עת ב
            <Link to="/verify">עמוד אימות המסמכים</Link>.
          </p>
        </div>
      </Shell>
    );
  }

  // ---------- stage === "view" ----------
  const step = !identity ? 1 : !sig ? 2 : 3;

  function overlay(pageNumber: number) {
    if (!quote) return null;
    const nodes = [];
    if (quote.adminField && quote.adminSignatureUrl && quote.adminField.page === pageNumber) {
      nodes.push(
        <div key="admin" className="sig-box readonly" style={boxStyle(quote.adminField)}>
          <img src={quote.adminSignatureUrl} alt="חתימת השולח" />
        </div>,
      );
    }
    if (quote.field.page === pageNumber) {
      nodes.push(
        <div
          key="client"
          className={`sig-box signable client ${sig ? "done" : ""}`}
          style={boxStyle(quote.field)}
          onClick={startSigning}
        >
          {sig ? <img src={sig.dataUrl} alt="חתימה" /> : <span className="sign-pill">✍️ חתום כאן</span>}
        </div>,
      );
    }
    return <>{nodes}</>;
  }

  return (
    <>
      <TopBar />
      <div className="container">
        <div className="sign-head">
          <h1 style={{ fontSize: 22 }}>{quote.title}</h1>
          <Stepper step={step} />
        </div>

        <div className="notice" style={{ marginBottom: 12 }}>
          {step === 1 && "עברו על המסמך ולחצו על 'חתום כאן' כדי להתחיל. נאמת קודם את זהותכם בקוד חד-פעמי לאימייל."}
          {step === 2 && "הזהות אומתה ✓ — לחצו על 'חתום כאן' כדי לחתום."}
          {step === 3 && "בדקו את החתימה, אשרו את ההצהרה למטה ולחצו 'אישור וחתימה'."}
        </div>

        <QuoteViewer fileUrl={quote.fileUrl} fileType={quote.fileType} renderOverlay={overlay} />

        {!sig && (
          <div style={{ marginTop: 14 }}>
            <button className="btn block" onClick={startSigning}>
              {identity ? "✍️ לחתימה" : "✍️ התחלת חתימה"}
            </button>
          </div>
        )}

        {sig && identity && (
          <div className="card" style={{ marginTop: 16 }}>
            <div className="verified-badge">
              <span className="dot">✓</span>
              <div>
                <b>זהות מאומתת:</b> {identity.name}
                <div className="muted" style={{ fontSize: 13 }} dir="ltr">
                  {identity.maskedEmail}
                </div>
              </div>
            </div>
            <label className="checkbox-row" style={{ marginTop: 14 }}>
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span className="consent-text">{quote.consentText}</span>
            </label>
            {error && <div className="error">{error}</div>}
            <div className="stack" style={{ marginTop: 14 }}>
              <button className="btn block" disabled={!consent || busy} onClick={confirmSign}>
                {busy ? "חותם ומפיק מסמך…" : "אישור וחתימה"}
              </button>
              <button className="btn ghost block" onClick={() => setPad(true)} disabled={busy}>
                חתום מחדש
              </button>
            </div>
          </div>
        )}
        {error && !sig && <div className="error" style={{ marginTop: 10 }}>{error}</div>}

        <p className="legal-footnote">
          חתימה אלקטרונית · זהות החותם מאומתת בקוד חד-פעמי · כל פעולה מתועדת ·{" "}
          {LEGAL_BASIS} · מזהה מסמך <span dir="ltr">{quote.documentId}</span> ·{" "}
          <Link to="/privacy">פרטיות</Link>
        </p>
      </div>

      {identityOpen && (
        <IdentitySheet
          token={token}
          onCancel={() => setIdentityOpen(false)}
          onVerified={(id) => {
            setIdentity(id);
            setIdentityOpen(false);
            setError(null);
            if (!sig) setPad(true);
          }}
        />
      )}

      {pad && (
        <SignaturePad
          initialName={identity?.name ?? ""}
          onCancel={() => setPad(false)}
          onDone={(dataUrl, method) => {
            setSig({ dataUrl, method });
            setPad(false);
          }}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <>
      <TopBar />
      <div className="center-screen">{children}</div>
    </>
  );
}

function Stepper({ step }: { step: number }) {
  const steps = ["אימות זהות", "חתימה", "אישור"];
  return (
    <ol className="stepper">
      {steps.map((label, i) => {
        const n = i + 1;
        const cls = n < step ? "done" : n === step ? "active" : "";
        return (
          <li key={label} className={cls}>
            <span className="num">{n < step ? "✓" : n}</span>
            {label}
          </li>
        );
      })}
    </ol>
  );
}

// Identity verification: full name + email -> 6-digit code by email.
function IdentitySheet({
  token,
  onCancel,
  onVerified,
}: {
  token: string;
  onCancel: () => void;
  onVerified: (id: Identity) => void;
}) {
  const [phase, setPhase] = useState<"details" | "code">("details");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [verificationId, setVerificationId] = useState("");
  const [masked, setMasked] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [devCode, setDevCode] = useState<string | null>(null);
  const codeRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function requestCode() {
    setError(null);
    const cleanName = name.replace(/\s+/g, " ").trim();
    if (cleanName.split(" ").length < 2) return setError("נא להזין שם מלא (שם פרטי ושם משפחה)");
    if (!isEmail(email)) return setError("נא להזין כתובת אימייל תקינה");
    setBusy(true);
    try {
      const res = await sendOtp({ token, email: email.trim(), name: cleanName });
      setVerificationId(res.verificationId);
      setMasked(res.maskedEmail);
      setCooldown(res.resendAfterSeconds);
      setDevCode(res.devCode ?? null);
      setCode("");
      setPhase("code");
      setTimeout(() => codeRef.current?.focus(), 50);
    } catch (e) {
      setError(e instanceof Error ? e.message : "שליחת הקוד נכשלה");
    } finally {
      setBusy(false);
    }
  }

  async function checkCode(value = code) {
    const digits = value.replace(/\D/g, "");
    if (digits.length !== 6) return setError("יש להזין את 6 הספרות שקיבלתם במייל");
    setError(null);
    setBusy(true);
    try {
      const res = await verifyOtp({ token, verificationId, code: digits });
      onVerified({
        name: name.replace(/\s+/g, " ").trim(),
        email: email.trim(),
        maskedEmail: masked,
        verifyToken: res.verifyToken,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "האימות נכשל");
      setCode("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="overlay" onClick={onCancel}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-icon">🔐</div>
        <h2 style={{ textAlign: "center", marginBottom: 6 }}>אימות זהות לפני חתימה</h2>

        {phase === "details" ? (
          <>
            <p className="muted" style={{ textAlign: "center", fontSize: 14, marginBottom: 16 }}>
              {PRIVACY_NOTICE}{" "}
              <a href="/privacy" target="_blank" rel="noopener">
                מדיניות הפרטיות
              </a>
            </p>
            <div className="field">
              <label>שם מלא</label>
              <input
                type="text"
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="שם פרטי ושם משפחה"
                autoFocus
              />
            </div>
            <div className="field">
              <label>אימייל</label>
              <input
                type="email"
                inputMode="email"
                autoComplete="email"
                dir="ltr"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                onKeyDown={(e) => e.key === "Enter" && requestCode()}
              />
            </div>
            {error && <div className="error">{error}</div>}
            <button className="btn block" onClick={requestCode} disabled={busy} style={{ marginTop: 8 }}>
              {busy ? "שולח קוד…" : "שלחו לי קוד אימות"}
            </button>
          </>
        ) : (
          <>
            <p className="muted" style={{ textAlign: "center", fontSize: 14, marginBottom: 16 }}>
              שלחנו קוד בן 6 ספרות אל <b dir="ltr">{masked}</b>. הקוד תקף ל-10 דקות.
            </p>
            <input
              ref={codeRef}
              className="otp-input"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              dir="ltr"
              value={code}
              placeholder="••••••"
              onChange={(e) => {
                const v = e.target.value.replace(/\D/g, "").slice(0, 6);
                setCode(v);
                if (v.length === 6) checkCode(v);
              }}
            />
            {devCode && (
              <div className="notice" style={{ marginTop: 8, fontSize: 12 }}>
                מצב פיתוח — הקוד: <b dir="ltr">{devCode}</b>
              </div>
            )}
            {error && <div className="error" style={{ textAlign: "center" }}>{error}</div>}
            <button className="btn block" onClick={() => checkCode()} disabled={busy} style={{ marginTop: 12 }}>
              {busy ? "מאמת…" : "אימות"}
            </button>
            <div className="row" style={{ justifyContent: "space-between", marginTop: 10 }}>
              <button className="btn ghost small" onClick={() => setPhase("details")} disabled={busy}>
                שינוי פרטים
              </button>
              <button className="btn ghost small" onClick={requestCode} disabled={busy || cooldown > 0}>
                {cooldown > 0 ? `שליחה חוזרת בעוד ${cooldown}` : "שלחו קוד חדש"}
              </button>
            </div>
            <p className="muted" style={{ fontSize: 12, textAlign: "center", marginTop: 8 }}>
              לא קיבלתם? בדקו גם בתיקיית הספאם / קידומי מכירות.
            </p>
          </>
        )}
        <button className="btn ghost small block" style={{ marginTop: 8 }} onClick={onCancel}>
          ביטול
        </button>
      </div>
    </div>
  );
}

function boxStyle(f: SignatureField): CSSProperties {
  return {
    left: `${f.x * 100}%`,
    top: `${f.y * 100}%`,
    width: `${f.w * 100}%`,
    height: `${f.h * 100}%`,
  };
}
