// Class notes tab — shared notes the teacher writes during the class.
// Saved per class directly in Supabase (the old GET/POST
// /api/class-notes routes are gone in the static build); the student
// reads them here and afterwards. Teachers write, students read.
"use client";

import { useCallback, useEffect, useState } from "react";
import { createClientBrowser } from "@/lib/supabase-browser";
import { canSeeClassBrowser, getSessionUserBrowser } from "@/lib/session-browser";
import { PrimaryButton } from "@/components/ui";
import type { ClassNote } from "@/lib/types";

function tableMissing(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  return err.code === "PGRST205" || (err.message ?? "").includes("does not exist");
}

/** Load the class row and check the signed-in user may see it (route logic). */
async function loadClassForNotes(classId: string) {
  const user = await getSessionUserBrowser();
  if (!user) throw new Error("Not signed in");
  const supabase = createClientBrowser();
  const { data: cls } = await supabase
    .from("classes")
    .select("id, teacher_id, student_id")
    .eq("id", classId)
    .single();
  if (!cls) throw new Error("Class not found");
  let parentId: string | undefined;
  if (user.role === "parent") {
    const { data: student } = await supabase
      .from("students")
      .select("parent_id")
      .eq("id", cls.student_id)
      .single();
    parentId = (student as { parent_id: string } | null)?.parent_id;
  }
  if (
    !(await canSeeClassBrowser(
      user,
      cls as { teacher_id: string; student_id: string },
      parentId,
    ))
  ) {
    throw new Error("You do not have permission to see this class");
  }
  return { user, cls };
}

export default function ClassNotes({
  classId,
  isTeacher,
}: {
  classId: string;
  isTeacher: boolean;
}) {
  const [notes, setNotes] = useState<ClassNote[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      await loadClassForNotes(classId);
      const supabase = createClientBrowser();
      const { data, error } = await supabase
        .from("class_notes")
        .select("*")
        .eq("class_id", classId)
        .order("created_at", { ascending: false });
      if (error) {
        if (tableMissing(error)) {
          throw new Error("Class notes are not set up yet — the admin needs to apply migration 003.");
        }
        throw new Error(error.message);
      }
      setNotes((data ?? []) as ClassNote[]);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load notes");
    } finally {
      setLoaded(true);
    }
  }, [classId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    if (!body) return;
    setSaving(true);
    setError(null);
    try {
      const { user, cls } = await loadClassForNotes(classId);
      if (user.role !== "admin" && user.role !== "teacher") {
        throw new Error("You do not have permission to add notes.");
      }
      if (user.role === "teacher" && cls.teacher_id !== user.id) {
        throw new Error("You can only add notes for your own classes");
      }
      const supabase = createClientBrowser();
      const { error } = await supabase
        .from("class_notes")
        .insert({ class_id: classId, teacher_id: user.id, body });
      if (error) {
        if (tableMissing(error)) {
          throw new Error("Class notes are not set up yet — the admin needs to apply migration 003.");
        }
        throw new Error(error.message);
      }
      setDraft("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the note");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex h-full flex-col">
      <p className="border-b border-slate-100 bg-emerald-50/60 px-3 py-1.5 text-xs text-emerald-800">
        Notes written here are shared with the student — they stay with the class.
      </p>
      <div className="min-h-[300px] flex-1 space-y-2 overflow-y-auto px-3 py-3">
        {error ? (
          <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
        ) : null}
        {loaded && notes.length === 0 && !error ? (
          <p className="text-center text-sm text-slate-400">
            No notes yet{isTeacher ? " — write the first one below." : "."}
          </p>
        ) : null}
        {notes.map((n) => (
          <div key={n.id} className="rounded-xl bg-slate-50 px-3 py-2">
            <p className="whitespace-pre-wrap text-sm text-slate-800">{n.body}</p>
            <p className="mt-1 text-[11px] text-slate-400">
              {new Date(n.created_at).toLocaleString([], {
                day: "numeric",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </p>
          </div>
        ))}
      </div>
      {isTeacher ? (
        <form onSubmit={save} className="border-t border-slate-200 bg-white p-2">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Write a note for this class…"
            aria-label="Class note"
            rows={2}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-600"
          />
          <div className="mt-2 flex justify-end">
            <PrimaryButton type="submit" disabled={saving || !draft.trim()}>
              {saving ? "Saving…" : "Save note"}
            </PrimaryButton>
          </div>
        </form>
      ) : null}
    </div>
  );
}
