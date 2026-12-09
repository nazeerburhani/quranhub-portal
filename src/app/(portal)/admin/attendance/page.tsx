"use client";

// Admin attendance report — per-student "X of Y" this month + per-class
// rows. Built ONLY from the attendance + classes + students tables.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getSessionUserBrowser } from "@/lib/session-browser";
import { createClientBrowser } from "@/lib/supabase-browser";
import { Badge, Card, EmptyState, PageHeader, StatCard } from "@/components/ui";
import type { Attendance, ClassSession, SessionUser, Student } from "@/lib/types";

const tone: Record<string, "green" | "gold" | "red" | "slate"> = {
  present: "green",
  late: "gold",
  absent: "red",
  excused: "slate",
};

interface Loaded {
  rows: Pick<Attendance, "class_id" | "student_id" | "date" | "status">[];
  studentName: Map<string, string>;
  classById: Map<string, Pick<ClassSession, "id" | "title" | "teacher_id">>;
  teacherName: Map<string, string>;
  monthKey: string;
}

export default function AdminAttendancePage() {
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
      if (u.role !== "admin") {
        router.replace("/dashboard");
        return;
      }
      setUser(u);
      try {
        const supabase = createClientBrowser();
        const monthKey = new Date().toISOString().slice(0, 7);

        const [{ data: attData }, { data: studentsData }, { data: classesData }] = await Promise.all([
          supabase
            .from("attendance")
            .select("class_id, student_id, date, status")
            .order("date", { ascending: false })
            .limit(500),
          supabase.from("students").select("id, full_name").order("full_name"),
          supabase.from("classes").select("id, title, teacher_id"),
        ]);
        const rows = (attData ?? []) as Pick<Attendance, "class_id" | "student_id" | "date" | "status">[];
        const students = (studentsData ?? []) as Pick<Student, "id" | "full_name">[];
        const classes = (classesData ?? []) as Pick<ClassSession, "id" | "title" | "teacher_id">[];

        const studentName = new Map(students.map((s) => [s.id, s.full_name]));
        const classById = new Map(classes.map((c) => [c.id, c]));
        const teacherIds = [...new Set(classes.map((c) => c.teacher_id))];
        const teacherName = new Map<string, string>();
        if (teacherIds.length > 0) {
          const { data } = await supabase.from("profiles").select("id, full_name").in("id", teacherIds);
          for (const p of data ?? []) teacherName.set(p.id as string, p.full_name as string);
        }

        if (cancelled) return;
        setData({ rows, studentName, classById, teacherName, monthKey });
      } catch {
        if (!cancelled) setError("Could not load attendance — please try again in a moment.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (error) {
    return (
      <div className="space-y-6">
        <PageHeader title="Attendance" subtitle="" />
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

  const { rows, studentName, classById, teacherName, monthKey } = data;

  const monthRows = rows.filter((r) => r.date.startsWith(monthKey));
  const perStudent = new Map<string, { attended: number; total: number }>();
  for (const r of monthRows) {
    const cur = perStudent.get(r.student_id) ?? { attended: 0, total: 0 };
    cur.total += 1;
    if (r.status === "present" || r.status === "late") cur.attended += 1;
    perStudent.set(r.student_id, cur);
  }
  const monthAttended = monthRows.filter((r) => r.status === "present" || r.status === "late").length;

  return (
    <div className="space-y-8">
      <PageHeader
        title="Attendance"
        subtitle={`All recorded classes — this month is ${monthKey}. Attendance comes from the classes teachers marked.`}
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <StatCard
          label="Classes attended this month"
          value={String(monthAttended)}
          sub={`of ${monthRows.length} recorded this month`}
        />
        <StatCard label="Students with classes" value={String(perStudent.size)} sub="This month" />
      </div>

      <section>
        <h2 className="mb-3 text-lg font-bold text-slate-900">Per student — this month</h2>
        {perStudent.size === 0 ? (
          <EmptyState title="No attendance recorded this month yet" />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {[...perStudent.entries()]
              .sort((a, b) => (studentName.get(a[0]) ?? "").localeCompare(studentName.get(b[0]) ?? ""))
              .map(([studentId, att]) => (
                <Card key={studentId}>
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="font-semibold text-slate-900">
                      {studentName.get(studentId) ?? "Student"}
                    </p>
                    <p className="text-lg font-bold text-brand-800">
                      {att.attended} of {att.total}
                    </p>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">Classes attended this month</p>
                </Card>
              ))}
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-lg font-bold text-slate-900">Per-class rows — this month</h2>
        {monthRows.length === 0 ? (
          <EmptyState title="No classes recorded this month yet" />
        ) : (
          <div className="space-y-2">
            {monthRows.map((r, i) => {
              const cls = classById.get(r.class_id);
              return (
                <Card key={`${r.class_id}-${r.date}-${i}`} className="py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm text-slate-800">
                      <span className="font-semibold text-slate-900">{r.date}</span>
                      {" · "}
                      {cls?.title ?? "Class"}
                      {" · "}
                      {studentName.get(r.student_id) ?? "Student"}
                      {cls?.teacher_id ? ` · with ${teacherName.get(cls.teacher_id) ?? "Teacher"}` : ""}
                    </p>
                    <Badge tone={tone[r.status] ?? "slate"}>{r.status}</Badge>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
