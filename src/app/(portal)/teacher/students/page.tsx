"use client";

// My students — only students assigned to the teacher's own classes
// (RLS + API checks enforce the same rule server-side).
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { getSessionUserBrowser } from "@/lib/session-browser";
import { createClientBrowser } from "@/lib/supabase-browser";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import type { ClassSession, LessonProgress, SessionUser, Student } from "@/lib/types";

interface Loaded {
  students: Student[];
  progressByStudent: Map<string, LessonProgress[]>;
  classesByStudent: Map<string, ClassSession[]>;
}

export default function TeacherStudentsPage() {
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
          .eq("teacher_id", u.id);
        const classes = (classRows ?? []) as ClassSession[];

        // My students = students in my classes OR students I added myself
        // (migration 004 `added_by` — a freshly added student has no class yet).
        const { data: addedRows } = await supabase
          .from("students")
          .select("id")
          .eq("added_by", u.id);
        const studentIds = [
          ...new Set([
            ...classes.map((c) => c.student_id),
            ...((addedRows ?? []) as { id: string }[]).map((s) => s.id),
          ]),
        ];
        let students: Student[] = [];
        const progressByStudent = new Map<string, LessonProgress[]>();
        if (studentIds.length > 0) {
          const { data: studentRows } = await supabase
            .from("students")
            .select("*")
            .in("id", studentIds)
            .order("full_name");
          students = (studentRows ?? []) as Student[];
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

        const classesByStudent = new Map<string, ClassSession[]>();
        for (const c of classes) {
          const list = classesByStudent.get(c.student_id) ?? [];
          list.push(c);
          classesByStudent.set(c.student_id, list);
        }

        if (cancelled) return;
        setData({ students, progressByStudent, classesByStudent });
      } catch {
        if (!cancelled) setError("Could not load your students — please try again in a moment.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (error) {
    return (
      <div>
        <PageHeader title="My students" subtitle="" />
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

  const { students, progressByStudent, classesByStudent } = data;

  return (
    <div>
      <PageHeader
        title="My students"
        subtitle="Every student in your classes — progress at a glance."
        actions={
          <Link
            href="/teacher/students/new"
            className="rounded-xl bg-brand-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-800"
          >
            ＋ Add student
          </Link>
        }
      />
      {students.length === 0 ? (
        <EmptyState
          title="No students assigned yet"
          body="Add a student yourself, or wait for the admin to assign one to your classes."
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {students.map((s) => {
            const progress = progressByStudent.get(s.id) ?? [];
            const myClasses = classesByStudent.get(s.id) ?? [];
            return (
              <Card key={s.id}>
                <Link href={`/teacher/students/detail?id=${s.id}`} className="text-lg font-semibold text-slate-900 hover:text-brand-700">
                  {s.full_name}
                </Link>
                <p className="mt-1 text-sm text-slate-500">
                  {s.age ? `Age ${s.age} · ` : ""}
                  {s.plan ?? "No plan set"} · {myClasses.length} class{myClasses.length === 1 ? "" : "es"}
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
                <div className="mt-4 flex gap-2">
                  <Link
                    href={`/teacher/students/detail?id=${s.id}`}
                    className="rounded-xl bg-brand-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-800"
                  >
                    View student
                  </Link>
                  <Link
                    href={`/teacher/reports/new?student=${s.id}`}
                    className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Write report
                  </Link>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
