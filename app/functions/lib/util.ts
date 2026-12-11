// Shared server-side helpers for the Pages Functions.

export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  ASSETS: Fetcher; // Pages static assets (used to load the PDF fonts)
  RESEND_API_KEY?: string;
  ADMIN_PASSWORD?: string;
  NOTIFY_EMAIL: string;
  MAIL_FROM: string;
  MAIL_FROM_NAME: string;
  APP_BASE_URL: string;
  ADMIN_EMAILS: string;
  DEV_MODE?: string;
}

export function json(data: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

export function apiError(message: string, status = 400): Response {
  return json({ error: message }, status);
}

// Cryptographically strong, URL-safe token for public quote links.
export function randomToken(bytes = 24): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function uuid(): string {
  return crypto.randomUUID();
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

// The base URL used to build public links. Prefer the configured value,
// fall back to the request origin (useful in local dev).
export function baseUrl(env: Env, request: Request): string {
  if (env.APP_BASE_URL && !env.DEV_MODE) return env.APP_BASE_URL.replace(/\/$/, "");
  return new URL(request.url).origin;
}

// Decode a data URL (e.g. "data:image/png;base64,....") into raw bytes.
export function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; contentType: string } {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl);
  if (!match) throw new Error("invalid data url");
  const contentType = match[1] || "application/octet-stream";
  const isBase64 = !!match[2];
  const data = match[3];
  if (isBase64) {
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return { bytes, contentType };
  }
  return { bytes: new TextEncoder().encode(decodeURIComponent(data)), contentType };
}

// Resolve the Resend API key. Prefers the exact RESEND_API_KEY, but also accepts
// any env var whose name starts with RESEND_API_KEY (e.g. a dashboard secret
// accidentally named "RESEND_API_KEY_24_8_26"), so a naming slip doesn't break
// email delivery.
export function resendApiKey(env: Env): string | undefined {
  const record = env as unknown as Record<string, unknown>;
  const direct = record["RESEND_API_KEY"];
  if (typeof direct === "string" && direct) return direct;
  for (const [k, v] of Object.entries(record)) {
    if (k.startsWith("RESEND_API_KEY") && typeof v === "string" && v) return v;
  }
  return undefined;
}
