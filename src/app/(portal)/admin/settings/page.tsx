// Admin settings — waiting room, student annotation default, recording
// consent note. Saved directly to the settings table (was POST
// /api/settings, admin only). Every setting here is read by real code:
// the waiting room gates admissions (rooms/[id]/admit + token), the
// annotation default seeds the classroom's "Student can draw" toggle,
// and the consent note is shown in the classroom.
"use client";

import { useEffect, useState } from "react";
import { Card, EmptyState, PageHeader, PrimaryButton } from "@/components/ui";
import { createClientBrowser } from "@/lib/supabase-browser";
import type { PortalSettings } from "@/lib/settings-constants";
import { SETTINGS_DEFAULTS } from "@/lib/settings-constants";

type SettingsResponse = PortalSettings & { setup_pending?: boolean };

const SETTING_KEYS = [
  "waiting_room_required",
  "student_annotation_default",
  "recording_consent_note",
] as const;

export default function AdminSettingsPage() {
  const [settings, setSettings] = useState<PortalSettings>({ ...SETTINGS_DEFAULTS });
  const [setupPending, setSetupPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const supabase = createClientBrowser();
        const { data, error } = await supabase.from("settings").select("key, value");
        if (error) {
          if (
            error.code === "PGRST205" ||
            (error.message ?? "").includes("does not exist")
          ) {
            setSettings({ ...SETTINGS_DEFAULTS });
            setSetupPending(true);
            return;
          }
          throw new Error(error.message);
        }
        const out: PortalSettings = { ...SETTINGS_DEFAULTS };
        for (const row of (data ?? []) as { key: string; value: unknown }[]) {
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
        setSettings(out);
        setSetupPending(false);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not load settings");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updates: { key: string; value: unknown }[] = [];
      for (const key of SETTING_KEYS) {
        const value = (settings as unknown as Record<string, unknown>)[key];
        if (
          (key === "waiting_room_required" || key === "student_annotation_default") &&
          typeof value !== "boolean"
        ) {
          throw new Error(`${key} must be true or false`);
        }
        if (key === "recording_consent_note" && (typeof value !== "string" || !value.trim())) {
          throw new Error("recording_consent_note must be a non-empty string");
        }
        updates.push({
          key,
          value: key === "recording_consent_note" ? (value as string).trim() : value,
        });
      }
      const supabase = createClientBrowser();
      const { error } = await supabase.from("settings").upsert(updates, { onConflict: "key" });
      if (error) {
        if (
          error.code === "PGRST205" ||
          (error.message ?? "").includes("does not exist")
        ) {
          throw new Error("Settings are not set up yet — apply migration 003 first.");
        }
        throw new Error(error.message);
      }
      setNotice("Settings saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save settings");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div>
        <PageHeader title="Settings" subtitle="Classroom defaults for the whole portal." />
        <p className="text-sm text-slate-500">Loading…</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        subtitle="Classroom defaults for the whole portal. Changes apply to new classes and new joins."
      />
      {setupPending ? (
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Settings are not set up in the database yet (migration 003 not applied) — the portal is
          running on the built-in defaults below. Saving will not work until the migration is applied.
        </p>
      ) : null}
      {error ? <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p> : null}
      {notice ? (
        <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>
      ) : null}
      {error && !setupPending ? (
        <EmptyState title="Could not load settings" body="Please try again later." />
      ) : (
        <form onSubmit={save} className="space-y-4">
          <Card>
            <label className="flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={settings.waiting_room_required}
                onChange={(e) => setSettings((s) => ({ ...s, waiting_room_required: e.target.checked }))}
                className="mt-1 h-5 w-5 accent-emerald-700"
              />
              <span>
                <span className="block font-semibold text-slate-900">Waiting room required</span>
                <span className="block text-sm text-slate-500">
                  When on, students wait in the lobby until the teacher admits them. When off,
                  students join the video room directly.
                </span>
              </span>
            </label>
          </Card>
          <Card>
            <label className="flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={settings.student_annotation_default}
                onChange={(e) => setSettings((s) => ({ ...s, student_annotation_default: e.target.checked }))}
                className="mt-1 h-5 w-5 accent-emerald-700"
              />
              <span>
                <span className="block font-semibold text-slate-900">
                  Student annotation allowed by default
                </span>
                <span className="block text-sm text-slate-500">
                  When on, students can draw on the whiteboard from the start of the class. The
                  teacher can still turn it off during any class.
                </span>
              </span>
            </label>
          </Card>
          <Card>
            <label htmlFor="consent-note" className="block font-semibold text-slate-900">
              Recording consent note
            </label>
            <p className="mt-1 text-sm text-slate-500">
              Shown in every classroom, so students and parents know classes may be recorded.
            </p>
            <textarea
              id="consent-note"
              value={settings.recording_consent_note}
              onChange={(e) => setSettings((s) => ({ ...s, recording_consent_note: e.target.value }))}
              rows={3}
              className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-600"
            />
          </Card>
          <PrimaryButton type="submit" disabled={saving || setupPending}>
            {saving ? "Saving…" : "Save settings"}
          </PrimaryButton>
        </form>
      )}
    </div>
  );
}
