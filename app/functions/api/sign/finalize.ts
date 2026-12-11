// POST /api/sign/finalize  { token }
// Runs the next step of producing + delivering the signed PDF (see
// lib/finalize.ts). The signing page calls it repeatedly right after the
// signature is recorded, until { done: true }. Token-gated, idempotent and
// rate-limited; it can only complete a document that was already signed.
import type { Env } from "../../lib/util";
import { json, apiError } from "../../lib/util";
import { getQuoteByToken } from "../../lib/db";
import { rateLimit } from "../../lib/evidence";
import { finalizeStep } from "../../lib/finalize";

export const onRequestPost: PagesFunction<Env> = async ({ env, request }) => {
  let token = "";
  try {
    token = String(((await request.json()) as { token?: string }).token ?? "");
  } catch {
    return apiError("invalid body");
  }
  if (!token) return apiError("invalid body");
  const quote = await getQuoteByToken(env, token);
  if (!quote) return apiError("not found", 404);
  if (!(await rateLimit(env, `finalize:${quote.id}`, 60, 3600))) return apiError("יותר מדי בקשות", 429);

  const result = await finalizeStep(env, request, quote.id);
  if ("error" in result) return apiError(result.error, result.status);
  return json(result);
};
