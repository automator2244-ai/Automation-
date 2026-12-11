// Produces the final, legally-documented signed PDF:
//  1. stamps the admin + client signatures onto the quote (last page),
//  2. marks every page with the Document ID (like an "envelope ID"),
//  3. adds a small name/date caption under each signature,
//  4. appends a bilingual "Certificate of Completion" with the full evidence
//     (verified identity, timestamps, IP/device, consent text, document
//     fingerprint and the audit trail), in the EZ.Path.AI brand style,
//  5. sets PDF metadata.
// Runs inside the Cloudflare Worker using pdf-lib + fontkit (Heebo font) and
// bidi-js for correct Hebrew right-to-left rendering.
import { PDFDocument, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { toVisual, sanitize, visualRuns } from "./rtl";
import type { PdfFonts } from "./fonts";
import type { AuditEvent, FileType, SignatureField, SignMethod } from "../../shared/types";
import { EVENT_LABELS, LEGAL_BASIS } from "../../shared/legal";

// ---- brand palette (EZ.Path.AI) ----
const C = {
  green700: rgb(0.082, 0.502, 0.239),
  green600: rgb(0.086, 0.639, 0.29),
  green500: rgb(0.133, 0.773, 0.369),
  green200: rgb(0.733, 0.969, 0.816),
  green100: rgb(0.863, 0.988, 0.906),
  green50: rgb(0.941, 0.992, 0.957),
  ink: rgb(0.059, 0.09, 0.165),
  muted: rgb(0.392, 0.455, 0.545),
  line: rgb(0.886, 0.91, 0.941),
  white: rgb(1, 1, 1),
  stamp: rgb(0.45, 0.47, 0.52),
};

export interface SignerEvidence {
  png: Uint8Array;
  field: SignatureField;
  name: string;
  email: string;
  method: SignMethod;
  signedAt: string;
  emailVerifiedAt: string;
  ip: string | null;
  userAgent: string | null;
}

export interface AdminEvidence {
  png: Uint8Array;
  field: SignatureField;
  signedAt: string | null;
}

export interface SignedPdfInput {
  originalBytes: Uint8Array;
  fileType: FileType;
  fonts: PdfFonts;
  documentId: string;
  title: string;
  originalSha256: string;
  senderName: string;
  client: SignerEvidence;
  admin: AdminEvidence | null;
  events: AuditEvent[];
  consentText: string;
  consentVersion: string;
  verifyUrl: string;
}

export async function buildSignedPdf(input: SignedPdfInput): Promise<Uint8Array> {
  const doc =
    input.fileType === "pdf"
      ? await PDFDocument.load(input.originalBytes)
      : await imageToPdf(input.originalBytes);
  doc.registerFontkit(fontkit);
  const regular = await doc.embedFont(input.fonts.regular, { subset: true });
  const bold = await doc.embedFont(input.fonts.bold, { subset: true });

  const originalPages = doc.getPages();
  const originalPageCount = originalPages.length;

  const clientImg = await doc.embedPng(input.client.png);
  const adminImg = input.admin ? await doc.embedPng(input.admin.png) : null;

  // 1+3. Signatures + captions.
  if (input.admin && adminImg) {
    stampSignature(originalPages, adminImg, input.admin.field, regular,
      `${input.senderName} · ${fmtIL(input.admin.signedAt ?? input.client.signedAt)}`);
  }
  stampSignature(originalPages, clientImg, input.client.field, regular,
    `${input.client.name} · ${fmtIL(input.client.signedAt)}`);

  // 2. Document ID on every original page (top-left, like an envelope ID).
  for (const page of originalPages) {
    const pw = page.getWidth();
    const ph = page.getHeight();
    const size = clamp(pw * 0.0105, 5.5, 9);
    page.drawText(`EZ.Path.AI eSign  |  Document ID: ${input.documentId}`, {
      x: size * 2.2,
      y: ph - size * 2.4,
      size,
      font: regular,
      color: C.stamp,
    });
  }

  // 4. Certificate of Completion.
  renderCertificate(doc, input, { regular, bold }, { clientImg, adminImg }, originalPageCount);

  // 5. Metadata.
  doc.setTitle(sanitize(input.title) || "Signed document");
  doc.setAuthor(input.senderName);
  doc.setSubject(`Electronically signed document — Document ID ${input.documentId}`);
  doc.setKeywords([
    `Document ID: ${input.documentId}`,
    `Original SHA-256: ${input.originalSha256}`,
    `Signer: ${input.client.email}`,
  ]);
  doc.setCreator("EZ.Path.AI eSign");
  doc.setProducer("EZ.Path.AI eSign");
  doc.setCreationDate(new Date(input.client.signedAt));
  doc.setModificationDate(new Date(input.client.signedAt));

  return doc.save();
}

// ---------------------------------------------------------------------------
// Signature stamping

function stampSignature(
  pages: PDFPage[],
  img: PDFImage,
  field: SignatureField,
  font: PDFFont,
  caption: string,
) {
  const pageIndex = Math.min(Math.max((field.page || 1) - 1, 0), pages.length - 1);
  const page = pages[pageIndex];
  const pw = page.getWidth();
  const ph = page.getHeight();
  // Target box in PDF points (pdf-lib origin is bottom-left; our y is from top).
  const boxW = field.w * pw;
  const boxH = field.h * ph;
  const boxLeft = field.x * pw;
  const boxBottom = ph - field.y * ph - boxH;

  const scale = Math.min(boxW / img.width, boxH / img.height);
  const drawW = img.width * scale;
  const drawH = img.height * scale;
  page.drawImage(img, {
    x: boxLeft + (boxW - drawW) / 2,
    y: boxBottom + (boxH - drawH) / 2,
    width: drawW,
    height: drawH,
  });

  const size = clamp(boxH * 0.2, 4.5, 8);
  drawText(page, caption, {
    center: boxLeft + boxW / 2,
    y: Math.max(boxBottom - size - 1.5, 2),
    size,
    font,
    color: C.stamp,
  });
}

// Draw a logical-order (possibly Hebrew/mixed) string with correct RTL layout,
// aligned to a right edge, a left edge or a center point. See visualRuns().
function drawText(
  page: PDFPage,
  text: string,
  o: { right?: number; left?: number; center?: number; y: number; size: number; font: PDFFont; color: ReturnType<typeof rgb> },
) {
  const runs = visualRuns(toVisual(text));
  const widths = runs.map((r) => o.font.widthOfTextAtSize(r.measure, o.size));
  const total = widths.reduce((a, b) => a + b, 0);
  let x = o.right !== undefined ? o.right - total : o.center !== undefined ? o.center - total / 2 : (o.left ?? 0);
  runs.forEach((r, i) => {
    page.drawText(r.text, { x, y: o.y, size: o.size, font: o.font, color: o.color });
    x += widths[i];
  });
}

function textWidth(font: PDFFont, text: string, size: number): number {
  return visualRuns(toVisual(text)).reduce((a, r) => a + font.widthOfTextAtSize(r.measure, size), 0);
}

// ---------------------------------------------------------------------------
// Certificate of Completion

const W = 595.28;
const H = 841.89;
const M = 40; // page margin
const R = W - M; // right edge (RTL start)
const L = M; // left edge
const LABEL_W = 132; // label column width (right side)
const VAL_R = R - LABEL_W; // value column right edge
const FOOTER_RESERVE = 46;

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
}

