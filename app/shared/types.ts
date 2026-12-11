// Types shared between the React frontend (src/) and the Pages Functions (functions/).

export type QuoteStatus = "sent" | "viewed" | "signed";
export type FileType = "pdf" | "image";
export type SignMethod = "draw" | "type";

export interface SignatureField {
  page: number; // 1-based (relevant for multi-page PDFs)
  x: number; // 0..1 fraction of page width (left edge of box)
  y: number; // 0..1 fraction of page height from top (top edge of box)
  w: number; // 0..1 fraction of page width
  h: number; // 0..1 fraction of page height
}

// What the admin dashboard sees for each quote.
export interface QuoteSummary {
  id: string;
  token: string;
  title: string;
  fileType: FileType;
  status: QuoteStatus;
  createdAt: string;
  viewedAt: string | null;
  signedAt: string | null;
  signerEmail: string | null;
  signerName: string | null;
  signUrl: string; // full public link
}

// What the public signing page needs to render a quote (no sensitive fields).
export interface PublicQuote {
  token: string;
  documentId: string;
  title: string;
  fileType: FileType;
  fileUrl: string; // served through the Worker
  field: SignatureField; // the CLIENT's signature box
  // The admin's own signature, applied at creation time, shown read-only.
  adminField: SignatureField | null;
  adminSignatureUrl: string | null;
  status: QuoteStatus;
  // Exact legal wording the signer agrees to (served by the server so the
  // text shown == the text recorded).
  consentText: string;
  consentVersion: string;
}

export interface CreateQuoteResult {
  id: string;
  token: string;
  signUrl: string;
}

// ---- identity verification (email one-time code) ----
export interface SendOtpPayload {
  token: string;
  email: string;
  name: string;
}

export interface SendOtpResult {
  ok: true;
  verificationId: string;
  maskedEmail: string;
  expiresAt: string;
  resendAfterSeconds: number;
  devCode?: string; // local development only (DEV_MODE)
}

export interface VerifyOtpPayload {
  token: string;
  verificationId: string;
  code: string;
}

export interface VerifyOtpResult {
  ok: true;
  verifyToken: string;
}

// ---- signing ----
export interface SubmitSignaturePayload {
  token: string;
  verifyToken: string; // proof of email verification (identity)
  method: SignMethod;
  signatureDataUrl: string; // PNG data URL of the signature image
  consent: boolean;
  consentVersion: string;
}

export interface SubmitSignatureResult {
  ok: true;
  signedAt: string;
  documentId: string;
  emailedTo: string; // masked
}

// The signed PDF + certificate are completed in small steps after signing
// (see functions/lib/finalize.ts). The client calls /api/sign/finalize until
// `done` is true.
export type FinalizeStage = "stamp" | "certificate" | "assemble" | "deliver" | "done";
export interface FinalizeResult {
  done: boolean;
  stage: FinalizeStage; // the stage that will run next ("done" when complete)
  busy?: boolean; // another request is running a step right now
}

// ---- public authenticity check ----
export interface VerifyDocumentResult {
  found: boolean;
  matchedBy?: "hash" | "id";
  documentId?: string;
  title?: string;
  status?: QuoteStatus;
  signerName?: string | null;
  signerEmailMasked?: string | null;
  signedAt?: string | null;
  emailVerified?: boolean;
  signedSha256?: string | null;
  originalSha256?: string | null;
}

// ---- admin evidence view ----
export interface AuditEvent {
  event: string;
  at: string;
  ip: string | null;
  userAgent: string | null;
  detail: string | null;
}
