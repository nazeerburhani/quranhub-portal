"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getSessionUserBrowser } from "@/lib/session-browser";
import { createClientBrowser } from "@/lib/supabase-browser";
import { downloadReportPdf } from "@/lib/report-pdf";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import type { Profile, ProgressReport, SessionUser, Student } from "@/lib/types";

// Admin reports — every progress report in the academy (v4 format), with a
// PDF download link for each. Client component, admin only.
// PDF downloads render in the browser via downloadReportPdf (the old
// GET /api/reports/[id]/pdf route is gone in the static build).
export default function AdminReportsPage() {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [list, setList] = useState<ProgressReport[] | null>(null);
  const [studentName, setStudentName] = useState<Map<string, string>>(new Map());
  const [teacherName, setTeacherName] = useState<Map<string, string>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<{ id: string; message: string } | null>(null);

  async function downloadPdf(reportId: string) {
    setPdfBusy(reportId);
    setPdfError(null);
    try {
      await downloadReportPdf(reportId);
    } catch (e) {
      setPdfError({ id: reportId, message: e instanceof Error ? e.message : "Could not download the PDF." });
    } finally {
      setPdfBusy(null);
    }
  }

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
        const { data: reports, error } = await supabase
          .from("progress_reports")
          .select("*")
          .order("month", { ascending: false })
          .order("created_at", { ascending: false });
        if (error) throw new Error(`Could not load reports: ${error.message}`);

        const list = (reports ?? []) as ProgressReport[];
        const studentIds = [...new Set(list.map((r) => r.student_id))];
        const teacherIds = [...new Set(list.map((r) => r.teacher_id))];

        const { data: students } = studentIds.length
          ? await supabase.from("students").select("id, full_name").in("id", studentIds)
          : { data: [] as Pick<Student, "id" | "full_name">[] };
        const { data: teacherProfiles } = teacherIds.length
          ? await supabase.from("profiles").select("id, full_name").in("id", teacherIds)
          : { data: [] as Pick<Profile, "id" | "full_name">[] };
        if (cancelled) return;
        setList(list);
        setStudentName(new Map((students ?? []).map((s) => [s.id, s.full_name])));
        setTeacherName(new Map((teacherProfiles ?? []).map((p) => [p.id, p.full_name])));
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Could not load reports — please try again in a moment.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (error) {
    return (
      <div className="space-y-6">
        <PageHeader title="Progress reports" subtitle="" />
        <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      </div>
    );
  }

  if (!user || !list) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <p className="text-sm text-slate-500">Loading…</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Progress reports"
        subtitle="Every monthly report in the academy — approved v4 format, no charts, no percentages."
      />

      {list.length === 0 ? (
        <EmptyState
          title="No reports yet"
          body="Teachers write monthly reports from their dashboard; they will appear here."
        />
      ) : (
        <Card>
          <ul className="divide-y divide-slate-100">
            {list.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-slate-800">
                    {studentName.get(r.student_id) ?? "Unknown student"} · {r.month_label}
                  </p>
                  <p className="text-sm text-slate-500">
                    Teacher: {teacherName.get(r.teacher_id) ?? "Unknown"} · Attendance{" "}
                    {r.attended} of {r.total} classes
                    {r.sent_at
                      ? ` · Sent ${new Date(r.sent_at).toLocaleDateString("en-GB")} via ${r.sent_via.join(", ")}`
                      : ""}
                  </p>
                  {r.progress_lines.length > 0 ? (
                    <ul className="mt-1 space-y-0.5 text-sm text-slate-600">
                      {r.progress_lines.map((line, i) => (
                        <li key={i}>
                          {line.label} — from {line.from} to {line.to}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
                <Badge tone={r.status === "sent" ? "green" : "gold"}>{r.status}</Badge>
                <button
                  type="button"
                  onClick={() => downloadPdf(r.id)}
                  disabled={pdfBusy === r.id}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {pdfBusy === r.id ? "Preparing…" : "Download PDF"}
                </button>
                {pdfError?.id === r.id ? (
                  <span className="text-xs text-red-600">{pdfError.message}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
