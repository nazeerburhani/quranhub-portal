// admin-manage-user — ban / reactivate / delete an account (admin only).
//
// Mirrors POST /api/admin/accounts/[id]/[action] for "ban" and
// "reactivate" (the route's "deactivate" / "reactivate"):
//   - "ban": updateUserById ban_duration "87600h" (sign-in stops) and,
//     for teachers, teachers.active = false (class picker hides them).
//     Audit: "account_deactivated". Returns { deactivated: true }.
//   - "reactivate": updateUserById ban_duration "0" (clears the ban)
//     and teachers.active = true. Audit: "account_reactivated".
//     Returns { deactivated: false }.
//   - "delete": auth.admin.deleteUser — NEW, there is no delete in the
//     API routes (the portal deliberately had no hard deletes: the
//     accounts route header says "No hard deletes anywhere").
//     WARNING: this is a HARD delete and it CASCADES through the
//     database (profiles.id references auth.users ON DELETE CASCADE, and
//     teachers / students / classes / reports cascade from there). A
//     deleted parent's children, classes, attendance and reports go
//     with the account. Prefer "ban" unless the account must be gone
//     entirely. The audit entry is written BEFORE the delete (it
//     references the acting admin, so it survives). The admin cannot
//     delete their own account — that guard is new here and exists so
//     the portal can never be left with no admin.
//
// The route's "reset" / "resend" actions (password-reset / invite links)
// are NOT here — they live in forgot-password-link (same generateLink
// type "recovery" semantics, admin-only).
//
// Request body: { userId: string, action: "ban" | "reactivate" | "delete" }
// Response: { ok: true, data: { deactivated: boolean } } for ban /
//   reactivate; { ok: true, data: { deleted: true, email } } for delete.
// Errors: { ok: false, error } with 400/401/403/404/500.
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import {
  fail,
  isPreflight,
  jsonBody,
  ok,
  preflightResponse,
  requireAdmin,
  writeAudit,
} from "../_shared/auth.ts";

type ManageBody = { userId?: string; action?: string };

serve(async (req) => {
  if (isPreflight(req)) return preflightResponse(req);
  if (req.method !== "POST") return fail(req, "Method not allowed", 405);

  const auth = await requireAdmin(req);
  if ("error" in auth) return auth.error;
  const { admin, service } = auth;

  const parsed = await jsonBody<ManageBody>(req);
  if ("error" in parsed) return parsed.error;
  const { userId, action } = parsed.body;

  if (!userId || typeof userId !== "string") {
    return fail(req, "userId is required");
  }
  if (action !== "ban" && action !== "reactivate" && action !== "delete") {
    return fail(req, 'Unknown action — expected "ban", "reactivate" or "delete"');
  }

  const { data: target, error: targetErr } = await service.auth.admin.getUserById(userId);
  if (targetErr || !target?.user) return fail(req, "Account not found", 404);
  const targetEmail = target.user.email ?? "";

  if (action === "ban") {
    const { error: banErr } = await service.auth.admin.updateUserById(userId, {
      ban_duration: "87600h",
    });
    if (banErr) return fail(req, `Could not deactivate: ${banErr.message}`, 500);
    // Teachers: also hide from the class picker.
    await service.from("teachers").update({ active: false }).eq("id", userId);
    await writeAudit(service, admin.id, "account_deactivated", {
      user_id: userId,
      email: targetEmail,
    });
    return ok(req, { deactivated: true });
  }

  if (action === "reactivate") {
    const { error: unbanErr } = await service.auth.admin.updateUserById(userId, {
      ban_duration: "0",
    });
    if (unbanErr) return fail(req, `Could not reactivate: ${unbanErr.message}`, 500);
    await service.from("teachers").update({ active: true }).eq("id", userId);
    await writeAudit(service, admin.id, "account_reactivated", {
      user_id: userId,
      email: targetEmail,
    });
    return ok(req, { deactivated: false });
  }

  // action === "delete" — hard delete (see header warning).
  if (userId === admin.id) {
    return fail(req, "You cannot delete your own account", 403);
  }
  await writeAudit(service, admin.id, "account_deleted", {
    user_id: userId,
    email: targetEmail,
  });
  const { error: delErr } = await service.auth.admin.deleteUser(userId);
  if (delErr) return fail(req, `Could not delete the account: ${delErr.message}`, 500);
  return ok(req, { deleted: true, email: targetEmail });
});
