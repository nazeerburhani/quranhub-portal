"use client";

import { useCallback, useEffect, useState } from "react";
import { createClientBrowser } from "@/lib/supabase-browser";
import { Badge, Card, EmptyState, PageHeader, PrimaryButton } from "@/components/ui";
import type { ClassRecording, ClassTranscript } from "@/lib/types";

// Admin recordings + transcripts review (spec §4, v5/v7 decisions).
// Recordings: 1-week retention (delete_after shown). Transcripts: 1 month,
// admin-editable, with phone/WhatsApp mentions auto-flagged for review.
// Reads run through the browser client under the admin's session (RLS);
// transcript edits update the row directly (was PUT /api/transcripts/[id]).
import { getSessionUserBrowser } from "@/lib/session-browser";
interface RecordingRow extends ClassRecording {
  class_title: string | null;
  student_name: string | null;
  teacher_name: string | null;
}

interface TranscriptRow extends ClassTranscript {
  class_title: string | null;
  student_name: string | null;
  teacher_name: string | null;
}

function daysLeft(iso: string): string {
  const diff = new Date(iso).getTime() - Date.now();
  if (diff <= 0) return "due for deletion";
  const days = Math.ceil(diff / 86_400_000);
  return `${days} day${days === 1 ? "" : "s"} left`;
}

export default function AdminRecordingsPage() {
  const [recordings, setRecordings] = useState<RecordingRow[]>([]);
  const [transcripts, setTranscripts] = useState<TranscriptRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const supabase = createClientBrowser();
      const [{ data: recs, error: recErr }, { data: trs, error: trErr }] = await Promise.all([
        supabase.from("recordings").select("*").order("recorded_at", { ascending: false }).limit(50),
        supabase.from("transcripts").select("*").order("recorded_at", { ascending: false }).limit(50),
      ]);
      if (recErr) throw new Error(`Could not load recordings: ${recErr.message}`);
      if (trErr) throw new Error(`Could not load transcripts: ${trErr.message}`);

      const recList = (recs ?? []) as ClassRecording[];
      const trList = (trs ?? []) as ClassTranscript[];
      const classIds = [...new Set([...recList, ...trList].map((r) => r.class_id))];
      const studentIds = [...new Set([...recList, ...trList].map((r) => r.student_id))];
      const teacherIds = [...new Set([...recList, ...trList].map((r) => r.teacher_id))];

      const [{ data: classes }, { data: students }, { data: teacherProfiles }] = await Promise.all([
        classIds.length
          ? supabase.from("classes").select("id, title").in("id", classIds)
          : Promise.resolve({ data: [] as { id: string; title: string }[] }),
        studentIds.length
          ? supabase.from("students").select("id, full_name").in("id", studentIds)
          : Promise.resolve({ data: [] as { id: string; full_name: string }[] }),
        teacherIds.length
          ? supabase.from("profiles").select("id, full_name").in("id", teacherIds)
          : Promise.resolve({ data: [] as { id: string; full_name: string }[] }),
      ]);
      const classTitle = new Map((classes ?? []).map((c) => [c.id, c.title]));
      const studentName = new Map((students ?? []).map((s) => [s.id, s.full_name]));
      const teacherName = new Map((teacherProfiles ?? []).map((p) => [p.id, p.full_name]));

      setRecordings(
        recList.map((r) => ({
          ...r,
          class_title: classTitle.get(r.class_id) ?? null,
          student_name: studentName.get(r.student_id) ?? null,
          teacher_name: teacherName.get(r.teacher_id) ?? null,
        })),
      );
      setTranscripts(
        trList.map((t) => ({
          ...t,
          class_title: classTitle.get(t.class_id) ?? null,
          student_name: studentName.get(t.student_id) ?? null,
          teacher_name: teacherName.get(t.teacher_id) ?? null,
        })),
      );
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load recordings");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function saveTranscript(id: string) {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const user = await getSessionUserBrowser();
      if (!user) throw new Error("Not signed in — please sign in again.");
      const supabase = createClientBrowser();
      const { error } = await supabase
        .from("transcripts")
        .update({ text: editText, edited_by: user.id })
        .eq("id", id);
      if (error) throw new Error(error.message);
      setNotice("Transcript saved.");
      setEditingId(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save transcript");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Recordings & transcripts"
        subtitle="Admin review only — teachers and students never see this page. Recordings auto-delete after 1 week, transcripts after 1 month."
      />

      {error ? (
        <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
      ) : null}
      {notice ? (
        <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>
      ) : null}

      <Card>
        <h2 className="mb-3 text-lg font-semibold text-slate-800">Class recordings</h2>
        {loading ? (
          <p className="text-sm text-slate-500">Loading…</p>
        ) : recordings.length === 0 ? (
          <EmptyState title="No recordings yet" body="Recordings appear here after a class is recorded in the browser." />
        ) : (
          <ul className="divide-y divide-slate-100">
            {recordings.map((r) => (
              <li key={r.id} className="py-3">
                <p className="font-semibold text-slate-800">
                  {r.class_title ?? "Class"} · {r.teacher_name ?? "?"} → {r.student_name ?? "?"}
                </p>
                <p className="text-sm text-slate-500">
                  Recorded {new Date(r.recorded_at).toLocaleString("en-GB")}
                  {r.duration_sec != null ? ` · ${Math.round(r.duration_sec / 60)} min` : ""}
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  Storage: {r.storage_path} · Auto-deletes {new Date(r.delete_after).toLocaleDateString("en-GB")} (
                  {daysLeft(r.delete_after)})
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <h2 className="mb-3 text-lg font-semibold text-slate-800">Transcripts</h2>
        {loading ? (
          <p className="text-sm text-slate-500">Loading…</p>
        ) : transcripts.length === 0 ? (
          <EmptyState title="No transcripts yet" body="Free browser transcripts appear here after a class." />
        ) : (
          <ul className="divide-y divide-slate-100">
            {transcripts.map((t) => (
              <li key={t.id} className="py-4">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-slate-800">
                    {t.class_title ?? "Class"} · {t.teacher_name ?? "?"} → {t.student_name ?? "?"}
                  </p>
                  {t.flagged ? (
                    <Badge tone="red">
                      ⚠ Contact mentioned{t.flag_reason ? `: ${t.flag_reason}` : ""}
                    </Badge>
                  ) : (
                    <Badge tone="green">No flags</Badge>
                  )}
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  {new Date(t.recorded_at).toLocaleString("en-GB")} · Auto-deletes{" "}
                  {new Date(t.delete_after).toLocaleDateString("en-GB")} ({daysLeft(t.delete_after)})
                  {t.edited_by ? " · Edited by admin" : ""}
                </p>

                {editingId === t.id ? (
                  <div className="mt-3">
                    <textarea
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                      rows={8}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100"
                    />
                    <div className="mt-2 flex gap-2">
                      <PrimaryButton onClick={() => saveTranscript(t.id)} disabled={saving}>
                        {saving ? "Saving…" : "Save transcript"}
                      </PrimaryButton>
                      <button
                        onClick={() => setEditingId(null)}
                        className="rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p className="mt-2 whitespace-pre-wrap rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-700">
                      {t.text}
                    </p>
                    <button
                      onClick={() => {
                        setEditingId(t.id);
                        setEditText(t.text);
                      }}
                      className="mt-2 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Edit transcript
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
