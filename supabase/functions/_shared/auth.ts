// Shared helpers for the QuranHub Portal Edge Functions.
//
// Every function in this directory imports from here. The helpers enforce
// the rules that ALL portal Edge Functions share:
//   - CORS allow-list (portal origins only) + OPTIONS handling
//   - the { ok, data?, error? } response shape the client invoker
//     (src/lib/edge-functions.ts) expects
//   - caller verification: the caller's Bearer access token is validated
//     with the anon client, then the caller's profiles.role must be
//     "admin" (checked with the service client — never trust a role
//     claim from the request body). Mirrors src/lib/roles.ts requireAdmin.
//   - audit writes (best-effort, never a gate) — mirrors src/lib/audit.ts
//   - invite/recovery link minting — mirrors src/lib/invite-links.ts
//     generateInviteLink (generateLink type "recovery", redirect to
//     <origin>/reset-password). No email is ever sent from an Edge
//     Function — SMTP is not configured; the link is returned for the
//     admin to share directly.
//
// Secrets come from Edge Function environment variables (set with
// `supabase secrets set` — see supabase/functions/README.md). No key or
// secret is hardcoded here, and none is ever returned in a response.
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

/** Origins allowed to call these functions (the portal's own origins). */
export const ALLOWED_ORIGINS = [
  "https://portal.quranhub.online",
  "https://nazeerburhani.github.io",
  "http://localhost:3000",
];

/** CORS headers for a request. Only an allow-listed Origin gets
 *  Access-Control-Allow-Origin; any other origin gets no CORS grant. */
export function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
  if (ALLOWED_ORIGINS.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

/** True when this request is a CORS preflight. */
export function isPreflight(req: Request): boolean {
  return req.method === "OPTIONS";
}

export function preflightResponse(req: Request): Response {
  return new Response(null, { status: 204, headers: corsHeaders(req) });
}

function jsonResponse(
  req: Request,
  status: number,
  body: Record<string, unknown>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), "Content-Type": "application/json" },
  });
}

/** Success: { ok: true, data } — the shape src/lib/edge-functions.ts expects. */
export function ok<T>(req: Request, data: T, status = 200): Response {
  return jsonResponse(req, status, { ok: true, data });
}

/** Failure: { ok: false, error } — the shape src/lib/edge-functions.ts expects. */
export function fail(req: Request, message: string, status = 400): Response {
  return jsonResponse(req, status, { ok: false, error: message });
}

/** Service-role client — BYPASSES RLS. Only ever used inside a function
 *  after requireAdmin has passed. Created from Edge Function secrets. */
export function serviceClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  return createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * Verify the caller is a signed-in admin.
 *  1. Read the Authorization Bearer access token.
 *  2. Validate it with the anon client (auth.getUser).
 *  3. Check that user's profiles.role === "admin" via the service client.
 * Returns { admin, service } on success, or { error } — a ready-to-return
 * Response with 401/403 — on failure. Mirrors src/lib/roles.ts requireAdmin.
 */
export async function requireAdmin(
  req: Request,
): Promise<
  | { admin: { id: string; email?: string }; service: SupabaseClient }
  | { error: Response }
> {
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !anonKey || !serviceKey) {
    return {
      error: fail(
        req,
        "Edge Function is not configured (missing secrets)",
        500,
      ),
    };
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  const token = authHeader.startsWith("Bearer ")
    ? authHeader.slice("Bearer ".length).trim()
    : "";
  if (!token) return { error: fail(req, "Not signed in", 401) };

  const anon = createClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const {
    data: { user },
    error: userErr,
  } = await anon.auth.getUser(token);
  if (userErr || !user) return { error: fail(req, "Not signed in", 401) };

  const service = serviceClient();
  const { data: profile } = await service
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  if ((profile as { role?: string } | null)?.role !== "admin") {
    return { error: fail(req, "You do not have permission to do this", 403) };
  }
  return { admin: { id: user.id, email: user.email }, service };
}

/** Parse a JSON request body. Returns null + a 400 Response on bad JSON. */
export async function jsonBody<T>(
  req: Request,
): Promise<{ body: T } | { error: Response }> {
  try {
    const body = (await req.json()) as T;
    return { body };
  } catch {
    return { error: fail(req, "Request body must be valid JSON") };
  }
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Random temporary password — mirrors src/lib/passwords.ts
 *  randomPassword (12 random bytes, base64url). The password is never
 *  shown to anyone and never returned: the person gets in through a
 *  one-time invite link instead (G8 rule). */
export function randomPassword(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Audit-log write — best-effort by design: a failed audit insert must
 *  never break the action it records. Mirrors src/lib/audit.ts. */
export async function writeAudit(
  service: SupabaseClient,
  actorId: string | null,
  action: string,
  details: Record<string, unknown>,
): Promise<void> {
  try {
    await service.from("audit_log").insert({
      actor_id: actorId,
      action,
      details,
    });
  } catch {
    // Audit is a record, not a gate — the caller already succeeded.
  }
}

/** Portal origin for invite/reset link redirects — APP_URL when set,
 *  else the live portal origin. (NEXT_PUBLIC_APP_URL is the Next.js
 *  name for the same value; APP_URL is the Edge Function secret name.) */
export function appOrigin(): string {
  return (
    Deno.env.get("APP_URL") ??
    Deno.env.get("NEXT_PUBLIC_APP_URL") ??
    "https://portal.quranhub.online"
  );
}

/**
 * Mint a one-time invite/reset link for an account. Mirrors
 * src/lib/invite-links.ts generateInviteLink: generateLink type
 * "recovery", redirect to <origin>/reset-password. Returns the link,
 * or null when Supabase could not mint one.
 */
export async function mintRecoveryLink(
  service: SupabaseClient,
  email: string,
): Promise<string | null> {
  const { data, error } = await service.auth.admin.generateLink({
    type: "recovery",
    email,
    options: { redirectTo: `${appOrigin()}/reset-password` },
  });
  if (error || !data?.properties?.action_link) return null;
  return data.properties.action_link;
}

/** Note shown with a link that was NOT emailed (SMTP is not configured
 *  in the static portal — the admin shares the link directly, e.g. on
 *  WhatsApp). Mirrors the [action] route's fallback note. */
export const SHARE_LINK_NOTE =
  "Share this link with the person — reset emails are not set up yet (SMTP is not configured).";
