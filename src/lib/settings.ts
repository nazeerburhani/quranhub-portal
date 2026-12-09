// Portal settings (key/value table, admin-managed via the Settings page).
// Read fail-soft: when the settings table is missing (migration 003 not
// applied yet) or a key is absent, the documented defaults below apply —
// the classroom never breaks because a setting is unreadable.
// STATIC-EXPORT VERSION: reads through createClientBrowser() — the
// settings table's RLS policy lets any signed-in user read it.
import { createClientBrowser } from "./supabase-browser";
import { SETTINGS_DEFAULTS, type PortalSettings } from "./settings-constants";

export type { PortalSettings } from "./settings-constants";
export { SETTING_KEYS, SETTINGS_DEFAULTS } from "./settings-constants";

export async function getSettings(): Promise<PortalSettings> {
  try {
    const supabase = createClientBrowser();
    const { data, error } = await supabase.from("settings").select("key, value");
    if (error || !data) return { ...SETTINGS_DEFAULTS };
    const out: PortalSettings = { ...SETTINGS_DEFAULTS };
    for (const row of data as { key: string; value: unknown }[]) {
      if (row.key === "waiting_room_required" && typeof row.value === "boolean") {
        out.waiting_room_required = row.value;
      }
      if (row.key === "student_annotation_default" && typeof row.value === "boolean") {
        out.student_annotation_default = row.value;
      }
      if (row.key === "recording_consent_note" && typeof row.value === "string") {
        out.recording_consent_note = row.value;
      }
    }
    return out;
  } catch {
    return { ...SETTINGS_DEFAULTS };
  }
}
