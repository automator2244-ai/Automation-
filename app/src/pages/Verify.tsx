import { Link } from "react-router-dom";
import { useState } from "react";
import TopBar from "../components/TopBar";
import { verifyDocument, sha256OfFile } from "../lib/api";
import type { VerifyDocumentResult } from "../../shared/types";
import { LEGAL_BASIS } from "../../shared/legal";
import { fmtIL } from "../lib/format";

type Outcome =
  | { kind: "authentic"; r: VerifyDocumentResult; hash: string }
  | { kind: "record"; r: VerifyDocumentResult }
  | { kind: "nomatch"; hash: string }
  | { kind: "notfound" };

// Public page: anyone holding a signed PDF can confirm it is authentic and
// unmodified. The PDF is hashed locally in the browser and never uploaded.
export default function Verify() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [docId, setDocId] = useState("");
  const [fileName, setFileName] = useState("");

  async function onFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    setOutcome(null);
    setFileName(file.name);
    setBusy(true);
    try {
      const hash = await sha256OfFile(file);
      const r = await verifyDocument({ hash });
      setOutcome(r.found ? { kind: "authentic", r, hash } : { kind: "nomatch", hash });
    } catch (e) {
      setError(e instanceof Error ? e.message : "הבדיקה נכשלה");
    } finally {
      setBusy(false);
    }
  }

  async function byId() {
    const id = docId.trim().toLowerCase();
    if (!/^[0-9a-f-]{36}$/.test(id)) return setError("מזהה המסמך צריך להיות בפורמט כמו 7d306c9a-087c-427d-a026-21b6dcc06f92");
    setError(null);
    setOutcome(null);
    setBusy(true);
    try {
      const r = await verifyDocument({ id });
      setOutcome(r.found ? { kind: "record", r } : { kind: "notfound" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "הבדיקה נכשלה");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <TopBar />
      <div className="container" style={{ maxWidth: 680 }}>
        <h1 style={{ marginBottom: 6 }}>אימות מקוריות מסמך חתום</h1>
        <p className="muted" style={{ marginBottom: 18 }}>
          העלו את קובץ ה-PDF החתום כדי לוודא שהוא מקורי ושלא שונה מאז החתימה. הבדיקה מתבצעת במכשיר שלכם —
          הקובץ עצמו <b>אינו נשלח</b> לשרת, רק טביעת האצבע הדיגיטלית שלו (SHA-256).
        </p>

        <label
          className="dropzone"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            onFile(e.dataTransfer.files?.[0]);
          }}
        >
          <input
            type="file"
            accept="application/pdf"
            onChange={(e) => onFile(e.target.files?.[0])}
            style={{ display: "none" }}
          />
          <div style={{ fontSize: 34 }}>📄</div>
          <b>{fileName || "בחרו קובץ PDF חתום"}</b>
          <span className="muted" style={{ fontSize: 13 }}>
            או גררו אותו לכאן
          </span>
        </label>

        <div className="card" style={{ marginTop: 14 }}>
          <label>או בדיקה לפי מזהה מסמך (מופיע בראש כל עמוד במסמך החתום)</label>
          <div className="row" style={{ flexWrap: "nowrap" }}>
            <input
              type="text"
              dir="ltr"
              value={docId}
              onChange={(e) => setDocId(e.target.value)}
              placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
              onKeyDown={(e) => e.key === "Enter" && byId()}
            />
            <button className="btn small" onClick={byId} disabled={busy}>
              בדיקה
            </button>
          </div>
        </div>

        {busy && (
          <div style={{ display: "flex", justifyContent: "center", padding: 20 }}>
            <div className="spinner" />
          </div>
        )}
        {error && <div className="error" style={{ marginTop: 12 }}>{error}</div>}

        {outcome?.kind === "authentic" && (
          <ResultCard
            tone="ok"
            title="✅ המסמך מקורי ולא שונה"
            sub="טביעת האצבע של הקובץ זהה בדיוק לגרסה שנחתמה ונשמרה במערכת."
            r={outcome.r}
          />
        )}
        {outcome?.kind === "record" && (
          <ResultCard
            tone="info"
            title="ℹ️ המסמך קיים במערכת"
            sub="כדי לוודא שהעותק שבידיכם לא שונה — העלו את קובץ ה-PDF למעלה."
            r={outcome.r}
          />
        )}
        {outcome?.kind === "nomatch" && (
          <div className="result-card warn">
            <h2>⚠️ לא נמצאה התאמה</h2>
            <p>
              הקובץ אינו זהה לאף מסמך חתום במערכת. ייתכן שהוא <b>שונה לאחר החתימה</b> (גם שמירה מחדש או הדפסה
              ל-PDF משנות אותו), או שאינו מסמך שנחתם כאן. בדקו לפי מזהה המסמך כדי לראות את הרשומה המקורית.
            </p>
            <code dir="ltr" className="hash">{outcome.hash}</code>
          </div>
        )}
        {outcome?.kind === "notfound" && (
          <div className="result-card warn">
            <h2>לא נמצא מסמך עם מזהה זה</h2>
            <p>בדקו שהמזהה הועתק במלואו.</p>
          </div>
        )}

        <p className="legal-footnote">
          מערכת החתימות של EZ.Path.AI · חתימה אלקטרונית בהתאם ל{LEGAL_BASIS} · <Link to="/privacy">פרטיות</Link>
        </p>
      </div>
    </>
  );
}

function ResultCard({
  tone,
  title,
  sub,
  r,
}: {
  tone: "ok" | "info";
  title: string;
  sub: string;
  r: VerifyDocumentResult;
}) {
  const signed = r.status === "signed";
  return (
    <div className={`result-card ${tone}`}>
      <h2>{title}</h2>
      <p>{sub}</p>
      <dl>
        <dt>שם המסמך</dt>
        <dd>{r.title}</dd>
        <dt>מזהה מסמך</dt>
        <dd dir="ltr">{r.documentId}</dd>
        <dt>סטטוס</dt>
        <dd>{signed ? "נחתם" : "טרם נחתם"}</dd>
        {signed && (
          <>
            <dt>חתום ע"י</dt>
            <dd>
              {r.signerName} <span dir="ltr">({r.signerEmailMasked})</span>
              {r.emailVerified && <span className="pill signed" style={{ marginInlineStart: 6 }}>אימייל מאומת</span>}
            </dd>
            <dt>מועד החתימה</dt>
            <dd dir="ltr" style={{ textAlign: "start" }}>{fmtIL(r.signedAt)}</dd>
            {r.signedSha256 && (
              <>
                <dt>טביעת אצבע (SHA-256)</dt>
                <dd>
                  <code dir="ltr" className="hash">{r.signedSha256}</code>
                </dd>
              </>
            )}
          </>
        )}
      </dl>
    </div>
  );
}