class CertWriter {
  page!: PDFPage;
  y = 0;
  pages: PDFPage[] = [];

  constructor(
    private doc: PDFDocument,
    private f: Fonts,
    private documentId: string,
  ) {
    this.newPage(true);
  }

  newPage(first = false) {
    this.page = this.doc.addPage([W, H]);
    this.pages.push(this.page);
    const bandH = first ? 92 : 46;
    this.page.drawRectangle({ x: 0, y: H - bandH, width: W, height: bandH, color: C.green600 });
    this.page.drawRectangle({ x: 0, y: H - bandH, width: W, height: 3, color: C.green500 });
    // Brand mark: rounded tile with a lightning bolt (same as the favicon).
    const icon = first ? 30 : 20;
    const iconY = H - (first ? 30 : 13);
    this.page.drawSvgPath(
      "M15 0 H49 A15 15 0 0 1 64 15 V49 A15 15 0 0 1 49 64 H15 A15 15 0 0 1 0 49 V15 A15 15 0 0 1 15 0 Z",
      { x: L, y: iconY, scale: icon / 64, color: C.white },
    );
    this.page.drawSvgPath("M46 9 L28 35 H37 L33 55 L54 28 H42 Z", {
      x: L,
      y: iconY,
      scale: icon / 64,
      color: C.green600,
    });
    this.page.drawText("EZ.Path.AI", {
      x: L + icon + 8,
      y: iconY - icon + (first ? 8 : 5),
      size: first ? 18 : 12,
      font: this.f.bold,
      color: C.white,
    });
    if (first) {
      this.page.drawText("eSign · Electronic Signature Platform", {
        x: L + icon + 8,
        y: iconY - icon - 8,
        size: 8,
        font: this.f.regular,
        color: C.green100,
      });
      this.rtl("תעודת השלמת חתימה אלקטרונית", R, H - 42, 17, this.f.bold, C.white);
      const en = "Certificate of Completion — Electronic Signature";
      this.page.drawText(en, {
        x: R - this.f.regular.widthOfTextAtSize(en, 9),
        y: H - 60,
        size: 9,
        font: this.f.regular,
        color: C.green100,
      });
      this.y = H - bandH - 26;
    } else {
      this.rtl("תעודת השלמת חתימה — המשך", R, H - 29, 11, this.f.bold, C.white);
      this.y = H - bandH - 22;
    }
  }

