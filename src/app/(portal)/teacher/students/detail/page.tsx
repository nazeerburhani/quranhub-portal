// Student detail — progress by subject (editable directly), attendance
// record, lesson notes, and reports for this student.
// Client component: all data comes through direct browser queries under
// the signed-in teacher's RLS, so a teacher can only ever see their own
// students here. Moved from /teacher/students/[id] — dynamic segments
// cannot be statically exported, so this page reads ?id= instead.
"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { ReportActions } from "@/components/ReportForm";
import { PLAN_OPTIONS, PLAN_VALUES } from "@/lib/plans";
import { createClientBrowser } from "@/lib/supabase-browser";
import { canSeeStudentBrowser, getSessionUserBrowser } from "@/lib/session-browser";
import type {
  Attendance,
  LessonNote,
  LessonProgress,
  ProgressReport,
  Student,
} from "@/lib/types";

const inputCls =
  "mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100";

const SUBJECTS = ["Noorani Qaida", "Quran Reading", "Memorisation"] as const;

function progressText(p: LessonProgress | undefined): string {
  if (!p) return "Not started yet";
  if (p.subject === "Memorisation") return p.memorisation ?? "Not started yet";
  if (p.subject === "Quran Reading") {
    return p.current_page !== null ? `page ${p.current_page}` : "Not started yet";
  }
  return p.current_lesson ?? "Not started yet";
}

// Best-effort audit insert (audit_log RLS: any signed-in user may insert).
async function writeAudit(actorId: string, action: string, details: Record<string, unknown>) {
  try {
    const supabase = createClientBrowser();
    await supabase.from("audit_log").insert({ actor_id: actorId, action, details });
  } catch {
    // Audit is a record, not a gate.
  }
}

// The teacher's own student ids: students in their classes OR added by
// them, excluding archived (lib/teacher-students.ts teacherStudentIds).
async function teacherStudentIds(teacherId: string): Promise<string[]> {
  const supabase = createClientBrowser();
  const [{ data: classRows }, { data: addedRows }] = await Promise.all([
    supabase.from("classes").select("student_id").eq("teacher_id", teacherId),
    supabase.from("students").select("id").eq("added_by", teacherId),
  ]);
  const ids = [
    ...new Set([
      ...((classRows ?? []) as { student_id: string }[]).map((c) => c.student_id),
      ...((addedRows ?? []) as { id: string }[]).map((s) => s.id),
    ]),
  ];
  if (ids.length === 0) return [];
  const { data: live } = await supabase
    .from("students")
    .select("id")
    .in("id", ids)
    .eq("archived", false);
  return ((live ?? []) as { id: string }[]).map((s) => s.id);
}

