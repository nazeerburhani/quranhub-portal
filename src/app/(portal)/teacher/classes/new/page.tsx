// Teacher: schedule my own class (P0 #2).
// The teacher is fixed (you) — no teacher dropdown. The student list
// holds only your own students (in your classes, or added by you).
// Recurring weekly by default; tick "One-off class" for a single date.
"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, PrimaryButton } from "@/components/ui";
import { createClientBrowser } from "@/lib/supabase-browser";
import { getSessionUserBrowser } from "@/lib/session-browser";
import { parseClassForm } from "@/lib/class-form";
import type { ClassSession, Profile, Student, StudentWithParent } from "@/lib/types";

const inputCls =
  "mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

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

export default function TeacherScheduleClassPage() {
  const [students, setStudents] = useState<StudentWithParent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [studentId, setStudentId] = useState("");
  const [title, setTitle] = useState("");
  const [oneOff, setOneOff] = useState(false);
  const [dayOfWeek, setDayOfWeek] = useState("1");
  const [classDate, setClassDate] = useState("");
  const [startTime, setStartTime] = useState("17:00");
  const [duration, setDuration] = useState("30");
  const [timezone, setTimezone] = useState("Asia/Karachi");
  /** "auto" = the portal's own calling (P2P first, then the cloud);
   *  "meet" = Google Meet (video in Meet, portal features on this page). */
  const [video, setVideo] = useState<"auto" | "meet">("auto");

  // Student list: direct queries (was GET /api/teacher/students) — my
  // students only, with their parent profiles.
  const load = useCallback(async () => {
    try {
      const user = await getSessionUserBrowser();
      if (!user) throw new Error("Not signed in — please sign in again.");
      const supabase = createClientBrowser();
      const ids = await teacherStudentIds(user.id);
      if (ids.length === 0) {
        setStudents([]);
        setError(null);
        return;
      }
      const { data: studentRows, error } = await supabase
        .from("students")
        .select("*")
        .in("id", ids)
        .eq("archived", false)
        .order("full_name");
      if (error) throw new Error(`Could not list students: ${error.message}`);
      const parentIds = [...new Set((studentRows ?? []).map((s) => s.parent_id))];
      const { data: parents } = parentIds.length
        ? await supabase.from("profiles").select("*").in("id", parentIds)
        : { data: [] as Profile[] };
      const byId = new Map((parents ?? []).map((p) => [p.id, p as Profile]));
      setStudents(
        (studentRows ?? []).map((s) => ({
          ...(s as Student),
          parent: byId.get(s.parent_id) ?? null,
        })),
      );
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load students");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Create: direct insert (was POST /api/teacher/classes). teacher_id is
  // forced to the signed-in teacher; the student must be one of theirs.
  // RLS "classes: teacher may insert own classes" allows the insert.
  // Google Meet classes CANNOT be created here: the route created the
  // Meet link first via lib/meet (Google Calendar OAuth, server-only —
  // never set up), and refused to create the class without it.
  async function onCreate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const user = await getSessionUserBrowser();
      if (!user) throw new Error("Not signed in — please sign in again.");
      const parsed = parseClassForm({
        teacher_id: user.id,
        student_id: studentId,
        title,
        recurring: !oneOff,
        day_of_week: Number(dayOfWeek),
        class_date: oneOff ? classDate : null,
        start_time: startTime,
        duration_min: Number(duration),
        timezone,
        video_provider: video === "meet" ? "meet" : null,
      });
      if (!parsed.ok) throw new Error(parsed.error);
      const { studentId: sId, title: t, dayOfWeek: dow, startTime: st, durationMin: dm, timezone: tz, recurring, classDate: cd, videoProvider } =
        parsed.data;

      if (videoProvider === "meet") {
        throw new Error(
          "Google Meet link creation is unavailable in the static build (the Calendar connection was never set up) — the class was not created. Create it as portal calling instead, or connect Google Calendar first.",
        );
      }

      const supabase = createClientBrowser();
      const ownIds = await teacherStudentIds(user.id);
      if (!ownIds.includes(sId)) {
        throw new Error("That student is not one of yours — add them first.");
      }

      const { data: created, error } = await supabase
        .from("classes")
        .insert({
          teacher_id: user.id,
          student_id: sId,
          title: t,
          day_of_week: dow,
          start_time: st,
          duration_min: dm,
          timezone: tz,
          status: "scheduled",
          recurring,
          class_date: cd,
          added_by: user.id,
          video_provider: videoProvider,
          meet_link: null,
          meet_event_id: null,
        })
        .select("*")
        .single();
      if (error || !created) throw new Error(`Could not create the class: ${error?.message ?? "unknown error"}`);

      await writeAudit(user.id, "class_created_by_teacher", {
        class_id: (created as ClassSession).id,
        title: t,
        student_id: sId,
        day_of_week: dow,
        start_time: st,
        recurring,
        class_date: cd,
        video_provider: videoProvider,
      });
      const c = created as ClassSession;
      setNotice(
        oneOff
          ? `One-off class created: ${c.title} — ${c.class_date} at ${c.start_time}.`
          : `Class created: ${c.title} — every ${DAYS[c.day_of_week]} at ${c.start_time}.`,
      );
      setTitle("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create class");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Schedule my class"
        subtitle="Your class, your student — it appears on your timetable, the parent's dashboard, and the admin's Live screen."
        actions={
          <Link
            href="/teacher/classes"
            className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            ← My classes
          </Link>
        }
      />

      {error ? (
        <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
      ) : null}
      {notice ? (
        <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>
      ) : null}

      {loading ? (
        <p className="text-sm text-slate-500">Loading your students…</p>
      ) : students.length === 0 ? (
        <Card>
          <p className="text-sm text-slate-600">
            You have no students yet.{" "}
            <Link href="/teacher/students/new" className="font-semibold text-brand-700 underline">
              Add your first student
            </Link>{" "}
            — then come back here to schedule their class.
          </p>
        </Card>
      ) : (
        <Card>
          <form onSubmit={onCreate} className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="c-student" className="text-sm font-medium text-slate-700">
                Student
              </label>
              <select
                id="c-student"
                required
                value={studentId}
                onChange={(e) => setStudentId(e.target.value)}
                className={inputCls}
              >
                <option value="">Choose one of your students…</option>
                {students.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name}
                    {s.parent ? ` (parent: ${s.parent.full_name})` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="c-title" className="text-sm font-medium text-slate-700">
                Title
              </label>
              <input
                id="c-title"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className={inputCls}
                placeholder="Noorani Qaida — Lesson 4"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={oneOff}
                  onChange={(e) => setOneOff(e.target.checked)}
                  className="h-4 w-4"
                />
                One-off class (a single date, not every week)
              </label>
            </div>
            {oneOff ? (
              <div>
                <label htmlFor="c-date" className="text-sm font-medium text-slate-700">
                  Date
                </label>
                <input
                  id="c-date"
                  type="date"
                  required
                  value={classDate}
                  onChange={(e) => setClassDate(e.target.value)}
                  className={inputCls}
                />
              </div>
            ) : (
              <div>
                <label htmlFor="c-day" className="text-sm font-medium text-slate-700">
                  Day of week
                </label>
                <select
                  id="c-day"
                  value={dayOfWeek}
                  onChange={(e) => setDayOfWeek(e.target.value)}
                  className={inputCls}
                >
                  {DAYS.map((d, i) => (
                    <option key={d} value={i}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label htmlFor="c-time" className="text-sm font-medium text-slate-700">
                Start time (24-hour)
              </label>
              <input
                id="c-time"
                type="time"
                required
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className={inputCls}
              />
            </div>
            <div>
              <label htmlFor="c-duration" className="text-sm font-medium text-slate-700">
                Duration (minutes)
              </label>
              <input
                id="c-duration"
                type="number"
                min={10}
                max={180}
                required
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
                className={inputCls}
              />
            </div>
            <div>
              <label htmlFor="c-tz" className="text-sm font-medium text-slate-700">
                Timezone
              </label>
              <input
                id="c-tz"
                required
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className={inputCls}
                placeholder="Asia/Karachi"
              />
            </div>
            <div>
              <label htmlFor="c-video" className="text-sm font-medium text-slate-700">
                Video
              </label>
              <select
                id="c-video"
                value={video}
                onChange={(e) => setVideo(e.target.value as "auto" | "meet")}
                className={inputCls}
              >
                <option value="auto">Portal calling — direct (P2P) first, then the cloud</option>
                <option value="meet">Google Meet — video in Meet, portal features here</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <PrimaryButton type="submit" disabled={busy}>
                {busy ? "Creating…" : "Schedule class"}
              </PrimaryButton>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}
