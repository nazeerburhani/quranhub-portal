"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getSessionUserBrowser } from "@/lib/session-browser";
import { createClientBrowser } from "@/lib/supabase-browser";
import { downloadReportPdf } from "@/lib/report-pdf";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import type { ProgressReport, SessionUser } from "@/lib/types";

// All monthly reports for the parent's children, newest first.
// PDF downloads render in the browser via downloadReportPdf (the old
// GET /api/reports/[id]/pdf route is gone in the static build).
export default function ParentReportsPage() {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [reports, setReports] = useState<ProgressReport[] | null>(null);
  const [childNames, setChildNames] = useState<Map<string, string>>(new Map());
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
      if (u.role !== "parent") {
        router.replace("/dashboard");
        return;
      }
      setUser(u);
      const children = u.children ?? [];
      try {
        const supabase = createClientBrowser();
        const childIds = children.map((c) => c.id);

        let reports: ProgressReport[] = [];
        if (childIds.length > 0) {
          const { data } = await supabase
            .from("progress_reports")
            .select("*")
            .in("student_id", childIds)
            .eq("status", "sent")
            .order("created_at", { ascending: false });
          reports = (data ?? []) as ProgressReport[];
        }
        if (cancelled) return;
        setReports(reports);
        setChildNames(new Map(children.map((c) => [c.id, c.full_name])));
      } catch {
        if (!cancelled) setError("Could not load the reports — please try again in a moment.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (error) {
    return (
      <div className="space-y-6">
        <PageHeader title="Monthly reports" subtitle="" />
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
    <div className="space-y-6">
      <PageHeader
        title="Monthly reports"
        subtitle="Progress reports for your children, newest first."
      />
      {reports.length === 0 ? (
        <EmptyState
          title="No reports yet"
          body="Your teacher writes a short report at the end of each month — it will appear here and arrive by email and WhatsApp."
        />
      ) : (
        <div className="space-y-4">
          {reports.map((r) => {
            const studentName = childNames.get(r.student_id);
            return (
              <Card key={r.id}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-bold text-slate-900">
                      {r.month_label}
                      {studentName ? ` — ${studentName}` : ""}
                    </p>
                    <p className="mt-1 text-sm text-slate-500">
                      Attendance: {r.attended} of {r.total} classes
                    </p>
                  </div>
                  <Badge tone="green">Sent</Badge>
                </div>
                <div className="mt-3 space-y-1.5">
                  {r.progress_lines.map((line, i) => (
                    <p key={i} className="text-sm text-slate-700">
                      <span className="font-semibold text-brand-800">{line.label}:</span>{" "}
                      from {line.from} to {line.to}
                    </p>
                  ))}
                </div>
                {r.note ? (
                  <p className="mt-3 text-sm italic text-slate-500">{r.note}</p>
                ) : null}
                <div className="mt-4">
                  <button
                    type="button"
                    onClick={() => downloadPdf(r.id)}
                    disabled={pdfBusy === r.id}
                    className="inline-block rounded-xl bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
                  >
                    {pdfBusy === r.id ? "Preparing…" : "Download PDF"}
                  </button>
                  {pdfError?.id === r.id ? (
                    <p className="mt-2 text-xs text-red-600">{pdfError.message}</p>
                  ) : null}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
