"use client";

import { useState } from "react";
import Link from "next/link";
import { downloadReportPdf } from "@/lib/report-pdf";
import { Badge, Card } from "./ui";
import type { LessonProgress, ProgressReport, Student } from "@/lib/types";

// One card per child on the parent home page: plan, current lesson/page/
// memorisation, attendance "X of Y", and the latest monthly report.
export default function ProgressCard({
  student,
  progress,
  attended,
  total,
  latestReport,
}: {
  student: Student;
  progress: LessonProgress[];
  attended: number;
  total: number;
  latestReport: ProgressReport | null;
}) {
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);

  async function onDownloadPdf() {
    if (!latestReport) return;
    setPdfBusy(true);
    setPdfError(null);
    try {
      // Rendered in the browser (lib/report-pdf.ts) — the old
      // /api/reports/[id]/pdf route is gone in the static build.
      await downloadReportPdf(latestReport);
    } catch (e) {
      setPdfError(e instanceof Error ? e.message : "Could not download the PDF.");
    } finally {
      setPdfBusy(false);
    }
  }
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-slate-900">{student.full_name}</h2>
          <p className="text-sm text-slate-500">
            {student.age != null ? `Age ${student.age}` : "Age not set"}
            {student.plan ? ` · ${student.plan} plan` : ""}
          </p>
        </div>
        <Badge tone="green">
          Attendance: {attended} of {total}
        </Badge>
      </div>

      <div className="mt-4 space-y-2">
        {progress.length === 0 ? (
          <p className="text-sm text-slate-500">
            No progress recorded yet — your teacher will update this after each
            class.
          </p>
        ) : (
          progress.map((p) => (
            <div key={p.id} className="rounded-xl bg-emerald-50 px-3 py-2">
              <p className="text-xs font-bold uppercase tracking-wide text-brand-800">
                {p.subject}
              </p>
              <p className="text-sm text-slate-700">
                {[
                  p.current_lesson,
                  p.current_page != null ? `Page ${p.current_page}` : null,
                  p.memorisation,
                ]
                  .filter(Boolean)
                  .join(" · ") || "In progress"}
              </p>
            </div>
          ))
        )}
      </div>

      <div className="mt-4 border-t border-emerald-100 pt-3">
        {latestReport ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-slate-600">
              Latest report:{" "}
              <span className="font-semibold text-slate-800">
                {latestReport.month_label}
              </span>{" "}
              — {latestReport.attended} of {latestReport.total} classes
            </p>
            <button
              type="button"
              onClick={() => void onDownloadPdf()}
              disabled={pdfBusy}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              {pdfBusy ? "Preparing…" : "Download PDF"}
            </button>
          </div>
        ) : (
          <p className="text-sm text-slate-500">
            No monthly report yet — the first report arrives at the end of the
            month.
          </p>
        )}
        {pdfError ? (
          <p className="mt-2 text-xs text-red-700">{pdfError}</p>
        ) : null}
        <Link
          href="/parent/reports"
          className="mt-2 inline-block text-sm font-semibold text-brand-700 hover:underline"
        >
          View all reports →
        </Link>
      </div>
    </Card>
  );
}
