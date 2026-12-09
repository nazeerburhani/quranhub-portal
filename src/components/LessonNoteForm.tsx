// Per-lesson note form — the short after-class report parents see lesson
// by lesson: what was taught, homework, and the teacher's note.
// Direct Supabase insert (the old POST /api/progress/notes route is
// gone in the static build).
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClientBrowser } from "@/lib/supabase-browser";
import { getSessionUserBrowser } from "@/lib/session-browser";
import { PrimaryButton } from "@/components/ui";

export default function LessonNoteForm({
  classId,
  studentId,
}: {
  classId: string;
  studentId: string;
}) {
  const router = useRouter();
  const today = new Date().toISOString().slice(0, 10);
  const [date, setDate] = useState(today);
  const [summary, setSummary] = useState("");
  const [homework, setHomework] = useState("");
  const [teacherNote, setTeacherNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const user = await getSessionUserBrowser();
      if (!user) throw new Error("Not signed in.");
      if (user.role !== "admin" && user.role !== "teacher") {
        throw new Error("You do not have permission to add lesson notes.");
      }
      if (!summary.trim()) throw new Error("classId, studentId, date and summary are required");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("date must be YYYY-MM-DD");
      const supabase = createClientBrowser();
      const { data: cls } = await supabase
        .from("classes")
        .select("id, teacher_id, student_id")
        .eq("id", classId)
        .single();
      if (!cls) throw new Error("Class not found");
      if (user.role === "teacher" && cls.teacher_id !== user.id) {
        throw new Error("You can only add notes for your own classes");
      }
      if (cls.student_id !== studentId) {
        throw new Error("That student is not in this class");
      }
      const { error } = await supabase.from("lesson_notes").insert({
        class_id: classId,
        student_id: studentId,
        teacher_id: user.id,
        date,
        summary: summary.trim(),
        homework: homework.trim() || null,
        teacher_note: teacherNote.trim() || null,
      });
      if (error) throw new Error(error.message);
      setSummary("");
      setHomework("");
      setTeacherNote("");
      setSaved(true);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the note. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const inputCls =
    "mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100";

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <div>
        <label htmlFor="note-date" className="text-sm font-medium text-slate-700">
          Date
        </label>
        <input
          id="note-date"
          type="date"
          required
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className={`${inputCls} max-w-xs`}
        />
      </div>
      <div>
        <label htmlFor="note-summary" className="text-sm font-medium text-slate-700">
          What was taught today
        </label>
        <textarea
          id="note-summary"
          required
          rows={3}
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          placeholder="e.g. Noorani Qaida Lesson 4 — Harakat (Fatha, Kasra, Damma), practised reading aloud."
          className={inputCls}
        />
      </div>
      <div>
        <label htmlFor="note-homework" className="text-sm font-medium text-slate-700">
          Homework
        </label>
        <textarea
          id="note-homework"
          rows={2}
          value={homework}
          onChange={(e) => setHomework(e.target.value)}
          placeholder="e.g. Revise Lesson 4 and read it aloud 3 times before the next class."
          className={inputCls}
        />
      </div>
      <div>
        <label htmlFor="note-teacher" className="text-sm font-medium text-slate-700">
          Teacher&apos;s note (optional)
        </label>
        <textarea
          id="note-teacher"
          rows={2}
          value={teacherNote}
          onChange={(e) => setTeacherNote(e.target.value)}
          placeholder="e.g. Reading is improving — Makharij on Qaaf needs a little more practice."
          className={inputCls}
        />
      </div>
      {error ? (
        <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      ) : null}
      {saved ? (
        <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
          Lesson note saved — the parent can see it now.
        </p>
      ) : null}
      <PrimaryButton type="submit" disabled={busy}>
        {busy ? "Saving…" : "Save lesson note"}
      </PrimaryButton>
    </form>
  );
}
