// forgot-password-link — mint a password-reset / invite link (admin only).
//
// Mirrors the "reset" and "resend" actions of
// POST /api/admin/accounts/[id]/[action]: generateLink type "recovery"
// with redirect to <origin>/reset-password. When the portal's SMTP was
// configured, the route EMAILED the link and returned emailed: true;
// when SMTP was not configured it returned the link for the admin to
// share directly. SMTP is not configured in the static portal and no
// email is ever sent from this function, so it always returns the link
// (emailed: false) with the "share this link" note.
//
// ADMIN-ONLY by design. The PUBLIC forgot-password page must NOT call
// this function — a public endpoint that returns reset links would let
// anyone mint a password-reset link for any account. The public page
// instead calls supabase.auth.resetPasswordForEmail() directly from the
// browser (Supabase Auth sends the email itself) — that is path 2 of
// POST /api/auth/forgot-password, which already works without a server.
//
// Request body:
//   { email: string, kind?: "reset" | "invite" }   — or —
//   { userId: string, kind?: "reset" | "invite" }  (email looked up via getUserById)
// kind "invite" mirrors the route's "resend" action (audit "invite_resent");
// kind "reset" (default) mirrors "reset" (audit "password_reset_link_generated").
//
// Response: { ok: true, data: { emailed: false, action_link, email, note } }
// Errors: { ok: false, error } with 400/401/403/404/500.
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import {
  EMAIL_RE,
  SHARE_LINK_NOTE,
  fail,
  isPreflight,
  jsonBody,
  mintRecoveryLink,
  ok,
  preflightResponse,
  requireAdmin,
  writeAudit,
} from "../_shared/auth.ts";

type ForgotBody = { email?: string; userId?: string; kind?: string };

serve(async (req) => {
  if (isPreflight(req)) return preflightResponse(req);
  if (req.method !== "POST") return fail(req, "Method not allowed", 405);

  const auth = await requireAdmin(req);
  if ("error" in auth) return auth.error;
  const { admin, service } = auth;

  const parsed = await jsonBody<ForgotBody>(req);
  if ("error" in parsed) return parsed.error;
  const kind = parsed.body.kind === "invite" ? "invite" : "reset";

  let email = (parsed.body.email ?? "").trim().toLowerCase();
  let userId = parsed.body.userId ?? null;
  if (userId && typeof userId === "string") {
    const { data: target, error: targetErr } = await service.auth.admin.getUserById(userId);
    if (targetErr || !target?.user) return fail(req, "Account not found", 404);
    email = target.user.email ?? "";
  }
  if (!email || !EMAIL_RE.test(email)) {
    return fail(req, "A valid email address is required");
  }

  const link = await mintRecoveryLink(service, email);
  if (!link) {
    return fail(
      req,
      `Could not generate a ${kind === "invite" ? "invite" : "reset"} link: no link was returned`,
      500,
    );
  }

  await writeAudit(
    service,
    admin.id,
    kind === "invite" ? "invite_resent" : "password_reset_link_generated",
    { user_id: userId, email, emailed: false },
  );

  return ok(req, {
    emailed: false,
    action_link: link,
    email,
    note: SHARE_LINK_NOTE,
  });
});
