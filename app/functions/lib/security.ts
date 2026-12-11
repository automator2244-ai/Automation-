// Small security helpers shared by the Pages Functions.
import type { Env } from "./util";

// DEV_MODE (no admin password, OTP shown on screen, emails skipped) is only
// honoured on a local host, so a misconfigured production variable can never
// open the admin area or leak one-time codes.
export function isDev(env: Env, request: Request): boolean {
  if (!env.DEV_MODE) return false;
  const host = new URL(request.url).hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// CSRF defence for state-changing requests: browsers always send Origin on
// cross-origin POST/DELETE, so a mismatching Origin means another site (even
// a same-site subdomain, which SameSite cookies do not stop) sent it.
export function isSameOriginRequest(request: Request): boolean {
  if (SAFE_METHODS.has(request.method)) return true;
  const origin = request.headers.get("Origin");
  if (origin) return origin === new URL(request.url).origin;
  const site = request.headers.get("Sec-Fetch-Site");
  return !site || site === "same-origin" || site === "none";
}

export type SniffedFile = { fileType: "pdf" | "image"; contentType: string; ext: string };

// Identify an uploaded file by its content (not its claimed type). Only
// formats the signed-PDF engine can embed are accepted: PDF, PNG and JPEG.
export function sniffFile(bytes: Uint8Array): SniffedFile | null {
  const b = bytes;
  if (b.length > 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) {
    return { fileType: "pdf", contentType: "application/pdf", ext: "pdf" };
  }
  if (isPng(b)) return { fileType: "image", contentType: "image/png", ext: "png" };
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return { fileType: "image", contentType: "image/jpeg", ext: "jpeg" };
  }
  return null;
}

export function isPng(b: Uint8Array): boolean {
  return (
    b.length > 8 &&
    b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
    b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a
  );
}

// Single-line, printable text (strips control/bidi-override characters that
// could break email subjects or spoof text direction), length-capped.
export function cleanText(value: string, max: number): string {
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}
