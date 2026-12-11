// POST /api/admin/finalize  { id, action?: "step" | "resend" }
// Admin-side completion: runs the next completion step for a signed quote
// (used when the signer closed the page before it finished), or re-sends the
// signed copy to both parties. Protected by the admin middleware.
import type { Env } from "../../lib/util";
import { json, apiError } from "../../lib/util";
import { finalizeStep, resendSignedCopy } from "../../lib/finalize";

export const onRequestPost: PagesFunction<Env> = async ({ env, request }) => {
  let body: { id?: string; action?: string };
  try {
    body = await request.json();
  } catch {
    return apiError("invalid body");
  }
  if (!body.id) return apiError("invalid body");

  if (body.action === "resend") {
    const ok = await resendSignedCopy(env, request, body.id);
    return ok ? json({ ok: true }) : apiError("המסמך החתום עדיין לא מוכן", 409);
  }
  const result = await finalizeStep(env, request, body.id);
  if ("error" in result) return apiError(result.error, result.status);
  return json(result);
};
