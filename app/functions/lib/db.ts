// D1 access helpers and row types.
import type { Env } from "./util";
import type { QuoteStatus, FileType, SignMethod } from "../../shared/types";

export interface QuoteRow {
  id: string;
  token: string;
  title: string;
  file_key: string;
  file_type: FileType;
  sig_page: number;
  sig_x: number;
  sig_y: number;
  sig_w: number;
  sig_h: number;
  admin_sig_page: number | null;
  admin_sig_x: number | null;
  admin_sig_y: number | null;
  admin_sig_w: number | null;
  admin_sig_h: number | null;
  admin_signature_key: string | null;
  admin_sig_method: string | null;
  status: QuoteStatus;
  notify_email: string;
  created_at: string;
  viewed_at: string | null;
  original_sha256: string | null;
  admin_signed_at: string | null;
}

export interface SignatureRow {
  id: string;
  quote_id: string;
  signer_email: string;
  signer_name: string | null;
  method: SignMethod;
  signature_key: string;
  signed_pdf_key: string | null;
  signed_at: string;
  signer_ip: string | null;
  user_agent: string | null;
  client_wants_copy: number;
  email_verified_at: string | null;
  verification_method: string | null;
  consent_text: string | null;
  original_sha256: string | null;
  signed_sha256: string | null;
  finalize_lock: number | null;
  delivered_at: string | null;
}

export interface VerificationRow {
  id: string;
  quote_id: string;
  email: string;
  signer_name: string;
  code_hash: string;
  expires_at: string;
  attempts: number;
  verified_at: string | null;
  verify_token: string | null;
  used_at: string | null;
  created_at: string;
  ip: string | null;
  user_agent: string | null;
}

export async function getQuoteByToken(env: Env, token: string): Promise<QuoteRow | null> {
  return env.DB.prepare("SELECT * FROM quotes WHERE token = ?").bind(token).first<QuoteRow>();
}

export async function getQuoteById(env: Env, id: string): Promise<QuoteRow | null> {
  return env.DB.prepare("SELECT * FROM quotes WHERE id = ?").bind(id).first<QuoteRow>();
}

export async function getSignatureByQuoteId(
  env: Env,
  quoteId: string,
): Promise<SignatureRow | null> {
  return env.DB.prepare("SELECT * FROM signatures WHERE quote_id = ? ORDER BY signed_at DESC LIMIT 1")
    .bind(quoteId)
    .first<SignatureRow>();
}
