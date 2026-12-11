// POST /api/login  { password }  -> sets the signed admin session cookie.
// Public endpoint (this is how the admin authenticates).
import type { Env } from "../lib/util";
import { json, apiError } from "../lib/util";
import { createSessionToken, sessionCookie, timingSafeEqual } from "../lib/auth";
import { clientMeta, rateLimit, sha256Hex } from "../lib/evidence";
import { isDev } from "../lib/security";

export const onRequestPost: PagesFunction<Env> = async ({ env, request }) => {
  if (!env.ADMIN_PASSWORD) return apiError("admin password not configured", 500);

  let password = "";
  try {
    const body = (await request.json()) as { password?: string };
    password = typeof body.password === "string" ? body.password : "";
  } catch {
    return apiError("invalid body");
  }

  // Brute-force protection: max 10 attempts per IP per 15 minutes.
  const { ip } = clientMeta(request);
  if (!(await rateLimit(env, `login:${ip ?? "unknown"}`, 10, 15 * 60))) {
    return apiError("יותר מדי ניסיונות התחברות. נסו שוב בעוד 15 דקות.", 429);
  }

  // Compare fixed-length digests so neither content nor length leaks by timing.
  const [given, expected] = await Promise.all([sha256Hex(password), sha256Hex(env.ADMIN_PASSWORD)]);
  if (!timingSafeEqual(given, expected)) {
    return apiError("סיסמה שגויה", 401);
  }

  const token = await createSessionToken(env.ADMIN_PASSWORD);
  const secure = !isDev(env, request);
  return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(token, secure) });
};
