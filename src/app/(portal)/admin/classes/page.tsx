"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Card, EmptyState, PageHeader, PrimaryButton } from "@/components/ui";
import { createClientBrowser } from "@/lib/supabase-browser";
import ClassEditPanel from "@/components/ClassEditPanel";
import { parseClassForm } from "@/lib/class-form";
import type { ClassSession, ClassWithNames, Profile, Student, Teacher } from "@/lib/types";

const inputCls =
  "mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

interface Option {
  id: string;
  full_name: string;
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

export default function AdminClassesPage() {
  const [classes, setClasses] = useState<ClassWithNames[]>([]);
  const [teacherOptions, setTeacherOptions] = useState<Option[]>([]);
  const [studentOptions, setStudentOptions] = useState<Option[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [teacherId, setTeacherId] = useState("");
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

  // Inline edit state (P1 #8).
  const [editingId, setEditingId] = useState<string | null>(null);

  // List: direct queries (was GET /api/admin/classes) — classes with
  // teacher/student/"added by" names, plus the create-form pick-lists.
  const load = useCallback(async () => {
    try {
      const supabase = createClientBrowser();
      const { data: classRows, error } = await supabase
        .from("classes")
        .select("*")
        .order("day_of_week")
        .order("start_time");
      if (error) throw new Error(`Could not list classes: ${error.message}`);
      const list = (classRows ?? []) as ClassSession[];
      const teacherIds = [...new Set(list.map((c) => c.teacher_id))];
      const studentIds = [...new Set(list.map((c) => c.student_id))];

      const { data: teacherProfiles } = teacherIds.length
        ? await supabase.from("profiles").select("id, full_name").in("id", teacherIds)
        : { data: [] as Pick<Profile, "id" | "full_name">[] };
      const { data: students } = studentIds.length
        ? await supabase.from("students").select("id, full_name").in("id", studentIds)
        : { data: [] as Pick<Student, "id" | "full_name">[] };
      const teacherName = new Map((teacherProfiles ?? []).map((p) => [p.id, p.full_name]));
      const studentName = new Map((students ?? []).map((s) => [s.id, s.full_name]));

      const adderIds = [...new Set(list.map((c) => c.added_by).filter(Boolean) as string[])];
      const { data: adderProfiles } = adderIds.length
        ? await supabase.from("profiles").select("id, full_name").in("id", adderIds)
        : { data: [] as Pick<Profile, "id" | "full_name">[] };
      const adderName = new Map((adderProfiles ?? []).map((p) => [p.id, p.full_name]));

      setClasses(
        list.map((c) => ({
          ...c,
          teacher_name: teacherName.get(c.teacher_id) ?? null,
          student_name: studentName.get(c.student_id) ?? null,
          added_by_name: c.added_by ? adderName.get(c.added_by) ?? null : null,
        })),
      );

      const { data: teachers } = await supabase.from("teachers").select("id, active");
      const activeTeacherIds = new Set(
        ((teachers ?? []) as Pick<Teacher, "id" | "active">[])
          .filter((t) => t.active)
          .map((t) => t.id),
      );
      setTeacherOptions(
        (teacherProfiles ?? [])
          .filter((p) => activeTeacherIds.has(p.id))
          .map((p) => ({ id: p.id, full_name: p.full_name })),
      );
      const { data: allStudents } = await supabase
        .from("students")
        .select("id, full_name")
        .eq("archived", false)
        .order("full_name");
      setStudentOptions((allStudents ?? []) as Pick<Student, "id" | "full_name">[]);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load classes");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Create: direct insert (was POST /api/admin/classes). The form is
  // validated with the same shared parseClassForm as the route.
  // Google Meet classes CANNOT be created here: the route created the
  // Meet link first via lib/meet (Google Calendar OAuth, server-only —
  // never set up), and refused to create the class without it. In the
  // static build a "meet" class is refused the same way, with this note.
  async function onCreate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const parsed = parseClassForm({
        teacher_id: teacherId,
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
      const { teacherId: tId, studentId: sId, title: t, dayOfWeek: dow, startTime: st, durationMin: dm, timezone: tz, recurring, classDate: cd, videoProvider } =
        parsed.data;

      if (videoProvider === "meet") {
        throw new Error(
          "Google Meet link creation is unavailable in the static build (the Calendar connection was never set up) — the class was not created. Create it as portal calling instead, or connect Google Calendar first.",
        );
      }

      const supabase = createClientBrowser();
      const { data: teacher } = await supabase
        .from("teachers")
        .select("id")
        .eq("id", tId)
        .maybeSingle();
      if (!teacher) throw new Error("That teacher does not exist");
      const { data: student } = await supabase
        .from("students")
        .select("id")
        .eq("id", sId)
        .maybeSingle();
      if (!student) throw new Error("That student does not exist");

      const { data: session } = await supabase.auth.getSession();
      const actorId = session.session?.user.id ?? null;
      const { data: created, error } = await supabase
        .from("classes")
        .insert({
          teacher_id: tId,
          student_id: sId,
          title: t,
          day_of_week: dow,
          start_time: st,
          duration_min: dm,
          timezone: tz,
          status: "scheduled",
          recurring,
          class_date: cd,
          added_by: actorId,
          video_provider: videoProvider,
          meet_link: null,
          meet_event_id: null,
        })
        .select("*")
        .single();
      if (error || !created) throw new Error(`Could not create the class: ${error?.message ?? "unknown error"}`);

      if (actorId) {
        await writeAudit(actorId, "class_created", {
          class_id: (created as ClassSession).id,
          title: t,
          teacher_id: tId,
          student_id: sId,
          day_of_week: dow,
          start_time: st,
          recurring,
          class_date: cd,
          video_provider: videoProvider,
        });
      }
      const c = created as ClassSession;
      setNotice(
        (oneOff
          ? `One-off class created: ${c.title} — ${c.class_date} at ${c.start_time}.`
          : `Class created: ${c.title} — every ${DAYS[c.day_of_week]} at ${c.start_time}.`),
      );
      setTitle("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create class");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Classes"
        subtitle="Schedule a recurring weekly class — or a one-off class on a single date. One teacher, one student, one time slot."
      />

      {error ? (
        <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
      ) : null}
      {notice ? (
        <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>
      ) : null}

      <Card>
        <h2 className="mb-4 text-lg font-semibold text-slate-800">Create a class</h2>
        <form onSubmit={onCreate} className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="c-teacher" className="text-sm font-medium text-slate-700">
              Teacher
            </label>
            <select
              id="c-teacher"
              required
              value={teacherId}
              onChange={(e) => setTeacherId(e.target.value)}
              className={inputCls}
            >
              <option value="">Choose a teacher…</option>
              {teacherOptions.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.full_name}
                </option>
              ))}
            </select>
          </div>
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
              <option value="">Choose a student…</option>
              {studentOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.full_name}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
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
              {busy ? "Creating…" : "Create class"}
            </PrimaryButton>
          </div>
        </form>
      </Card>

      {loading ? (
        <p className="text-sm text-slate-500">Loading classes…</p>
      ) : classes.length === 0 ? (
        <EmptyState title="No classes yet" body="Create your first class above." />
      ) : (
        <Card>
          <ul className="divide-y divide-slate-100">
            {classes.map((c) => (
              <li key={c.id} className="py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-slate-800">{c.title}</p>
                    <p className="text-sm text-slate-500">
                      {c.recurring === false && c.class_date
                        ? `One-off ${c.class_date}`
                        : DAYS[c.day_of_week]}{" "}
                      {c.start_time} · {c.duration_min} min · {c.teacher_name ?? "?"} →{" "}
                      {c.student_name ?? "?"} · {c.timezone}
                      {c.video_provider === "meet" ? " · Google Meet" : ""}
                      {c.added_by_name ? ` · Added by ${c.added_by_name}` : ""}
                    </p>
                  </div>
                  <Badge tone={c.status === "cancelled" ? "red" : "green"}>{c.status}</Badge>
                  {c.status !== "cancelled" ? (
                    <button
                      type="button"
                      onClick={() => setEditingId(editingId === c.id ? null : c.id)}
                      className="text-xs font-semibold text-brand-700 underline"
                    >
                      {editingId === c.id ? "Close" : "Edit / cancel"}
                    </button>
                  ) : null}
                </div>
                {editingId === c.id ? (
                  <div className="mt-3 rounded-xl border border-slate-200 p-3">
                    <ClassEditPanel
                      cls={c}
                      patchUrl={`/api/admin/classes/${c.id}`}
                      teachers={teacherOptions}
                      students={studentOptions}
                      onSaved={() => {
                        setEditingId(null);
                        void load();
                      }}
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