  ensure(h: number) {
    if (this.y - h < M + FOOTER_RESERVE) this.newPage(false);
  }

  // Right-aligned (RTL) text at a given right edge.
  rtl(text: string, right: number, y: number, size: number, font: PDFFont, color = C.ink) {
    drawText(this.page, text, { right, y, size, font, color });
  }

  // Wrap logical text to lines that fit maxWidth.
  wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
    const words = sanitize(text).split(" ");
    const lines: string[] = [];
    let cur = "";
    for (const word of words) {
      const next = cur ? `${cur} ${word}` : word;
      if (textWidth(font, next, size) <= maxWidth || !cur) {
        cur = next;
      } else {
        lines.push(cur);
        cur = word;
      }
    }
    if (cur) lines.push(cur);
    // Hard-break any single token that is still too long (e.g. user agents).
    return lines.flatMap((line) => hardBreak(line, font, size, maxWidth));
  }

  // `keep` = minimum space to keep the start of the section together.
  section(he: string, en: string, keep = 40) {
    this.ensure(keep);
    this.y -= 6;
    this.page.drawRectangle({ x: R - 3, y: this.y - 2, width: 3, height: 15, color: C.green500 });
    this.rtl(he, R - 10, this.y, 12.5, this.f.bold);
    this.page.drawText(en.toUpperCase(), {
      x: L,
      y: this.y + 1,
      size: 7.5,
      font: this.f.bold,
      color: C.muted,
    });
    this.y -= 10;
    this.page.drawLine({
      start: { x: L, y: this.y },
      end: { x: R, y: this.y },
      thickness: 0.8,
      color: C.green200,
    });
    this.y -= 16;
  }

  // Label (right) + value (left of it), value wrapped.
  row(label: string, value: string, opts: { mono?: boolean; strong?: boolean } = {}) {
    const size = opts.mono ? 8.6 : 9.8;
    const font = opts.strong ? this.f.bold : this.f.regular;
    const lines = this.wrap(value || "—", font, size, VAL_R - L);
    const h = Math.max(lines.length * 13, 13) + 6;
    this.ensure(h);
    this.rtl(label, R, this.y, 9, this.f.regular, C.muted);
    let ly = this.y;
    for (const line of lines) {
      this.rtl(line, VAL_R, ly, size, font, C.ink);
      ly -= 13;
    }
    this.y -= h;
    this.page.drawLine({
      start: { x: L, y: this.y + 5 },
      end: { x: R, y: this.y + 5 },
      thickness: 0.4,
      color: C.line,
    });
    this.y -= 4;
  }

  signatureRow(label: string, img: PDFImage, caption: string) {
    const boxW = 190;
    const boxH = 64;
    this.ensure(boxH + 24);
    this.rtl(label, R, this.y, 9, this.f.regular, C.muted);
    const top = this.y + 8;
    const left = VAL_R - boxW;
    this.page.drawRectangle({
      x: left,
      y: top - boxH,
      width: boxW,
      height: boxH,
      color: C.white,
      borderColor: C.green200,
      borderWidth: 1,
    });
    const scale = Math.min((boxW - 16) / img.width, (boxH - 12) / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    this.page.drawImage(img, {
      x: left + (boxW - dw) / 2,
      y: top - boxH + (boxH - dh) / 2,
      width: dw,
      height: dh,
    });
    this.y = top - boxH - 11;
    this.rtl(caption, VAL_R, this.y, 7.8, this.f.regular, C.muted);
    this.y -= 16;
  }

  statusBanner(text: string, sub: string) {
    const h = 40;
    this.ensure(h + 10);
    this.page.drawRectangle({
      x: L,
      y: this.y - h + 14,
      width: R - L,
      height: h,
      color: C.green50,
      borderColor: C.green200,
      borderWidth: 1,
    });
    this.rtl(text, R - 14, this.y - 1, 12, this.f.bold, C.green700);
    this.rtl(sub, R - 14, this.y - 16, 8.8, this.f.regular, C.muted);
    this.y -= h + 12;
  }

  paragraphBox(text: string, size = 9.4) {
    const lines = this.wrap(text, this.f.regular, size, R - L - 28);
    const lh = size + 5;
    const h = lines.length * lh + 18;
    this.ensure(h + 8);
    this.page.drawRectangle({
      x: L,
      y: this.y - h + 12,
      width: R - L,
      height: h,
      color: C.green50,
      borderColor: C.green200,
      borderWidth: 0.8,
    });
    let ly = this.y - 2;
    for (const line of lines) {
      this.rtl(line, R - 14, ly, size, this.f.regular, C.ink);
      ly -= lh;
    }
    this.y -= h + 10;
  }

  text(text: string, size = 8.8, color = C.muted, font?: PDFFont) {
    const f = font ?? this.f.regular;
    for (const line of this.wrap(text, f, size, R - L)) {
      this.ensure(size + 6);
      this.rtl(line, R, this.y, size, f, color);
      this.y -= size + 5;
    }
  }

  textLtr(text: string, size = 7.8, color = C.muted) {
    for (const line of this.wrap(text, this.f.regular, size, R - L)) {
      this.ensure(size + 6);
      this.page.drawText(line, { x: L, y: this.y, size, font: this.f.regular, color });
      this.y -= size + 4;
    }
  }

  auditTable(events: AuditEvent[]) {
    const colTime = R; // time column (right)
    const colEvent = R - 112; // event description
    const colIp = L; // IP (left, LTR)
    this.ensure(40);
    this.page.drawRectangle({ x: L, y: this.y - 5, width: R - L, height: 17, color: C.green100 });
    this.rtl("מועד (שעון ישראל)", colTime - 6, this.y, 8.4, this.f.bold, C.green700);
    this.rtl("פעולה", colEvent, this.y, 8.4, this.f.bold, C.green700);
    this.page.drawText("IP", { x: colIp + 6, y: this.y, size: 8.4, font: this.f.bold, color: C.green700 });
    this.y -= 20;
    for (const ev of events) {
      const label = EVENT_LABELS[ev.event] ?? ev.event;
      const desc = ev.detail ? `${label} — ${ev.detail}` : label;
      const lines = this.wrap(desc, this.f.regular, 8.4, colEvent - (L + 96));
      const h = lines.length * 11 + 6;
      this.ensure(h);
      this.rtl(fmtIL(ev.at), colTime - 6, this.y, 8.2, this.f.regular, C.ink);
      let ly = this.y;
      for (const line of lines) {
        this.rtl(line, colEvent, ly, 8.4, this.f.regular, C.ink);
        ly -= 11;
      }
      this.page.drawText(ev.ip ?? "—", { x: colIp + 6, y: this.y, size: 8, font: this.f.regular, color: C.muted });
      this.y -= h;
      this.page.drawLine({
        start: { x: L, y: this.y + 4 },
        end: { x: R, y: this.y + 4 },
        thickness: 0.3,
        color: C.line,
      });
      this.y -= 3;
    }
    this.y -= 6;
  }

  finish() {
    const total = this.pages.length;
    this.pages.forEach((p, i) => {
      p.drawLine({ start: { x: L, y: M + 14 }, end: { x: R, y: M + 14 }, thickness: 0.5, color: C.green200 });
      const footer = `EZ.Path.AI eSign  |  Document ID: ${this.documentId}  |  Certificate page ${i + 1}/${total}`;
      p.drawText(footer, { x: L, y: M, size: 7.2, font: this.f.regular, color: C.muted });
    });
  }
}

