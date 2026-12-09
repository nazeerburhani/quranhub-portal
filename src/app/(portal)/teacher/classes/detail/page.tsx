// Class detail — student info, attendance history, lesson progress,
// lesson notes (+ add a note), attendance marking, and the Join button.
// Teacher sees only their own classes.
// Moved from /teacher/classes/[id] — dynamic segments cannot be
// statically exported, so this page reads ?id= instead.
"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { getSessionUserBrowser } from "@/lib/session-browser";
import { createClientBrowser } from "@/lib/supabase-browser";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import AttendanceForm from "@/components/AttendanceForm";
import LessonNoteForm from "@/components/LessonNoteForm";
import ClassEditPanel from "@/components/ClassEditPanel";
import { DAY_NAMES, formatTime } from "@/lib/dates";
import type {
  Attendance,
  ClassSession,
  LessonNote,
  LessonProgress,
  PollResult,
  SessionUser,
  Student,
} from "@/lib/types";

const STATUS_LABEL: Record<string, string> = {
  present: "Present",
  late: "Late",
  absent: "Absent",
  excused: "Excused",
};

interface Loaded {
  classRow: ClassSession;
  student: Student | null;
  attendance: Attendance[];
  progress: LessonProgress[];
  notes: LessonNote[];
  pollResults: PollResult[];
  isAdmin: boolean;
}

function TeacherClassDetailInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const classId = searchParams.get("id") ?? "";
  const [user, setUser] = useState<SessionUser | null>(null);
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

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
      if (!classId) {
        setNotFound(true);
        return;
      }
      try {
        const supabase = createClientBrowser();
        const { data: cls } = await supabase.from("classes").select("*").eq("id", classId).single();
        if (!cls) {
          if (!cancelled) setNotFound(true);
          return;
        }
        const classRow = cls as ClassSession;
        if (u.role === "teacher" && classRow.teacher_id !== u.id) {
          router.replace("/teacher/classes");
          return;
        }

        const { data: studentRow } = await supabase
          .from("students")
          .select("*")
          .eq("id", classRow.student_id)
          .single();
        const student = studentRow as Student | null;

        const { data: attendanceRows } = await supabase
          .from("attendance")
          .select("*")
          .eq("class_id", classRow.id)
          .order("date", { ascending: false })
          .limit(30);
        const attendance = (attendanceRows ?? []) as Attendance[];

        const { data: progressRows } = await supabase
          .from("lesson_progress")
          .select("*")
          .eq("student_id", classRow.student_id)
          .order("subject");
        const progress = (progressRows ?? []) as LessonProgress[];

        const { data: noteRows } = await supabase
          .from("lesson_notes")
          .select("*")
          .eq("class_id", classRow.id)
          .order("date", { ascending: false })
          .limit(20);
        const notes = (noteRows ?? []) as LessonNote[];

        // Stored poll results (P1 #10) — the outcomes of in-class quizzes.
        const { data: pollRows } = await supabase
          .from("poll_results")
          .select("*")
          .eq("class_id", classRow.id)
          .order("created_at", { ascending: false })
          .limit(20);
        const pollResults = (pollRows ?? []) as PollResult[];

        if (cancelled) return;
        setData({
          classRow,
          student,
          attendance,
          progress,
          notes,
          pollResults,
          isAdmin: u.role === "admin",
        });
      } catch {
        if (!cancelled) setError("Could not load this class — please try again in a moment.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router, classId]);

  if (notFound) {
    return <EmptyState title="Class not found" body="This class does not exist or was removed." />;
  }
  if (error) {
    return (
      <div className="space-y-6">
        <PageHeader title="Class" subtitle="" />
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

  const { classRow, student, attendance, progress, notes, pollResults, isAdmin } = data;
  // ClassEditPanel still patches via its patchUrl prop (component-owned —
  // see session log); the URL is kept so the component keeps working once
  // it is converted.
  const patchUrl = isAdmin
    ? `/api/admin/classes/${classRow.id}`
    : `/api/teacher/classes/${classRow.id}`;

  return (
    <div>
      <PageHeader
        title={classRow.title}
        subtitle={`${student?.full_name ?? "Student"} · ${DAY_NAMES[classRow.day_of_week]} · ${formatTime(classRow.start_time)} · ${classRow.duration_min} min${classRow.recurring === false && classRow.class_date ? ` · one-off ${classRow.class_date}` : ""}`}
        actions={
          <>
            {isAdmin ? (
              <Link
                href={`/classroom?id=${classRow.id}&observe=1`}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
                title="Join silently — camera + mic off"
              >
                Observe silently
              </Link>
            ) : null}
            <Link
              href={`/classroom?id=${classRow.id}`}
              className="rounded-xl bg-brand-700 px-4 py-2 font-semibold text-white hover:bg-brand-800"
            >
              Join Class
            </Link>
          </>
        }
      />

      <Card>
        <h2 className="font-bold text-slate-900">Class settings</h2>
        <div className="mt-3">
          <ClassEditPanel cls={classRow} patchUrl={patchUrl} />
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="font-bold text-slate-900">Student</h2>
          {student ? (
            <div className="mt-2 space-y-1 text-sm text-slate-700">
              <p>
                <Link href={`/teacher/students/detail?id=${student.id}`} className="font-semibold text-brand-700 hover:underline">
                  {student.full_name}
                </Link>
              </p>
              <p>{student.age ? `Age ${student.age}` : "Age not recorded"}</p>
              <p>Plan: {student.plan ?? "Not set"}</p>
            </div>
          ) : (
            <p className="mt-2 text-sm text-slate-500">Student record not found.</p>
          )}
          <h2 className="mt-5 font-bold text-slate-900">Progress</h2>
          {progress.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">No progress recorded yet.</p>
          ) : (
            <ul className="mt-2 space-y-1 text-sm text-slate-700">
              {progress.map((p) => (
                <li key={p.id}>
                  <span className="font-medium text-brand-800">{p.subject}:</span>{" "}
                  {p.subject === "Memorisation"
                    ? (p.memorisation ?? "—")
                    : p.subject === "Quran Reading"
                      ? p.current_page !== null
                        ? `page ${p.current_page}`
                        : "—"
                      : (p.current_lesson ?? "—")}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-sm">
            <Link href={`/teacher/students/detail?id=${classRow.student_id}`} className="font-semibold text-brand-700 underline">
              Update progress on the student page →
            </Link>
          </p>
        </Card>

        <Card>
          <h2 className="font-bold text-slate-900">Mark attendance</h2>
          <div className="mt-3">
            <AttendanceForm classId={classRow.id} studentId={classRow.student_id} />
          </div>
          <h2 className="mt-6 font-bold text-slate-900">Attendance history</h2>
          {attendance.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">No attendance marked yet for this class.</p>
          ) : (
            <ul className="mt-2 divide-y divide-slate-100 text-sm">
              {attendance.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2 py-2">
                  <span className="text-slate-700">{a.date}</span>
                  <span className="flex items-center gap-2">
                    {a.minutes_attended !== null ? (
                      <span className="text-xs text-slate-400">{a.minutes_attended} min</span>
                    ) : null}
                    <Badge tone={a.status === "present" || a.status === "late" ? "green" : a.status === "absent" ? "red" : "slate"}>
                      {STATUS_LABEL[a.status] ?? a.status}
                    </Badge>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {pollResults.length > 0 ? (
        <>
          <h2 className="mb-3 mt-8 text-lg font-bold text-slate-900">Poll & quiz results</h2>
          <p className="-mt-1 mb-3 text-sm text-slate-500">
            Outcomes of in-class polls, kept after the class ended.
          </p>
          <div className="grid gap-4 lg:grid-cols-2">
            {pollResults.map((p) => (
              <Card key={p.id}>
                <p className="text-sm font-semibold text-slate-900">{p.question}</p>
                <p className="mt-1 text-xs text-slate-500">
                  {new Date(p.created_at).toLocaleDateString("en-GB", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}{" "}
                  · {p.total} answer{p.total === 1 ? "" : "s"}
                </p>
                <ul className="mt-3 space-y-1.5">
                  {p.options.map((opt, i) => {
                    const count = p.answers?.[String(i)] ?? 0;
                    const pct = p.total > 0 ? Math.round((count / p.total) * 100) : 0;
                    const isCorrect = i === p.correct_index;
                    return (
                      <li key={i} className="flex items-center gap-2 text-sm">
                        <span
                          className={`inline-block h-2.5 w-2.5 rounded-full ${isCorrect ? "bg-emerald-500" : "bg-slate-300"}`}
                          title={isCorrect ? "Correct answer" : undefined}
                        />
                        <span className={isCorrect ? "font-semibold text-emerald-800" : "text-slate-700"}>
                          {opt}
                          {isCorrect ? " ✓" : ""}
                        </span>
                        <span className="ml-auto text-slate-500">
                          {count} ({pct}%)
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            ))}
          </div>
        </>
      ) : null}

      <h2 className="mb-3 mt-8 text-lg font-bold text-slate-900">Lesson notes</h2>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h3 className="font-bold text-slate-900">Add a note after class</h3>
          <div className="mt-3">
            <LessonNoteForm classId={classRow.id} studentId={classRow.student_id} />
          </div>
        </Card>
        <div className="space-y-3">
          {notes.length === 0 ? (
            <EmptyState title="No lesson notes yet" body="Notes you add after each class will appear here — and the parent can see them too." />
          ) : (
            notes.map((n) => (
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
            ))
          )}
        </div>
      </div>
    </div>
  );
}

export default function TeacherClassDetailPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[50vh] items-center justify-center">
          <p className="text-sm text-slate-500">Loading…</p>
        </div>
      }
    >
      <TeacherClassDetailInner />
    </Suspense>
  );
}
