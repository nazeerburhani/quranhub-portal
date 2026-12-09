"use client";

// Teacher home — today's classes (with Join buttons), my students summary,
// and the reports still to write this month. Teacher sees only their own
// classes and students (spec §2 role matrix).
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { getSessionUserBrowser } from "@/lib/session-browser";
import { createClientBrowser } from "@/lib/supabase-browser";
import { Badge, Card, EmptyState, PageHeader, StatCard } from "@/components/ui";
import { DAY_NAMES, currentMonthKey, currentMonthLabel, formatTime } from "@/lib/dates";
import type { ClassSession, LessonProgress, ProgressReport, SessionUser, Student } from "@/lib/types";

interface Loaded {
  classes: ClassSession[];
  studentsById: Map<string, Student>;
  progressByStudent: Map<string, LessonProgress[]>;
  pendingStudents: Student[];
  sentThisMonth: number;
  todaysClasses: ClassSession[];
}

export default function TeacherHomePage() {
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
      if (u.role === "parent") {
        router.replace("/dashboard");
        return;
      }
      setUser(u);
      try {
        const supabase = createClientBrowser();
        const today = new Date().getDay();

        const { data: classRows } = await supabase
          .from("classes")
          .select("*")
          .eq("teacher_id", u.id)
          .order("day_of_week")
          .order("start_time");
        const classes = (classRows ?? []) as ClassSession[];

        const studentIds = [...new Set(classes.map((c) => c.student_id))];
        const studentsById = new Map<string, Student>();
        const progressByStudent = new Map<string, LessonProgress[]>();
        if (studentIds.length > 0) {
          const { data: students } = await supabase.from("students").select("*").in("id", studentIds);
          for (const s of (students ?? []) as Student[]) studentsById.set(s.id, s);
          const { data: progress } = await supabase
            .from("lesson_progress")
            .select("*")
            .in("student_id", studentIds);
          for (const p of (progress ?? []) as LessonProgress[]) {
            const list = progressByStudent.get(p.student_id) ?? [];
            list.push(p);
            progressByStudent.set(p.student_id, list);
          }
        }

        const month = currentMonthKey();
        const { data: monthReports } = await supabase
          .from("progress_reports")
          .select("*")
          .eq("teacher_id", u.id)
          .eq("month", month);
        const reportedIds = new Set(((monthReports ?? []) as ProgressReport[]).map((r) => r.student_id));
        const pendingStudents = [...studentsById.values()].filter((s) => !reportedIds.has(s.id));

        const todaysClasses = classes.filter((c) => c.day_of_week === today);
        const sentThisMonth = ((monthReports ?? []) as ProgressReport[]).filter(
          (r) => r.status === "sent",
        ).length;

        if (cancelled) return;
        setData({ classes, studentsById, progressByStudent, pendingStudents, sentThisMonth, todaysClasses });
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
        <PageHeader title="Teacher home" subtitle="" />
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

  const today = new Date().getDay();
  const { todaysClasses, studentsById, progressByStudent, pendingStudents, sentThisMonth, classes } = data;

  return (
    <div>
      <PageHeader
        title={`Assalamu alaikum, ${user.full_name}`}
        subtitle="Your classes, students and monthly reports — all in one place."
        actions={
          <Link
            href="/teacher/reports/new"
            className="rounded-xl bg-brand-700 px-4 py-2 font-semibold text-white hover:bg-brand-800"
          >
            + New report
          </Link>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Classes today" value={String(todaysClasses.length)} sub={DAY_NAMES[today]} />
        <StatCard label="My students" value={String(studentsById.size)} />
        <StatCard label="Classes this week" value={String(classes.length)} />
        <StatCard
          label="Reports sent"
          value={String(sentThisMonth)}
          sub={`${currentMonthLabel()} · ${pendingStudents.length} still to write`}
        />
      </div>

      <h2 className="mb-3 mt-8 text-lg font-bold text-slate-900">Today&apos;s classes</h2>
      {todaysClasses.length === 0 ? (
        <EmptyState title="No classes today" body="Enjoy the day — your next classes are on the timetable." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {todaysClasses.map((c) => {
            const student = studentsById.get(c.student_id);
            return (
              <Card key={c.id}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900">{c.title}</p>
                    <p className="mt-1 text-sm text-slate-500">
                      {student?.full_name ?? "Student"} · {formatTime(c.start_time)} · {c.duration_min} min
                    </p>
                  </div>
                  <Badge tone={c.status === "live" ? "green" : "slate"}>{c.status}</Badge>
                </div>
                <div className="mt-4 flex gap-2">
                  <Link
                    href={`/classroom?id=${c.id}`}
                    className="rounded-xl bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-800"
                  >
                    Join Class
                  </Link>
                  <Link
                    href={`/teacher/classes/detail?id=${c.id}`}
                    className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Class details
                  </Link>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <h2 className="mb-3 mt-8 text-lg font-bold text-slate-900">My students</h2>
      {studentsById.size === 0 ? (
        <EmptyState
          title="No students assigned yet"
          body="The admin assigns students to your classes — once assigned, they will appear here."
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[...studentsById.values()].map((s) => {
            const progress = progressByStudent.get(s.id) ?? [];
            return (
              <Card key={s.id}>
                <Link href={`/teacher/students/detail?id=${s.id}`} className="font-semibold text-slate-900 hover:text-brand-700">
                  {s.full_name}
                </Link>
                <p className="mt-1 text-sm text-slate-500">
                  {s.age ? `Age ${s.age} · ` : ""}
                  {s.plan ?? "No plan set"}
                </p>
                <div className="mt-3 space-y-1 text-sm text-slate-700">
                  {progress.length === 0 ? (
                    <p className="text-slate-400">No progress recorded yet.</p>
                  ) : (
                    progress.map((p) => (
                      <p key={p.id}>
                        <span className="font-medium text-brand-800">{p.subject}:</span>{" "}
                        {p.subject === "Memorisation"
                          ? (p.memorisation ?? "—")
                          : p.subject === "Quran Reading"
                            ? p.current_page !== null
                              ? `page ${p.current_page}`
                              : "—"
                            : (p.current_lesson ?? "—")}
                      </p>
                    ))
                  )}
                </div>
                <Link
                  href={`/teacher/students/detail?id=${s.id}`}
                  className="mt-3 inline-block text-sm font-semibold text-brand-700 underline"
                >
                  View student
                </Link>
              </Card>
            );
          })}
        </div>
      )}

      <h2 className="mb-3 mt-8 text-lg font-bold text-slate-900">
        Reports to write — {currentMonthLabel()}
      </h2>
      {pendingStudents.length === 0 ? (
        <EmptyState
          title="All reports written for this month"
          body="Every one of your students has a report for this month."
        />
      ) : (
        <Card>
          <ul className="divide-y divide-slate-100">
            {pendingStudents.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div>
                  <p className="font-semibold text-slate-900">{s.full_name}</p>
                  <p className="text-sm text-slate-500">No report yet for {currentMonthLabel()}</p>
                </div>
                <Link
                  href={`/teacher/reports/new?student=${s.id}`}
                  className="rounded-xl bg-gold-500 px-4 py-2 text-sm font-semibold text-white hover:bg-gold-600"
                >
                  Write report
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