function renderCertificate(
  doc: PDFDocument,
  input: SignedPdfInput,
  f: Fonts,
  img: { clientImg: PDFImage; adminImg: PDFImage | null },
  originalPageCount: number,
) {
  const w = new CertWriter(doc, f, input.documentId);
  const c = input.client;

  w.statusBanner(
    "המסמך נחתם והושלם",
    `נחתם ב-${fmtIL(c.signedAt)} (שעון ישראל) · ${c.signedAt.replace("T", " ").slice(0, 19)} UTC`,
  );

  w.section("פרטי המסמך", "Document");
  w.row("שם המסמך", input.title, { strong: true });
  w.row("מזהה מסמך", input.documentId, { mono: true });
  w.row("טביעת אצבע (SHA-256)", input.originalSha256, { mono: true });
  w.row("מספר עמודים במסמך", `${originalPageCount} (לא כולל תעודה זו)`);
  w.row("נשלח לחתימה ע\"י", input.senderName);

  w.section("פרטי החותם וזהותו", "Signer & identity verification");
  w.row("שם מלא", c.name, { strong: true });
  w.row("כתובת אימייל", `${c.email} — מאומתת`);
  w.row("אימות זהות", `קוד חד-פעמי (OTP) שנשלח לאימייל ואומת ב-${fmtIL(c.emailVerifiedAt)}`);
  w.row("שיטת חתימה", c.method === "draw" ? "חתימה בכתב יד (ציור על המסך)" : "הקלדת השם המלא כחתימה");
  w.row("מועד החתימה", `${fmtIL(c.signedAt)} (שעון ישראל)`);
  w.row("כתובת IP", c.ip ?? "לא זמינה", { mono: true });
  w.row("מכשיר / דפדפן", c.userAgent ?? "לא זמין", { mono: true });
  w.signatureRow("חתימת הלקוח", img.clientImg, `${c.name} · ${fmtIL(c.signedAt)}`);

  if (input.admin && img.adminImg) {
    w.section("חתימת השולח", "Sender signature", 170);
    w.row("חתם בשם", input.senderName, { strong: true });
    if (input.admin.signedAt) w.row("מועד חתימת השולח", `${fmtIL(input.admin.signedAt)} (שעון ישראל)`);
    w.signatureRow("חתימת השולח", img.adminImg, input.senderName);
  }

  w.section("היסטוריית אירועים", "Audit trail", 110);
  w.auditTable(compactEvents(input.events));

  w.section("הצהרת החותם", "Signer consent", 120);
  w.paragraphBox(input.consentText);
  w.text(`החותם אישר במפורש את ההצהרה לעיל לפני החתימה. גרסת הצהרה: ${input.consentVersion}`, 8.2);

  w.section("תוקף משפטי ואימות מקוריות", "Legal validity & verification", 150);
  w.text(
    `חתימה זו בוצעה באמצעים אלקטרוניים בהתאם ל${LEGAL_BASIS}. זהות החותם אומתה באמצעות קוד חד-פעמי ` +
      "שנשלח לכתובת האימייל שלו, החתימה נוצרה בשליטתו הבלעדית, וכל אירוע נרשם עם חותמת זמן מהשרת. " +
      "טביעת האצבע הדיגיטלית (SHA-256) של המסמך המקורי ושל הקובץ החתום נשמרות במערכת, כך שכל שינוי " +
      "במסמך לאחר החתימה ניתן לזיהוי.",
    9,
    C.ink,
  );
  w.y -= 4;
  w.text(`לאימות מקוריות המסמך ושלמותו: ${input.verifyUrl}`, 9.4, C.green700, f.bold);
  w.y -= 4;
  w.textLtr(
    "This certificate is an integral part of the signed document. The signer's identity was verified " +
      "by a one-time code sent to their email address. Every event was timestamped by the server. " +
      `Verify this document's authenticity and integrity at ${input.verifyUrl} (Document ID ${input.documentId}).`,
  );

  w.finish();
}

