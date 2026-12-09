// Audit log writes — best-effort by design: a failed audit insert must
// never break the action it records. audit_log is admin-read-only (RLS);
// any signed-in user may insert, so the admin's own session can write it.
// (The table exists since migration 001; nothing wrote to it until now.)
import type { SupabaseClient } from "@supabase/supabase-js";

export async function writeAudit(
  supabase: SupabaseClient,
  actorId: string | null,
  action: string,
  details: Record<string, unknown>,
): Promise<void> {
  try {
    await supabase.from("audit_log").insert({
      actor_id: actorId,
      action,
      details,
    });
  } catch {
    // Audit is a record, not a gate — the caller already succeeded.
  }
}
