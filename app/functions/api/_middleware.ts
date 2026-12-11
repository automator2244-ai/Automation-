// Runs for every /api/* request (before the /api/admin gate).
// - Rejects cross-origin state-changing requests (CSRF defence).
// - Adds security headers: Cloudflare Pages' public/_headers file does NOT
//   apply to Functions responses, so they are set here.
// - Never caches API responses (quote data, signed PDFs, evidence).
// - Hides internal error details behind a generic message.
import type { Env } from "../lib/util";
import { apiError } from "../lib/util";
import { isSameOriginRequest } from "../lib/security";

export const onRequest: PagesFunction<Env> = async ({ request, next }) => {
  if (!isSameOriginRequest(request)) return withHeaders(apiError("forbidden", 403));

  let res: Response;
  try {
    res = await next();
  } catch (err) {
    console.error("unhandled api error", err);
    res = apiError("אירעה שגיאה. נסו שוב.", 500);
  }
  return withHeaders(res);
};

function withHeaders(res: Response): Response {
  const out = new Response(res.body, res);
  const h = out.headers;
  h.set("X-Content-Type-Options", "nosniff");
  h.set("Referrer-Policy", "no-referrer");
  h.set("X-Frame-Options", "DENY");
  h.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  h.set("X-Robots-Tag", "noindex, nofollow");
  h.set("Cross-Origin-Resource-Policy", "same-origin");
  if (!h.has("Cache-Control")) h.set("Cache-Control", "no-store");
  if ((h.get("Content-Type") ?? "").includes("json")) {
    h.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  }
  return out;
}
