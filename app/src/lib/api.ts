// Thin fetch client for the Pages Functions API.
import type {
  QuoteSummary,
  PublicQuote,
  CreateQuoteResult,
  SubmitSignaturePayload,
  SubmitSignatureResult,
  SignatureField,
  SendOtpPayload,
  SendOtpResult,
  VerifyOtpPayload,
  VerifyOtpResult,
  VerifyDocumentResult,
  AuditEvent,
  FinalizeResult,
} from "../../shared/types";

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let msg = `error ${res.status}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body?.error) msg = body.error;
    } catch {
      /* ignore */
    }
    throw new ApiError(msg, res.status);
  }
  return (await res.json()) as T;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

// ---- auth ----
export async function checkAuth(): Promise<boolean> {
  const res = await fetch("/api/admin/me");
  return res.ok;
}

export async function login(password: string): Promise<void> {
  const res = await fetch("/api/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    let msg = "התחברות נכשלה";
    try {
      const b = (await res.json()) as { error?: string };
      if (b?.error) msg = b.error;
    } catch {
      /* ignore */
    }
    throw new ApiError(msg, res.status);
  }
}

export async function logout(): Promise<void> {
  await fetch("/api/logout", { method: "POST" });
}

// ---- admin ----
export async function listQuotes(): Promise<QuoteSummary[]> {
  const data = await req<{ quotes: QuoteSummary[] }>("/api/admin/quotes");
  return data.quotes;
}

export interface AdminSignatureInput {
  adminField?: SignatureField | null;
  adminSignatureDataUrl?: string | null;
  adminMethod?: "draw" | "type";
}

export async function createQuote(
  file: File,
  title: string,
  field: SignatureField,
  admin?: AdminSignatureInput,
): Promise<CreateQuoteResult> {
  const form = new FormData();
  form.append("file", file);
  form.append("title", title);
  form.append("field", JSON.stringify(field));
  if (admin?.adminField) form.append("adminField", JSON.stringify(admin.adminField));
  if (admin?.adminSignatureDataUrl) form.append("adminSignatureDataUrl", admin.adminSignatureDataUrl);
  if (admin?.adminMethod) form.append("adminMethod", admin.adminMethod);
  return req<CreateQuoteResult>("/api/admin/quotes", { method: "POST", body: form });
}

export interface QuoteDetail {
  id: string;
  token: string;
  title: string;
  fileType: "pdf" | "image";
  status: "sent" | "viewed" | "signed";
  field: SignatureField;
  createdAt: string;
  viewedAt: string | null;
  originalSha256: string | null;
  adminSignedAt: string | null;
  events: AuditEvent[];
  signUrl: string;
  fileUrl: string;
  signature: {
    signerEmail: string;
    signerName: string | null;
    method: "draw" | "type";
    signedAt: string;
    signerIp: string | null;
    userAgent: string | null;
    clientWantsCopy: boolean;
    emailVerifiedAt: string | null;
    verificationMethod: string | null;
    consentText: string | null;
    originalSha256: string | null;
    signedSha256: string | null;
    completed: boolean; // signed PDF + certificate produced
    deliveredAt: string | null; // signed copy emailed to both parties
    signedPdfUrl: string | null;
  } | null;
}

export async function getQuoteDetail(id: string): Promise<QuoteDetail> {
  return req<QuoteDetail>(`/api/admin/quote?id=${encodeURIComponent(id)}`);
}

export async function deleteQuote(id: string): Promise<void> {
  await req<{ ok: true }>(`/api/admin/quote?id=${encodeURIComponent(id)}`, { method: "DELETE" });
}

// ---- public ----
export async function getPublicQuote(token: string): Promise<PublicQuote> {
  return req<PublicQuote>(`/api/s?token=${encodeURIComponent(token)}`);
}

export function submitSignature(payload: SubmitSignaturePayload): Promise<SubmitSignatureResult> {
  return postJson<SubmitSignatureResult>("/api/sign", payload);
}

// After signing, the signed PDF + certificate are produced in small server
// steps. Calls the step endpoint until done (with retries/backoff). Returns
// true when the document is complete and delivered.
export async function runFinalize(
  step: () => Promise<FinalizeResult>,
  onProgress?: (r: FinalizeResult) => void,
  maxCalls = 14,
): Promise<boolean> {
  let failures = 0;
  for (let i = 0; i < maxCalls; i++) {
    try {
      const r = await step();
      onProgress?.(r);
      if (r.done) return true;
      if (r.busy) await sleep(1200);
      failures = 0;
    } catch {
      failures++;
      if (failures >= 4) return false;
      await sleep(800 * failures);
    }
  }
  return false;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function finalizeSigned(token: string): Promise<boolean> {
  return runFinalize(() => postJson<FinalizeResult>("/api/sign/finalize", { token }));
}

export function adminFinalize(id: string, onProgress?: (r: FinalizeResult) => void): Promise<boolean> {
  return runFinalize(() => postJson<FinalizeResult>("/api/admin/finalize", { id }), onProgress);
}

export function adminResend(id: string): Promise<{ ok: true }> {
  return postJson<{ ok: true }>("/api/admin/finalize", { id, action: "resend" });
}

// ---- identity verification (one-time email code) ----
const postJson = <T>(url: string, body: unknown) =>
  req<T>(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

export function sendOtp(payload: SendOtpPayload): Promise<SendOtpResult> {
  return postJson<SendOtpResult>("/api/otp/send", payload);
}

export function verifyOtp(payload: VerifyOtpPayload): Promise<VerifyOtpResult> {
  return postJson<VerifyOtpResult>("/api/otp/verify", payload);
}

// ---- public authenticity check ----
export function verifyDocument(q: { hash?: string; id?: string }): Promise<VerifyDocumentResult> {
  const qs = q.hash ? `hash=${encodeURIComponent(q.hash)}` : `id=${encodeURIComponent(q.id ?? "")}`;
  return req<VerifyDocumentResult>(`/api/verify?${qs}`);
}

// SHA-256 of a file, computed locally in the browser (the file is never uploaded).
export async function sha256OfFile(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
