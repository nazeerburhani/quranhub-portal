"use client";

// New monthly report — the report generator (spec §8). Teacher picks one
// of their own students, a month, from→to progress lines, and attendance
// (prefilled from attendance records). Submit creates a draft and shows
// the v4 preview with Download PDF + Send buttons.
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { getSessionUserBrowser } from "@/lib/session-browser";
import { createClientBrowser } from "@/lib/supabase-browser";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import ReportForm from "@/components/ReportForm";
import type { ClassSession, SessionUser, Student } from "@/lib/types";

function NewReportInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [students, setStudents] = useState<Student[] | null>(null);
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

        const studentIds = [...new Set(classes.map((c) => c.student_id))];
        let students: Student[] = [];
        if (studentIds.length > 0) {
          const { data: studentRows } = await supabase
            .from("students")
            .select("*")
            .in("id", studentIds)
            .order("full_name");
          students = (studentRows ?? []) as Student[];
        }
        if (cancelled) return;
        setStudents(students);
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
        <PageHeader title="New monthly report" subtitle="" />
        <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      </div>
    );
  }

  if (!user || !students) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <p className="text-sm text-slate-500">Loading…</p>
      </div>
    );
  }

  const studentParam = searchParams.get("student");
  const initialStudentId =
    studentParam && students.some((s) => s.id === studentParam) ? studentParam : undefined;

  return (
    <div>
      <PageHeader
        title="New monthly report"
        subtitle="From→to progress lines and attendance — the PDF is generated in the approved v4 format."
      />
      {students.length === 0 ? (
        <EmptyState
          title="No students assigned yet"
          body="The admin assigns students to your classes — once assigned, you can write their monthly report here."
        />
      ) : (
        <Card>
          <ReportForm
            students={students.map((s) => ({ id: s.id, full_name: s.full_name }))}
            initialStudentId={initialStudentId}
          />
        </Card>
      )}
    </div>
  );
}

export default function NewReportPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[50vh] items-center justify-center">
          <p className="text-sm text-slate-500">Loading…</p>
        </div>
      }
    >
      <NewReportInner />
    </Suspense>
  );
}
