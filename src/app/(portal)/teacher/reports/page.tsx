"use client";

// My reports — drafts and sent monthly reports for the teacher's own
// students, with PDF download and Send actions (email + WhatsApp).
// The Send/PDF actions live in <ReportActions /> (components/ReportForm),
// owned by the components agent — the email-send action has no static
// equivalent and must be handled there.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { getSessionUserBrowser } from "@/lib/session-browser";
import { createClientBrowser } from "@/lib/supabase-browser";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { ReportActions } from "@/components/ReportForm";
import type { ProgressReport, SessionUser, Student } from "@/lib/types";

export default function TeacherReportsPage() {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [reports, setReports] = useState<ProgressReport[] | null>(null);
  const [studentsById, setStudentsById] = useState<Map<string, Student>>(new Map());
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
        const { data: reportRows } = await supabase
          .from("progress_reports")
          .select("*")
          .eq("teacher_id", u.id)
          .order("month", { ascending: false })
          .order("created_at", { ascending: false });
        const reports = (reportRows ?? []) as ProgressReport[];

        const studentIds = [...new Set(reports.map((r) => r.student_id))];
        let studentsById = new Map<string, Student>();
        if (studentIds.length > 0) {
          const { data: students } = await supabase.from("students").select("*").in("id", studentIds);
          studentsById = new Map((students ?? []).map((s) => [s.id, s as Student]));
        }
        if (cancelled) return;
        setReports(reports);
        setStudentsById(studentsById);
      } catch {
        if (!cancelled) setError("Could not load your reports — please try again in a moment.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (error) {
    return (
      <div className="space-y-6">
        <PageHeader title="My reports" subtitle="" />
        <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      </div>
    );
  }

  if (!user || !reports) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <p className="text-sm text-slate-500">Loading…</p>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="My reports"
        subtitle="Monthly progress reports (v4 format) — drafts and sent."
        actions={
          <Link
            href="/teacher/reports/new"
            className="rounded-xl bg-brand-700 px-4 py-2 font-semibold text-white hover:bg-brand-800"
          >
            + New report
          </Link>
        }
      />
      {reports.length === 0 ? (
        <EmptyState
          title="No reports yet"
          body="Write your first monthly report — pick a student, add the from→to progress lines, and the PDF is ready to send."
        />
      ) : (
        <div className="space-y-3">
          {reports.map((r) => {
            const student = studentsById.get(r.student_id);
            return (
              <Card key={r.id}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-slate-900">
                    {student?.full_name ?? "Student"} · {r.month_label}
                  </p>
                  <Badge tone={r.status === "sent" ? "green" : "gold"}>{r.status}</Badge>
                </div>
                <div className="mt-2 space-y-1 text-sm text-slate-700">
                  {r.progress_lines.map((l, i) => (
                    <p key={i}>
                      <span className="font-medium text-brand-800">{l.label}:</span> from {l.from} to {l.to}
                    </p>
                  ))}
                  <p className="font-semibold">Attendance: {r.attended} of {r.total} classes</p>
                  {r.note ? <p className="text-slate-600">{r.note}</p> : null}
                  {r.status === "sent" && r.sent_at ? (
                    <p className="text-xs text-slate-400">
                      Sent {new Date(r.sent_at).toLocaleDateString("en-GB")}
                      {r.sent_via.length > 0 ? ` via ${r.sent_via.join(" + ")}` : ""}
                    </p>
                  ) : null}
                </div>
                <div className="mt-3">
                  <ReportActions reportId={r.id} status={r.status} />
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
