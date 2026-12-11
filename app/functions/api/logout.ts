// POST /api/logout  -> clears the admin session cookie.
import type { Env } from "../lib/util";
import { json } from "../lib/util";
import { clearCookie } from "../lib/auth";
import { isDev } from "../lib/security";

export const onRequestPost: PagesFunction<Env> = async ({ env, request }) => {
  return json({ ok: true }, 200, { "Set-Cookie": clearCookie(!isDev(env, request)) });
};