function ProgressEditor({
  studentId,
  subject,
  existing,
  onSaved,
}: {
  studentId: string;
  subject: (typeof SUBJECTS)[number];
  existing: LessonProgress | undefined;
  onSaved: () => void;
}) {
  const [lesson, setLesson] = useState(existing?.current_lesson ?? "");
  const [page, setPage] = useState(
    existing?.current_page !== null && existing?.current_page !== undefined
      ? String(existing.current_page)
      : "",
  );
  const [memorisation, setMemorisation] = useState(existing?.memorisation ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // Save: upsert one lesson_progress row per (student_id, subject)
  // (was POST /api/progress). RLS "lesson_progress: teacher of class or
  // admin writes" allows a teacher of this student to write.
  async function onSave() {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const user = await getSessionUserBrowser();
      if (!user) throw new Error("Not signed in — please sign in again.");
      const currentPage = page === "" ? null : Number(page);
      if (currentPage !== null && (!Number.isInteger(currentPage) || currentPage < 0)) {
        throw new Error("currentPage must be a whole page number (0 or more)");
      }
      const supabase = createClientBrowser();
      const { data: student } = await supabase
        .from("students")
        .select("id, parent_id")
        .eq("id", studentId)
        .single();
      if (!student) throw new Error("Student not found");
      if (!(await canSeeStudentBrowser(user, student as Pick<Student, "id" | "parent_id">))) {
        throw new Error("You can only update progress for your own students");
      }
      const row = {
        student_id: studentId,
        subject,
        current_lesson: lesson.trim() || null,
        current_page: currentPage,
        memorisation: memorisation.trim() || null,
        updated_by: user.id,
      };
      const { data: existingRow } = await supabase
        .from("lesson_progress")
        .select("id")
        .eq("student_id", studentId)
        .eq("subject", subject)
        .maybeSingle();
      if (existingRow) {
        const { error } = await supabase
          .from("lesson_progress")
          .update(row)
          .eq("id", (existingRow as { id: string }).id);
        if (error) throw new Error(error.message);
      } else {
        const { error } = await supabase.from("lesson_progress").insert(row);
        if (error) throw new Error(error.message);
      }
      setSaved(true);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save progress. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const inputCls =
    "mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100";

  return (
    <div className="rounded-xl border border-slate-200 p-4">
      <p className="font-semibold text-brand-800">{subject}</p>
      <p className="mt-1 text-sm text-slate-600">Now: {progressText(existing)}</p>
      <div className="mt-3">
        {subject === "Noorani Qaida" ? (
          <div>
            <label className="text-sm font-medium text-slate-700">Current lesson</label>
            <input
              value={lesson}
              onChange={(e) => setLesson(e.target.value)}
              placeholder="e.g. Lesson 4"
              className={inputCls}
            />
          </div>
        ) : subject === "Quran Reading" ? (
          <div>
            <label className="text-sm font-medium text-slate-700">Current page</label>
            <input
              type="number"
              min={0}
              value={page}
              onChange={(e) => setPage(e.target.value)}
              placeholder="e.g. 42"
              className={inputCls}
            />
          </div>
        ) : (
          <div>
            <label className="text-sm font-medium text-slate-700">Memorisation so far</label>
            <input
              value={memorisation}
              onChange={(e) => setMemorisation(e.target.value)}
              placeholder="e.g. Surah Al-Ikhlas, 4 lines"
              className={inputCls}
            />
          </div>
        )}
      </div>
      {error ? <p className="mt-2 text-sm text-red-700">{error}</p> : null}
      {saved ? <p className="mt-2 text-sm text-emerald-700">Saved.</p> : null}
      <button
        type="button"
        onClick={onSave}
        disabled={busy}
        className="mt-3 rounded-xl bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-60"
      >
        {busy ? "Saving…" : "Save progress"}
      </button>
    </div>
  );
}

// Edit the student's own details (name / age / plan) — a teacher may
// correct a student they added or one in their own classes. Archiving
// stays admin-only.
// RLS BLOCKER: the route updated through the SERVICE client after a code
// scope check — there is no teacher UPDATE policy on students, so the
// direct update below is denied until one is added (see session log).
// The scope check and validation are reproduced here so the page works
// as soon as that policy exists.
function StudentDetailsEditor({
  student,
  onSaved,
}: {
  student: Student;
  onSaved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(student.full_name);
  const [age, setAge] = useState(student.age === null ? "" : String(student.age));
  const [plan, setPlan] = useState(student.plan ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function onSave() {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const user = await getSessionUserBrowser();
      if (!user) throw new Error("Not signed in — please sign in again.");
      const mine = await teacherStudentIds(user.id);
      if (!mine.includes(student.id)) throw new Error("That student is not yours");
      const update: Record<string, unknown> = {};
      const trimmedName = name.trim();
      if (!trimmedName) throw new Error("Child name is required");
      update.full_name = trimmedName;
      const ageValue = age === "" ? null : Number(age);
      if (ageValue !== null && (!Number.isInteger(ageValue) || ageValue < 3 || ageValue > 100)) {
        throw new Error("Age must be a whole number between 3 and 100");
      }
      update.age = ageValue;
      const planValue = plan.trim();
      if (planValue && !(PLAN_VALUES as readonly string[]).includes(planValue)) {
        throw new Error("That plan is not one of the academy's plans");
      }
      update.plan = planValue || null;

      const supabase = createClientBrowser();
      const { error } = await supabase.from("students").update(update).eq("id", student.id);
      if (error) throw new Error(error.message);
      await writeAudit(user.id, "student_updated_by_teacher", {
        student_id: student.id,
        changes: update,
      });
      setSaved(true);
      setEditing(false);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save details");
    } finally {
      setBusy(false);
    }
  }

  if (!editing) {
    return (
      <div className="mb-6">
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          Edit details
        </button>
        {saved ? <span className="ml-2 text-sm text-emerald-700">Saved.</span> : null}
      </div>
    );
  }

  return (
    <Card className="mb-6">
      <h2 className="mb-3 text-base font-bold text-slate-900">Edit details</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="text-sm font-medium text-slate-700">Child name</label>
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={inputCls}
          />
        </div>
        <div>
          <label className="text-sm font-medium text-slate-700">Age</label>
          <input
            type="number"
            min={3}
            max={100}
            value={age}
            onChange={(e) => setAge(e.target.value)}
            className={inputCls}
          />
        </div>
        <div>
          <label className="text-sm font-medium text-slate-700">Plan</label>
          <select value={plan} onChange={(e) => setPlan(e.target.value)} className={inputCls}>
            <option value="">No plan set</option>
            {PLAN_OPTIONS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      {error ? <p className="mt-2 text-sm text-red-700">{error}</p> : null}
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={() => void onSave()}
          disabled={busy}
          className="rounded-xl bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-60"
        >
          {busy ? "Saving…" : "Save details"}
        </button>
        <button
          type="button"
          onClick={() => setEditing(false)}
          className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          Close
        </button>
      </div>
    </Card>
  );
}

function TeacherStudentDetailInner() {
  const searchParams = useSearchParams();
  const studentId = searchParams.get("id") ?? "";
  const [student, setStudent] = useState<Student | null>(null);
  const [progress, setProgress] = useState<LessonProgress[]>([]);
  const [attendance, setAttendance] = useState<Attendance[]>([]);
  const [notes, setNotes] = useState<LessonNote[]>([]);
  const [reports, setReports] = useState<ProgressReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Load: direct queries (was GET /api/progress, /api/attendance,
  // /api/progress/notes, /api/reports — all ?studentId=).
  const load = useCallback(async () => {
    if (!studentId) {
      setError("No student selected.");
      setLoading(false);
      return;
    }
    try {
      const u = await getSessionUserBrowser();
      if (!u) throw new Error("Not signed in — please sign in again.");
      const supabase = createClientBrowser();
      const { data: studentRow, error: studentErr } = await supabase
        .from("students")
        .select("*")
        .eq("id", studentId)
        .single();
      if (studentErr || !studentRow) throw new Error("Student not found");
      const student = studentRow as Student;
      if (!(await canSeeStudentBrowser(u, student))) {
        throw new Error("You do not have permission to see this student");
      }
      const [{ data: progressRows }, { data: attendanceRows }, { data: noteRows }, { data: reportRows }] =
        await Promise.all([
          supabase
            .from("lesson_progress")
            .select("*")
            .eq("student_id", studentId)
            .order("subject"),
          supabase
            .from("attendance")
            .select("*")
            .eq("student_id", studentId)
            .order("date", { ascending: false }),
          supabase
            .from("lesson_notes")
            .select("*")
            .eq("student_id", studentId)
            .order("date", { ascending: false }),
          supabase
            .from("progress_reports")
            .select("*")
            .eq("student_id", studentId)
            .order("month", { ascending: false }),
        ]);
      setStudent(student);
      setProgress((progressRows ?? []) as LessonProgress[]);
      setAttendance((attendanceRows ?? []) as Attendance[]);
      setNotes((noteRows ?? []) as LessonNote[]);
      setReports((reportRows ?? []) as ProgressReport[]);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load this student.");
    } finally {
      setLoading(false);
    }
  }, [studentId]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return <p className="text-sm text-slate-500">Loading student…</p>;
  }
  if (error || !student) {
    return <EmptyState title="Student not available" body={error ?? "This student could not be found."} />;
  }

  const month = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`;
  const thisMonth = attendance.filter((a) => a.date.startsWith(month));
  const attendedThisMonth = thisMonth.filter((a) => a.status === "present" || a.status === "late").length;

  return (
    <div>
      <PageHeader
        title={student.full_name}
        subtitle={`${student.age ? `Age ${student.age} · ` : ""}${student.plan ?? "No plan set"}`}
        actions={
          <Link
            href={`/teacher/reports/new?student=${student.id}`}
            className="rounded-xl bg-brand-700 px-4 py-2 font-semibold text-white hover:bg-brand-800"
          >
            + New report
          </Link>
        }
      />

      <StudentDetailsEditor student={student} onSaved={load} />

      <h2 className="mb-3 text-lg font-bold text-slate-900">Progress by subject</h2>
      <div className="grid gap-4 md:grid-cols-3">
        {SUBJECTS.map((subject) => (
          <ProgressEditor
            key={subject}
            studentId={student.id}
            subject={subject}
            existing={progress.find((p) => p.subject === subject)}
            onSaved={load}
          />
        ))}
      </div>

      <h2 className="mb-3 mt-8 text-lg font-bold text-slate-900">Attendance</h2>
      <Card>
        <p className="text-sm text-slate-700">
          This month: <strong>{attendedThisMonth} of {thisMonth.length} classes</strong>
        </p>
        {attendance.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">No attendance recorded yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100 text-sm">
            {attendance.slice(0, 20).map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-2 py-2">
                <span className="text-slate-700">{a.date}</span>
                <span className="flex items-center gap-2">
                  {a.minutes_attended !== null ? (
                    <span className="text-xs text-slate-400">{a.minutes_attended} min</span>
                  ) : null}
                  <Badge tone={a.status === "present" || a.status === "late" ? "green" : a.status === "absent" ? "red" : "slate"}>
                    {a.status}
                  </Badge>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <h2 className="mb-3 mt-8 text-lg font-bold text-slate-900">Lesson notes</h2>
      {notes.length === 0 ? (
        <EmptyState title="No lesson notes yet" body="Notes added after each class will appear here." />
      ) : (
        <div className="space-y-3">
          {notes.map((n) => (
            <Card key={n.id}>
              <p className="text-xs font-semibold text-slate-400">{n.date}</p>
              <p className="mt-1 text-sm text-slate-800">{n.summary}</p>
              {n.homework ? (
                <p className="mt-2 text-sm text-slate-700">
                  <span className="font-semibold text-brand-800">Homework:</span> {n.homework}
                </p>
              ) : null}
              {n.teacher_note ? (
                <p className="mt-1 text-sm text-slate-700">
                  <span className="font-semibold text-brand-800">Teacher&apos;s note:</span> {n.teacher_note}
                </p>
              ) : null}
            </Card>
          ))}
        </div>
      )}

      <h2 className="mb-3 mt-8 text-lg font-bold text-slate-900">Monthly reports</h2>
      {reports.length === 0 ? (
        <EmptyState title="No reports yet" body="Write the first monthly report for this student." />
      ) : (
        <div className="space-y-3">
          {reports.map((r) => (
            <Card key={r.id}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-slate-900">{r.month_label}</p>
                <Badge tone={r.status === "sent" ? "green" : "gold"}>{r.status}</Badge>
              </div>
              <div className="mt-2 space-y-1 text-sm text-slate-700">
                {r.progress_lines.map((l, i) => (
                  <p key={i}>
                    <span className="font-medium text-brand-800">{l.label}:</span> from {l.from} to {l.to}
                  </p>
                ))}
                <p className="font-semibold">Attendance: {r.attended} of {r.total} classes</p>
                {r.note ? <p className="text-slate-600">{r.note}</p> : null}
              </div>
              <div className="mt-3">
                <ReportActions reportId={r.id} status={r.status} />
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

export default function TeacherStudentDetailPage() {
  return (
    <Suspense
      fallback={<p className="text-sm text-slate-500">Loading student…</p>}
    >
      <TeacherStudentDetailInner />
    </Suspense>
  );
}
