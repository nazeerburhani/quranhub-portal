// Mark attendance for one class occurrence — direct Supabase upsert
// (lib/attendance-browser.ts; the old POST /api/attendance route is
// gone in the static build).
// Teacher (own class only) or admin. One row per class + student + date;
// re-marking the same date updates the earlier mark.
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { upsertAttendanceBrowser } from "@/lib/attendance-browser";
import { PrimaryButton } from "@/components/ui";
import type { AttendanceStatus } from "@/lib/types";

const STATUSES: { value: AttendanceStatus; label: string }[] = [
  { value: "present", label: "Present" },
  { value: "late", label: "Late" },
  { value: "absent", label: "Absent" },
  { value: "excused", label: "Excused" },
];

export default function AttendanceForm({
  classId,
  studentId,
}: {
  classId: string;
  studentId: string;
}) {
  const router = useRouter();
  const today = new Date().toISOString().slice(0, 10);
  const [date, setDate] = useState(today);
  const [status, setStatus] = useState<AttendanceStatus>("present");
  const [minutes, setMinutes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await upsertAttendanceBrowser({
        classId,
        studentId,
        date,
        status,
        minutesAttended: minutes === "" ? null : Number(minutes),
      });
      setSaved(true);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save attendance. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const inputCls =
    "mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100";

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor="att-date" className="text-sm font-medium text-slate-700">
            Date
          </label>
          <input
            id="att-date"
            type="date"
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className={inputCls}
          />
        </div>
        <div>
          <label htmlFor="att-status" className="text-sm font-medium text-slate-700">
            Status
          </label>
          <select
            id="att-status"
            value={status}
            onChange={(e) => setStatus(e.target.value as AttendanceStatus)}
            className={inputCls}
          >
            {STATUSES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="att-minutes" className="text-sm font-medium text-slate-700">
            Minutes attended
          </label>
          <input
            id="att-minutes"
            type="number"
            min={0}
            max={180}
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            placeholder="e.g. 30"
            className={inputCls}
          />
        </div>
      </div>
      {error ? (
        <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      ) : null}
      {saved ? (
        <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
          Attendance saved.
        </p>
      ) : null}
      <PrimaryButton type="submit" disabled={busy}>
        {busy ? "Saving…" : "Save attendance"}
      </PrimaryButton>
    </form>
  );
}
