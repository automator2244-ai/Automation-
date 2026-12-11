// Evidence helpers: audit trail, document fingerprints (SHA-256), request
// metadata and simple D1-backed rate limiting.
import type { Env } from "./util";
import { uuid, nowIso } from "./util";
import type { AuditEvent } from "../../shared/types";

export interface ClientMeta {
  ip: string | null;
  userAgent: string | null;
}

export function clientMeta(request: Request): ClientMeta {
  return {
    ip: request.headers.get("CF-Connecting-IP"),
    userAgent: (request.headers.get("user-agent") ?? "").slice(0, 400) || null,
  };
}

export async function sha256Hex(data: Uint8Array | ArrayBuffer | string): Promise<string> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function logEvent(
  env: Env,
  quoteId: string,
  event: string,
  meta: ClientMeta | null,
  detail?: string,
  at: string = nowIso(),
): Promise<void> {
  try {
    await env.DB.prepare(
      "INSERT INTO audit_events (id, quote_id, event, at, ip, user_agent, detail) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
      .bind(uuid(), quoteId, event, at, meta?.ip ?? null, meta?.userAgent ?? null, detail ?? null)
      .run();
  } catch (err) {
    // The audit log must never break the main flow.
    console.error("audit log failed", err);
  }
}

export async function listEvents(env: Env, quoteId: string): Promise<AuditEvent[]> {
  const { results } = await env.DB.prepare(
    "SELECT event, at, ip, user_agent, detail FROM audit_events WHERE quote_id = ? ORDER BY at ASC",
  )
    .bind(quoteId)
    .all<{ event: string; at: string; ip: string | null; user_agent: string | null; detail: string | null }>();
  return (results ?? []).map((r) => ({
    event: r.event,
    at: r.at,
    ip: r.ip,
    userAgent: r.user_agent,
    detail: r.detail,
  }));
}

// Fixed-window rate limiter. Returns true if the action is allowed.
export async function rateLimit(env: Env, key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare("SELECT window_start, count FROM rate_limits WHERE key = ?")
    .bind(key)
    .first<{ window_start: number; count: number }>();
  if (!row || now - row.window_start >= windowSeconds) {
    await env.DB.prepare(
      "INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1) ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = 1",
    )
      .bind(key, now)
      .run();
    return true;
  }
  if (row.count >= limit) return false;
  await env.DB.prepare("UPDATE rate_limits SET count = count + 1 WHERE key = ?").bind(key).run();
  return true;
}

// Uniform 6-digit one-time code (rejection sampling avoids modulo bias).
export function generateOtp(): string {
  const buf = new Uint32Array(1);
  const max = 4_294_000_000; // largest multiple of 1e6 below 2^32
  do {
    crypto.getRandomValues(buf);
  } while (buf[0] >= max);
  return String(buf[0] % 1_000_000).padStart(6, "0");
}

export function otpHash(quoteId: string, verificationId: string, code: string): Promise<string> {
  return sha256Hex(`${quoteId}:${verificationId}:${code}`);
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
