"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { getSessionUserBrowser } from "@/lib/session-browser";
import { createClientBrowser } from "@/lib/supabase-browser";
import { Card, EmptyState, PageHeader, StatCard } from "@/components/ui";
import ProgressCard from "@/components/ProgressCard";
import QaidaLessonGrid from "@/components/QaidaLessonGrid";
import Timetable, { formatTime, isJoinable, type TimetableClass } from "@/components/Timetable";
import type { ClassSession, LessonProgress, ProgressReport, SessionUser, Student } from "@/lib/types";

type AttendanceRow = { student_id: string; status: string; date: string; class_id: string };
type NoteRow = {
  id: string;
  student_id: string;
  teacher_id: string;
  date: string;
  summary: string;
  homework: string | null;
  teacher_note: string | null;
};

interface Loaded {
  children: Student[];
  classes: ClassSession[];
  progress: LessonProgress[];
  reports: ProgressReport[];
  attendanceRows: AttendanceRow[];
  notes: NoteRow[];
  teacherName: Map<string, string>;
}

// Parent home: one card per child (progress, attendance "X of Y", latest
// report), today's classes with Join buttons, and the weekly timetable.
export default function ParentHomePage() {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const u = await getSessionUserBrowser();
      if (cancelled) return;
      if (!u) {
        router.replace("/login");
        return;
      }
      if (u.role !== "parent") {
        router.replace("/dashboard");
        return;
      }
      setUser(u);
      const children = u.children ?? [];
      try {
        const supabase = createClientBrowser();
        const childIds = children.map((c) => c.id);

        let classes: ClassSession[] = [];
        let progress: LessonProgress[] = [];
        let reports: ProgressReport[] = [];
        let attendanceRows: AttendanceRow[] = [];
        let notes: NoteRow[] = [];
        if (childIds.length > 0) {
          const [clsRes, progRes, repRes, attRes, notesRes] = await Promise.all([
            supabase
              .from("classes")
              .select("*")
              .in("student_id", childIds)
              .order("day_of_week")
              .order("start_time"),
            supabase.from("lesson_progress").select("*").in("student_id", childIds),
            supabase
              .from("progress_reports")
              .select("*")
              .in("student_id", childIds)
              .eq("status", "sent")
              .order("created_at", { ascending: false }),
            supabase
              .from("attendance")
              .select("student_id, status, date, class_id")
              .in("student_id", childIds),
            supabase
              .from("lesson_notes")
              .select("id, student_id, teacher_id, date, summary, homework, teacher_note")
              .in("student_id", childIds)
              .order("date", { ascending: false })
              .limit(8),
          ]);
          classes = (clsRes.data ?? []) as ClassSession[];
          progress = (progRes.data ?? []) as LessonProgress[];
          reports = (repRes.data ?? []) as ProgressReport[];
          attendanceRows = (attRes.data ?? []) as AttendanceRow[];
          notes = (notesRes.data ?? []) as NoteRow[];
        }

        const teacherIds = [...new Set([...classes.map((c) => c.teacher_id), ...notes.map((n) => n.teacher_id)])];
        const teacherName = new Map<string, string>();
        if (teacherIds.length > 0) {
          const { data } = await supabase
            .from("profiles")
            .select("id, full_name")
            .in("id", teacherIds);
          for (const p of data ?? []) teacherName.set(p.id as string, p.full_name as string);
        }

        if (cancelled) return;
        setData({ children, classes, progress, reports, attendanceRows, notes, teacherName });
      } catch {
        if (!cancelled) setError("Could not load your home page — please try again in a moment.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (error) {
    return (
      <div className="space-y-6">
        <PageHeader title="My children" subtitle="" />
        <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      </div>
    );
  }

  if (!user || !data) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <p className="text-sm text-slate-500">Loading…</p>
      </div>
    );
  }

  const { children, classes, progress, reports, attendanceRows, notes, teacherName } = data;
  const childById = new Map(children.map((c) => [c.id, c]));

  const timetableClasses: TimetableClass[] = classes.map((c) => ({
    id: c.id,
    title: c.title,
    day_of_week: c.day_of_week,
    start_time: c.start_time,
    duration_min: c.duration_min,
    teacherName: teacherName.get(c.teacher_id) ?? null,
    studentName: childById.get(c.student_id)?.full_name ?? null,
  }));

  const today = new Date().getDay();
  const todaysClasses = timetableClasses
    .filter((c) => c.day_of_week === today)
    .sort((a, b) => a.start_time.localeCompare(b.start_time));

  const progressByStudent = new Map<string, LessonProgress[]>();
  for (const p of progress) {
    const list = progressByStudent.get(p.student_id) ?? [];
    list.push(p);
    progressByStudent.set(p.student_id, list);
  }
  const latestReportByStudent = new Map<string, ProgressReport>();
  for (const r of reports) {
    if (!latestReportByStudent.has(r.student_id)) latestReportByStudent.set(r.student_id, r);
  }
  const attendanceByStudent = new Map<string, { attended: number; total: number }>();
  for (const row of attendanceRows) {
    const cur = attendanceByStudent.get(row.student_id) ?? { attended: 0, total: 0 };
    cur.total += 1;
    if (row.status === "present" || row.status === "late") cur.attended += 1;
    attendanceByStudent.set(row.student_id, cur);
  }

  // "This month" (H): real attendance rows only — classes attended and
  // minutes, using each class's real duration_min (30-minute standard
  // classes; the column always holds the true duration).
  const monthKey = new Date().toISOString().slice(0, 7);
  const durationByClass = new Map(classes.map((c) => [c.id, c.duration_min]));
  const monthRows = attendanceRows.filter((r) => r.date.startsWith(monthKey));
  const monthAttended = monthRows.filter((r) => r.status === "present" || r.status === "late");
  const monthMinutes = monthAttended.reduce(
    (sum, r) => sum + (durationByClass.get(r.class_id) ?? 30),
    0,
  );

  return (
    <div className="space-y-8">
      <PageHeader
        title="My children"
        subtitle={`Welcome back, ${user.full_name} — here is how your children are doing.`}
      />

      {children.length === 0 ? (
        <EmptyState
          title="No children on this account yet"
          body="The academy admin adds your children here — please contact QuranHub on WhatsApp +1 917 722 5120."
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {children.map((child) => {
            const att = attendanceByStudent.get(child.id) ?? { attended: 0, total: 0 };
            return (
              <ProgressCard
                key={child.id}
                student={child}
                progress={progressByStudent.get(child.id) ?? []}
                attended={att.attended}
                total={att.total}
                latestReport={latestReportByStudent.get(child.id) ?? null}
              />
            );
          })}
        </div>
      )}

      <section>
        <h2 className="mb-3 text-lg font-bold text-slate-900">This month</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <StatCard
            label="Classes attended"
            value={String(monthAttended.length)}
            sub={`of ${monthRows.length} classes this month`}
          />
          <StatCard
            label="Minutes in class"
            value={String(monthMinutes)}
            sub="From your children's real class durations"
          />
        </div>
      </section>

      <section id="lesson-notes">
        <h2 className="mb-3 text-lg font-bold text-slate-900">Lesson notes</h2>
        {notes.length === 0 ? (
          <EmptyState
            title="No lesson notes yet"
            body="After each class the teacher writes what was taught and the homework — it will appear here."
          />
        ) : (
          <div className="space-y-3">
            {notes.map((n) => (
              <Card key={n.id}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-bold text-slate-900">
                    {childById.get(n.student_id)?.full_name ?? "Student"}
                  </p>
                  <p className="text-xs text-slate-400">
                    {n.date}
                    {teacherName.get(n.teacher_id) ? ` · ${teacherName.get(n.teacher_id)}` : ""}
                  </p>
                </div>
                <p className="mt-1 text-sm text-slate-700">{n.summary}</p>
                {n.homework ? (
                  <p className="mt-1 text-sm text-slate-700">
                    <span className="font-semibold text-slate-900">Homework: </span>
                    {n.homework}
                  </p>
                ) : null}
                {n.teacher_note ? (
                  <p className="mt-1 text-sm italic text-slate-500">
                    Teacher&rsquo;s note: {n.teacher_note}
                  </p>
                ) : null}
              </Card>
            ))}
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-lg font-bold text-slate-900">Today&rsquo;s classes</h2>
        {todaysClasses.length === 0 ? (
          <EmptyState
            title="No classes today"
            body="Your children have no class scheduled for today."
          />
        ) : (
          <div className="space-y-3">
            {todaysClasses.map((c) => (
              <Card key={c.id}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-bold text-slate-900">{c.title}</p>
                    <p className="text-sm text-slate-500">
                      {formatTime(c.start_time)}
                      {c.studentName ? ` · ${c.studentName}` : ""}
                      {c.teacherName ? ` · with ${c.teacherName}` : ""}
                    </p>
                  </div>
                  {isJoinable(c) ? (
                    <Link
                      href={`/classroom?id=${c.id}`}
                      className="rounded-xl bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-800"
                    >
                      Join class
                    </Link>
                  ) : (
                    <span className="text-xs text-slate-400">
                      Join opens 15 minutes before the class.
                    </span>
                  )}
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-lg font-bold text-slate-900">Weekly timetable</h2>
        <Timetable classes={timetableClasses} />
        <Link
          href="/parent/classes"
          className="mt-3 inline-block text-sm font-semibold text-brand-700 hover:underline"
        >
          View full timetable →
        </Link>
      </section>

      <section>
        <h2 className="mb-3 text-lg font-bold text-slate-900">Qaida lessons</h2>
        <p className="mb-3 text-sm text-slate-500">
          All 77 interactive Noorani Qaida lessons on quranhub.online — open any lesson to
          practise between classes.{" "}
          <Link href="/library" className="font-semibold text-brand-700 hover:underline">
            Open the full library →
          </Link>
        </p>
        <QaidaLessonGrid />
      </section>
    </div>
  );
}