// Keep the audit trail readable: collapse repeated "viewed" events.
function compactEvents(events: AuditEvent[]): AuditEvent[] {
  const views = events.filter((e) => e.event === "viewed");
  const others = events.filter((e) => e.event !== "viewed");
  const keep: AuditEvent[] = [...others];
  if (views.length) {
    keep.push({ ...views[0], detail: views.length > 1 ? `צפייה ראשונה (סה"כ ${views.length} צפיות)` : null });
    if (views.length > 1) keep.push({ ...views[views.length - 1], detail: "צפייה אחרונה" });
  }
  return keep.sort((a, b) => a.at.localeCompare(b.at)).slice(-26);
}

// ---------------------------------------------------------------------------
// helpers

function hardBreak(line: string, font: PDFFont, size: number, maxWidth: number): string[] {
  if (textWidth(font, line, size) <= maxWidth) return [line];
  const out: string[] = [];
  let cur = "";
  for (const ch of line) {
    if (textWidth(font, cur + ch, size) > maxWidth && cur) {
      out.push(cur);
      cur = ch;
    } else {
      cur += ch;
    }
  }
  if (cur) out.push(cur);
  return out;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

// "11/12/2026 14:35:07" in Israel time (en-GB parts avoid RTL marks).
export function fmtIL(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(new Date(iso));
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${g("day")}/${g("month")}/${g("year")} ${g("hour")}:${g("minute")}:${g("second")}`;
}

async function imageToPdf(imageBytes: Uint8Array): Promise<PDFDocument> {
  const doc = await PDFDocument.create();
  let img;
  try {
    img = await doc.embedPng(imageBytes);
  } catch {
    img = await doc.embedJpg(imageBytes);
  }
  const page = doc.addPage([img.width, img.height]);
  page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
  return doc;
}
