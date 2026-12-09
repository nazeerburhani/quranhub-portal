// Monthly report generator form (v4 format, LOCKED — spec §8).
// Teacher picks a student, a month, from→to progress lines, and attendance
// (prefilled from attendance records, editable). Submit creates a DRAFT
// directly in Supabase, then shows a preview with Download PDF + Send
// buttons (the old /api/reports routes are gone in the static build).
// NO charts, NO graphs, NO percentages — from→to lines and "X of Y classes" only.
//
// SEND, honest limit: marking the report "sent" and building the
// one-tap WhatsApp link work in the browser; SENDING THE EMAIL does
// not — there is no SMTP server in a static build. The Send button
// marks the report sent, shows the WhatsApp link, and says plainly
// that the email was not sent.
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { createClientBrowser } from "@/lib/supabase-browser";
import { getSessionUserBrowser, canSeeStudentBrowser } from "@/lib/session-browser";
import { loadAttendanceForMonthBrowser } from "@/lib/attendance-browser";
import { downloadReportPdf } from "@/lib/report-pdf";
import { reportWhatsAppMessage, waLink } from "@/lib/wa";
import { PrimaryButton, SecondaryButton } from "@/components/ui";
import type { ProgressLine, ProgressReport } from "@/lib/types";

export const REPORT_LABELS = ["Noorani Qaida", "Quran Reading", "Memorisation"] as const;

function currentMonthKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function monthLabelFor(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

interface LineDraft {
  label: string;
  from: string;
  to: string;
}

const EMPTY_LINE: LineDraft = { label: "Noorani Qaida", from: "", to: "" };

/** Download PDF + Send (WhatsApp link) actions for one report. */
export function ReportActions({ reportId, status }: { reportId: string; status: string }) {
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    email: { sent: boolean; reason?: string };
    whatsappLink: string | null;
    whatsappNote: string;
  } | null>(null);

  async function onDownload() {
    setDownloading(true);
    setError(null);
    try {
      await downloadReportPdf(reportId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not download the PDF.");
    } finally {
      setDownloading(false);
    }
  }

  async function onSend() {
    setBusy(true);
    setError(null);
    try {
      // The old POST /api/reports/[id] { action: "send" } — email via
      // Zoho SMTP + WhatsApp link. In the static build there is no SMTP
      // server, so the email step cannot run: the report is marked sent
      // and the WhatsApp link is built; the email result says so plainly.
      const user = await getSessionUserBrowser();
      if (!user) throw new Error("Not signed in.");
      if (user.role !== "admin" && user.role !== "teacher") {
        throw new Error("You do not have permission to send reports.");
      }
      const supabase = createClientBrowser();
      const { data: report } = await supabase
        .from("progress_reports")
        .select("*")
        .eq("id", reportId)
        .single();
      if (!report) throw new Error("Report not found");
      const r = report as ProgressReport;
      if (user.role === "teacher" && r.teacher_id !== user.id) {
        throw new Error("You do not have permission to see this report");
      }
      const { data: student } = await supabase
        .from("students")
        .select("*")
        .eq("id", r.student_id)
        .single();
      if (!student) throw new Error("Student not found");
      interface ParentContact {
        id: string;
        full_name: string;
        email: string | null;
        phone: string | null;
      }
      let parent: ParentContact | null = null;
      const { data: parentProfile } = await supabase
        .from("profiles")
        .select("id, full_name, email, phone")
        .eq("id", student.parent_id)
        .single();
      if (parentProfile) parent = parentProfile as ParentContact;

      const sentVia: string[] = [];
      const email = {
        sent: false,
        reason: parent?.email
          ? "Email sending is not available in the static build (no mail server) — send the report on WhatsApp instead."
          : "No parent email on file",
      };

      // One-tap WhatsApp link (free wa.me route) — the teacher taps it to send.
      // The PDF link points at the report on the portal (the parent opens
      // it and downloads the PDF there); the old /api/reports/[id]/pdf
      // URL is gone in the static build.
      let whatsappLink: string | null = null;
      if (parent?.phone) {
        whatsappLink = waLink(
          parent.phone,
          reportWhatsAppMessage({
            studentName: student.full_name,
            monthLabel: r.month_label,
            reportUrl: `${window.location.origin}/parent/reports`,
          }),
        );
        sentVia.push("whatsapp");
      }

      const { error: updateError } = await supabase
        .from("progress_reports")
        .update({
          status: "sent",
          sent_at: new Date().toISOString(),
          sent_via: sentVia,
        })
        .eq("id", reportId);
      if (updateError) throw new Error(updateError.message);

      try {
        await supabase.from("audit_log").insert({
          actor_id: user.id,
          action: "report_sent",
          details: {
            report_id: reportId,
            student_id: r.student_id,
            month: r.month,
            sent_via: sentVia,
          },
        });
      } catch {
        // Audit is a record, not a gate.
      }

      setResult({
        email,
        whatsappLink,
        whatsappNote: whatsappLink
          ? "Tap the WhatsApp link to send the report to the parent."
          : "No parent phone number on file — WhatsApp link not available.",
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send the report. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void onDownload()}
          disabled={downloading}
          className="rounded-xl bg-brand-700 px-4 py-2 font-semibold text-white hover:bg-brand-800 disabled:opacity-60"
        >
          {downloading ? "Preparing…" : "Download PDF"}
        </button>
        <SecondaryButton onClick={onSend} disabled={busy}>
          {busy ? "Sending…" : status === "sent" ? "Send again" : "Send to parent"}
        </SecondaryButton>
      </div>
      {error ? (
        <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      ) : null}
      {result ? (
        <div className="space-y-2 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <p className="font-semibold">Report sent.</p>
          <p>
            {result.email.sent
              ? "Email sent to the parent from info@quranhub.online."
              : `Email not sent — ${result.email.reason ?? "no parent email on file"}.`}
          </p>
          {result.whatsappLink ? (
            <p>
              <a
                href={result.whatsappLink}
                target="_blank"
                rel="noreferrer"
                className="font-semibold text-brand-700 underline"
              >
                Send on WhatsApp (one tap)
              </a>{" "}
              — opens WhatsApp with the report link prefilled.
            </p>
          ) : (
            <p>{result.whatsappNote}</p>
          )}
        </div>
      ) : null}
    </div>
  );
}

export default function ReportForm({
  students,
  initialStudentId,
}: {
  students: { id: string; full_name: string }[];
  initialStudentId?: string;
}) {
  const [studentId, setStudentId] = useState(initialStudentId ?? students[0]?.id ?? "");
  const [month, setMonth] = useState(currentMonthKey());
  const [lines, setLines] = useState<LineDraft[]>([{ ...EMPTY_LINE }]);
  const [attended, setAttended] = useState("");
  const [total, setTotal] = useState("");
  const [note, setNote] = useState("");
  const [prefillNote, setPrefillNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<ProgressReport | null>(null);

  // Prefill attendance from the attendance records for this student + month.
  // Present + late count as attended; every recorded class counts in the total.
  // The teacher can correct both numbers before submitting.
  useEffect(() => {
    if (!studentId || !month) return;
    let cancelled = false;
    (async () => {
      try {
        const rows = await loadAttendanceForMonthBrowser(studentId, month);
        if (cancelled) return;
        const att = rows.filter((r) => r.status === "present" || r.status === "late").length;
        setAttended(String(att));
        setTotal(String(rows.length));
        setPrefillNote(
          rows.length > 0
            ? `Prefilled from attendance records: ${att} of ${rows.length} classes. You can correct it below.`
            : "No attendance recorded for this month yet — enter the numbers by hand.",
        );
      } catch {
        if (!cancelled) setPrefillNote("Could not load attendance records — enter the numbers by hand.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [studentId, month]);

  function updateLine(i: number, patch: Partial<LineDraft>) {
    setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  }

  function validate(): string | null {
    if (!studentId) return "Choose a student.";
    if (!/^\d{4}-\d{2}$/.test(month)) return "Choose a month.";
    if (lines.length === 0) return "Add at least one progress line.";
    for (const l of lines) {
      if (!l.from.trim() || !l.to.trim()) {
        return "Every progress line needs a from and a to value.";
      }
    }
    const a = Number(attended);
    const t = Number(total);
    if (!Number.isInteger(a) || a < 0) return "Attended must be a whole number (0 or more).";
    if (!Number.isInteger(t) || t < 0) return "Total classes must be a whole number (0 or more).";
    if (a > t) return "Attended classes cannot be more than total classes.";
    return null;
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    const progressLines: ProgressLine[] = lines.map((l) => ({
      label: l.label,
      from: l.from.trim(),
      to: l.to.trim(),
    }));
    try {
      // The old POST /api/reports — direct Supabase insert under the
      // signed-in user's RLS ("progress_reports: teacher or admin writes").
      const user = await getSessionUserBrowser();
      if (!user) throw new Error("Not signed in.");
      if (user.role !== "admin" && user.role !== "teacher") {
        throw new Error("You do not have permission to create reports.");
      }
      const supabase = createClientBrowser();
      const { data: student } = await supabase
        .from("students")
        .select("id, parent_id")
        .eq("id", studentId)
        .single();
      if (!student) throw new Error("Student not found");
      if (
        !(await canSeeStudentBrowser(
          user,
          student as { id: string; parent_id: string },
        ))
      ) {
        throw new Error("You can only write reports for your own students");
      }
      const { data, error } = await supabase
        .from("progress_reports")
        .insert({
          student_id: studentId,
          teacher_id: user.id,
          month,
          month_label: monthLabelFor(month),
          progress_lines: progressLines,
          attended: Number(attended),
          total: Number(total),
          note: note.trim() || null,
          status: "draft",
          sent_via: [],
        })
        .select()
        .single();
      if (error || !data) throw new Error(error?.message ?? "Could not create the report.");
      setCreated(data as ProgressReport);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create the report. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const inputCls =
    "mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100";
  const studentName =
    students.find((s) => s.id === studentId)?.full_name ?? "this student";

  if (created) {
    return (
      <div className="space-y-5">
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-5">
          <p className="text-sm font-semibold text-emerald-800">Draft created — preview (v4 format)</p>
          <h2 className="mt-2 text-center text-xl font-bold text-brand-800">
            Monthly Progress Report
          </h2>
          <div className="mt-3 space-y-1 text-sm text-slate-700">
            <p><span className="text-slate-500">Student:</span> <strong>{studentName}</strong></p>
            <p><span className="text-slate-500">Month:</span> <strong>{created.month_label}</strong></p>
          </div>
          <div className="mt-4 space-y-2">
            {created.progress_lines.map((l, i) => (
              <div key={i} className="rounded-xl bg-emerald-100/70 px-4 py-2.5">
                <p className="text-sm font-semibold text-brand-800">{l.label}</p>
                <p className="text-sm text-slate-800">from {l.from} to {l.to}</p>
              </div>
            ))}
          </div>
          <p className="mt-3 font-semibold text-slate-900">
            Attendance: {created.attended} of {created.total} classes
          </p>
          {created.note ? <p className="mt-2 text-sm text-slate-600">{created.note}</p> : null}
          <p className="mt-4 border-t border-emerald-200 pt-3 text-center text-xs font-semibold text-brand-800">
            WhatsApp +1 917 722 5120 · quranhub.online · info@quranhub.online
          </p>
        </div>
        <ReportActions reportId={created.id} status={created.status} />
        <div>
          <Link href="/teacher/reports" className="text-sm font-semibold text-brand-700 underline">
            Back to my reports
          </Link>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="rep-student" className="text-sm font-medium text-slate-700">
            Student
          </label>
          <select
            id="rep-student"
            value={studentId}
            onChange={(e) => setStudentId(e.target.value)}
            className={inputCls}
          >
            {students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.full_name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="rep-month" className="text-sm font-medium text-slate-700">
            Month
          </label>
          <input
            id="rep-month"
            type="month"
            required
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className={inputCls}
          />
          <p className="mt-1 text-xs text-slate-400">{monthLabelFor(month)}</p>
        </div>
      </div>

      <div>
        <p className="text-sm font-medium text-slate-700">Progress this month</p>
        <p className="text-xs text-slate-500">
          One from→to line per subject — the same lines that appear on the PDF.
        </p>
        <div className="mt-2 space-y-3">
          {lines.map((line, i) => (
            <div key={i} className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
              <div className="min-w-40 flex-1">
                <label htmlFor={`line-label-${i}`} className="text-xs font-medium text-slate-500">Subject</label>
                <select
                  id={`line-label-${i}`}
                  value={line.label}
                  onChange={(e) => updateLine(i, { label: e.target.value })}
                  className={inputCls}
                >
                  {REPORT_LABELS.map((l) => (
                    <option key={l} value={l}>{l}</option>
                  ))}
                </select>
              </div>
              <div className="min-w-32 flex-1">
                <label htmlFor={`line-from-${i}`} className="text-xs font-medium text-slate-500">From</label>
                <input
                  id={`line-from-${i}`}
                  value={line.from}
                  onChange={(e) => updateLine(i, { from: e.target.value })}
                  placeholder={line.label === "Memorisation" ? "Surah Al-Ikhlas" : line.label === "Quran Reading" ? "page 35" : "Lesson 1"}
                  className={inputCls}
                />
              </div>
              <div className="min-w-32 flex-1">
                <label htmlFor={`line-to-${i}`} className="text-xs font-medium text-slate-500">To</label>
                <input
                  id={`line-to-${i}`}
                  value={line.to}
                  onChange={(e) => updateLine(i, { to: e.target.value })}
                  placeholder={line.label === "Memorisation" ? "4 lines" : line.label === "Quran Reading" ? "page 45" : "Lesson 3"}
                  className={inputCls}
                />
              </div>
              {lines.length > 1 ? (
                <button
                  type="button"
                  onClick={() => setLines((prev) => prev.filter((_, idx) => idx !== i))}
                  className="rounded-xl border border-red-200 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50"
                >
                  Remove
                </button>
              ) : null}
            </div>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setLines((prev) => [...prev, { ...EMPTY_LINE }])}
          className="mt-2 rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          + Add another progress line
        </button>
      </div>

      <div>
        <p className="text-sm font-medium text-slate-700">Attendance</p>
        {prefillNote ? <p className="mt-1 text-xs text-slate-500">{prefillNote}</p> : null}
        <div className="mt-2 grid max-w-md grid-cols-2 gap-3">
          <div>
            <label htmlFor="rep-attended" className="text-sm font-medium text-slate-700">Attended</label>
            <input
              id="rep-attended"
              type="number"
              min={0}
              required
              value={attended}
              onChange={(e) => setAttended(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor="rep-total" className="text-sm font-medium text-slate-700">Total classes</label>
            <input
              id="rep-total"
              type="number"
              min={0}
              required
              value={total}
              onChange={(e) => setTotal(e.target.value)}
              className={inputCls}
            />
          </div>
        </div>
        <p className="mt-1 text-xs text-slate-400">
          Shown on the report as “{attended === "" ? "X" : attended} of {total === "" ? "Y" : total} classes”.
        </p>
      </div>

      <div>
        <label htmlFor="rep-note" className="text-sm font-medium text-slate-700">
          Short note for the parent (optional)
        </label>
        <textarea
          id="rep-note"
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. MashaAllah, steady progress this month — keep up the daily revision."
          className={inputCls}
        />
      </div>

      {error ? (
        <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      ) : null}
      <PrimaryButton type="submit" disabled={busy || students.length === 0}>
        {busy ? "Creating…" : "Create draft report"}
      </PrimaryButton>
      {students.length === 0 ? (
        <p className="text-sm text-slate-500">You have no students assigned yet — ask the admin to assign a class.</p>
      ) : null}
    </form>
  );
}
