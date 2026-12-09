"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getSessionUserBrowser } from "@/lib/session-browser";
import { createClientBrowser } from "@/lib/supabase-browser";
import { EmptyState, PageHeader } from "@/components/ui";
import Timetable, { type TimetableClass } from "@/components/Timetable";
import PastClasses, { type PastClassRow } from "@/components/PastClasses";
import type { Attendance, ClassSession, LessonNote, SessionUser, Student } from "@/lib/types";

interface Loaded {
  children: Student[];
  classes: ClassSession[];
  teacherName: Map<string, string>;
  pastRows: PastClassRow[];
}

// Full weekly timetable for all of the parent's children, grouped by day
// (Sun–Sat columns). Join opens 15 minutes before a class starts.
export default function ParentClassesPage() {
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
        const childById = new Map(children.map((c) => [c.id, c]));

        let classes: ClassSession[] = [];
        if (childIds.length > 0) {
          const { data } = await supabase
            .from("classes")
            .select("*")
            .in("student_id", childIds)
            .order("day_of_week")
            .order("start_time");
          classes = (data ?? []) as ClassSession[];
        }

        const teacherIds = [...new Set(classes.map((c) => c.teacher_id))];
        const teacherName = new Map<string, string>();
        if (teacherIds.length > 0) {
          const { data } = await supabase
            .from("profiles")
            .select("id, full_name")
            .in("id", teacherIds);
          for (const p of data ?? []) teacherName.set(p.id as string, p.full_name as string);
        }

        // Past classes: attendance rows for the children, joined to the class and
        // to that date's lesson note (when the teacher wrote one).
        let pastRows: PastClassRow[] = [];
        if (childIds.length > 0) {
          const [{ data: attData }, { data: noteData }] = await Promise.all([
            supabase
              .from("attendance")
              .select("class_id, student_id, date, status")
              .in("student_id", childIds)
              .order("date", { ascending: false })
              .limit(30),
            supabase
              .from("lesson_notes")
              .select("class_id, student_id, date, summary, homework")
              .in("student_id", childIds)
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
                studentName: childById.get(a.student_id)?.full_name ?? "Student",
                studentId: a.student_id,
                classId: a.class_id,
                status: a.status,
                noteSummary: note?.summary ?? null,
                noteHomework: note?.homework ?? null,
                notesHref: "/parent#lesson-notes",
              };
            });
        }

        if (cancelled) return;
        setData({ children, classes, teacherName, pastRows });
      } catch {
        if (!cancelled) setError("Could not load the timetable — please try again in a moment.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (error) {
    return (
      <div className="space-y-6">
        <PageHeader title="Classes" subtitle="" />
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

  const { children, classes, teacherName } = data;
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

  return (
    <div className="space-y-6">
      <PageHeader
        title="Classes"
        subtitle="Your children's weekly timetable. The Join button appears 15 minutes before a class starts."
      />
      {timetableClasses.length === 0 ? (
        <EmptyState
          title="No classes scheduled yet"
          body="The academy admin assigns classes — please contact QuranHub on WhatsApp +1 917 722 5120."
        />
      ) : (
        <Timetable classes={timetableClasses} />
      )}

      <section>
        <h2 className="mb-3 text-lg font-bold text-slate-900">Past classes</h2>
        <PastClasses rows={data.pastRows} />
      </section>
    </div>
  );
}
