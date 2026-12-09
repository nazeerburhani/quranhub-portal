"use client";

// My classes — the teacher's weekly timetable: student, day, time, status,
// with a detail link per class.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { getSessionUserBrowser } from "@/lib/session-browser";
import { createClientBrowser } from "@/lib/supabase-browser";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { DAY_NAMES, formatTime } from "@/lib/dates";
import PastClasses, { type PastClassRow } from "@/components/PastClasses";
import type { Attendance, ClassSession, LessonNote, SessionUser, Student } from "@/lib/types";

interface Loaded {
  classes: ClassSession[];
  studentsById: Map<string, Student>;
  pastRows: PastClassRow[];
}

export default function TeacherClassesPage() {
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
        const { data: classRows } = await supabase
          .from("classes")
          .select("*")
          .eq("teacher_id", u.id)
          .order("day_of_week")
          .order("start_time");
        const classes = (classRows ?? []) as ClassSession[];

        const studentIds = [...new Set(classes.map((c) => c.student_id))];
        const studentsById = new Map<string, Student>();
        if (studentIds.length > 0) {
          const { data: students } = await supabase.from("students").select("*").in("id", studentIds);
          for (const s of (students ?? []) as Student[]) studentsById.set(s.id, s);
        }

        // Past classes: attendance rows for my classes, joined to that date's
        // lesson note (when I wrote one).
        let pastRows: PastClassRow[] = [];
        const classIds = classes.map((c) => c.id);
        if (classIds.length > 0) {
          const [{ data: attData }, { data: noteData }] = await Promise.all([
            supabase
              .from("attendance")
              .select("class_id, student_id, date, status")
              .in("class_id", classIds)
              .order("date", { ascending: false })
              .limit(30),
            supabase
              .from("lesson_notes")
              .select("class_id, student_id, date, summary, homework")
              .in("class_id", classIds)
              .order("date", { ascending: false })
              .limit(100),
          ]);
          const classById = new Map(classes.map((c) => [c.id, c]));
          const noteByKey = new Map(
            ((noteData ?? []) as Pick<LessonNote, "class_id" | "student_id" | "date" | "summary" | "homework">[]).map((n) => [
              `${n.class_id}|${n.date}`,
              n,
            ]),
          );
          pastRows = ((attData ?? []) as Pick<Attendance, "class_id" | "student_id" | "date" | "status">[])
            .map((a) => {
              const cls = classById.get(a.class_id);
              const note = noteByKey.get(`${a.class_id}|${a.date}`);
              return {
                date: a.date,
                title: cls?.title ?? "Class",
                studentName: studentsById.get(a.student_id)?.full_name ?? "Student",
                studentId: a.student_id,
                classId: a.class_id,
                status: a.status,
                noteSummary: note?.summary ?? null,
                noteHomework: note?.homework ?? null,
                notesHref: `/teacher/students/detail?id=${a.student_id}`,
              };
            });
        }

        if (cancelled) return;
        setData({ classes, studentsById, pastRows });
      } catch {
        if (!cancelled) setError("Could not load your classes — please try again in a moment.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (error) {
    return (
      <div>
        <PageHeader title="My classes" subtitle="" />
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

  const { classes, studentsById, pastRows } = data;
  const statusTone: Record<string, "green" | "gold" | "red" | "slate" | "blue"> = {
    live: "green",
    scheduled: "blue",
    completed: "slate",
    missed: "red",
    cancelled: "slate",
  };

  return (
    <div>
      <PageHeader
        title="My classes"
        subtitle="Your weekly timetable — one class per student."
        actions={
          <Link
            href="/teacher/classes/new"
            className="rounded-xl bg-brand-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-800"
          >
            ＋ Schedule class
          </Link>
        }
      />
      {classes.length === 0 ? (
        <EmptyState
          title="No classes assigned yet"
          body="Schedule a class yourself, or wait for the admin to assign one."
        />
      ) : (
        <div className="space-y-3">
          {classes.map((c) => {
            const student = studentsById.get(c.student_id);
            return (
              <Card key={c.id}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900">{c.title}</p>
                    <p className="mt-1 text-sm text-slate-500">
                      {student?.full_name ?? "Student"} · {DAY_NAMES[c.day_of_week]} ·{" "}
                      {formatTime(c.start_time)} · {c.duration_min} min
                      {c.timezone ? ` · ${c.timezone}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={statusTone[c.status] ?? "slate"}>{c.status}</Badge>
                    <Link
                      href={`/classroom?id=${c.id}`}
                      className="rounded-xl bg-brand-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-800"
                    >
                      Join
                    </Link>
                    <Link
                      href={`/teacher/classes/detail?id=${c.id}`}
                      className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Details
                    </Link>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <section className="mt-8">
        <h2 className="mb-3 text-lg font-bold text-slate-900">Past classes</h2>
        <PastClasses rows={pastRows} />
      </section>
    </div>
  );
}
