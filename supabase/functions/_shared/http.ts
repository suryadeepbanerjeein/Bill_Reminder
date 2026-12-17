// Shared HTTP helpers for Edge Functions.
// Sanitizes error responses so no internal message (Postgres/Resend/Supabase
// internals) ever reaches a caller. Full detail goes to function logs, and a
// requestId is returned so an incident can be correlated with the logs.

import { corsHeaders } from "./cors.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a canonical UUID string. Guards uuid columns from malformed input
 *  (Postgres rejects it with 22P02, which would otherwise surface as a 500). */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export function internalError(
  req: Request,
  context: string,
  err: unknown,
  status = 500
): Response {
  const requestId = crypto.randomUUID();
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[${context}] requestId=${requestId} error=${message}`);
  return new Response(
    JSON.stringify({ error: "Internal error", requestId }),
    {
      status,
      headers: { ...corsHeaders(req), "Content-Type": "application/json" },
    }
  );
}
