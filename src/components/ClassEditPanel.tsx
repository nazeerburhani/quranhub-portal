// Edit / cancel one class (P1 #8). Used on the teacher class detail
// page by the teacher (own classes) and the admin. The PATCH is done
// directly against Supabase (the old /api/teacher/classes/[id] and
// /api/admin/classes/[id] routes are gone in the static build) —
// `patchUrl` is kept as a prop only so pages do not have to change
// their call sites, and only its "/admin/" segment is read, to tell
// the admin path (reassignment allowed) from the teacher path.
// Teacher path: teacher_id / student_id can never change here.
// Switching a class to Google Meet needs a stored link: creating a new
// Meet link needs the Google Calendar secret, which does not exist in
// a static build (see lib/meet.ts) — the panel refuses the switch
// with a plain message instead of silently dropping it. Cancelling a
// Meet class leaves its Calendar event in place (same reason).
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClientBrowser } from "@/lib/supabase-browser";
import { getSessionUserBrowser } from "@/lib/session-browser";
import { parseClassPatch } from "@/lib/class-form";
import type { ClassSession } from "@/lib/types";
import { PrimaryButton, SecondaryButton } from "./ui";

const inputCls =
  "mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export default function ClassEditPanel({
  cls,
  patchUrl,
  onSaved,
  teachers,
  students,
}: {
  cls: ClassSession;
  patchUrl: string;
  /** Called after a successful save — lets a client page reload its list. */
  onSaved?: () => void;
  /** Admin only: when provided, the panel also lets the admin move the
   * class to another teacher / student (reassignment). Teachers never
   * get these props — their PATCH route rejects the fields outright. */
  teachers?: Array<{ id: string; full_name: string }>;
  students?: Array<{ id: string; full_name: string }>;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [title, setTitle] = useState(cls.title);
  const [oneOff, setOneOff] = useState(cls.recurring === false);
  const [dayOfWeek, setDayOfWeek] = useState(String(cls.day_of_week));
  const [classDate, setClassDate] = useState(cls.class_date ?? "");
  const [startTime, setStartTime] = useState(cls.start_time);
  const [duration, setDuration] = useState(String(cls.duration_min));
  const [timezone, setTimezone] = useState(cls.timezone);
  const [teacherId, setTeacherId] = useState(cls.teacher_id);
  const [studentId, setStudentId] = useState(cls.student_id);

  const isCancelled = cls.status === "cancelled";

  async function patch(body: Record<string, unknown>, confirmMsg?: string) {
    if (confirmMsg && !window.confirm(confirmMsg)) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      // The old PATCH /api/{admin,teacher}/classes/[id] logic, run
      // directly against Supabase under the signed-in user's RLS.
      const isAdminPath = patchUrl.includes("/admin/");
      const user = await getSessionUserBrowser();
      if (!user) throw new Error("Not signed in.");
      if (isAdminPath && user.role !== "admin") {
        throw new Error("You do not have permission to do this");
      }
      if (!isAdminPath && user.role !== "teacher" && user.role !== "admin") {
        throw new Error("You do not have permission to do this");
      }
      const supabase = createClientBrowser();
      const { data: existing } = await supabase
        .from("classes")
        .select("*")
        .eq("id", cls.id)
        .maybeSingle();
      if (!existing) throw new Error("Class not found");
      const row = existing as ClassSession;
      if (!isAdminPath && row.teacher_id !== user.id) {
        throw new Error("That class is not yours");
      }

      const parsed = parseClassPatch(body, row);
      if (!parsed.ok) throw new Error(parsed.error);

      // A teacher can never move a class to another teacher or student —
      // only the admin can reassign. Reject outright rather than
      // silently dropping the fields.
      if (!isAdminPath && (body.teacher_id !== undefined || body.student_id !== undefined)) {
        throw new Error("Only the admin can move a class to another teacher or student");
      }

      // Reassignment (admin only): the new teacher must exist and be
      // active; the new student must exist and not be archived.
      if (typeof parsed.data.teacher_id === "string") {
        const { data: t } = await supabase
          .from("teachers")
          .select("id, active")
          .eq("id", parsed.data.teacher_id)
          .maybeSingle();
        if (!t) throw new Error("That teacher does not exist");
        if (!(t as { active?: boolean }).active) {
          throw new Error("That teacher is deactivated");
        }
      }
      if (typeof parsed.data.student_id === "string") {
        const { data: s } = await supabase
          .from("students")
          .select("id, archived")
          .eq("id", parsed.data.student_id)
          .maybeSingle();
        if (!s) throw new Error("That student does not exist");
        if ((s as { archived?: boolean }).archived) {
          throw new Error("That student is archived");
        }
      }

      // Switching to Google Meet: a new link cannot be created in the
      // static build (Google Calendar secret). A class that already has
      // a link keeps it; without one the switch is refused plainly.
      if (parsed.data.video_provider === "meet" && !row.meet_link) {
        throw new Error(
          "Google Meet is not connected in the static build — this class has no stored Meet link, so it cannot be switched to Meet.",
        );
      }

      const { error } = await supabase
        .from("classes")
        .update(parsed.data)
        .eq("id", cls.id);
      if (error) throw new Error(`Could not update the class: ${error.message}`);

      const action =
        parsed.data.status === "cancelled"
          ? isAdminPath
            ? "class_cancelled"
            : "class_cancelled_by_teacher"
          : isAdminPath
            ? "class_updated"
            : "class_updated_by_teacher";
      try {
        await supabase.from("audit_log").insert({
          actor_id: user.id,
          action,
          details: { class_id: cls.id, title: row.title, changes: parsed.data },
        });
      } catch {
        // Audit is a record, not a gate.
      }
      setNotice("Class updated.");
      setEditing(false);
      router.refresh();
      onSaved?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update the class");
    } finally {
      setBusy(false);
    }
  }

  if (isCancelled) {
    return (
      <p className="text-sm text-red-700">
        This class is cancelled — it cannot be joined or edited.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {error ? (
        <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      ) : null}
      {notice ? (
        <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p>
      ) : null}

      {!editing ? (
        <div className="flex flex-wrap gap-2">
          <SecondaryButton onClick={() => setEditing(true)}>Edit class</SecondaryButton>
          <button
            type="button"
            onClick={() =>
              void patch(
                { status: "cancelled" },
                "Cancel this class? The student and parent will no longer see it as scheduled.",
              )
            }
            disabled={busy}
            className="rounded-xl border border-red-300 bg-white px-3 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
          >
            Cancel class
          </button>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void patch({
              title,
              recurring: !oneOff,
              day_of_week: Number(dayOfWeek),
              class_date: oneOff ? classDate : null,
              start_time: startTime,
              duration_min: Number(duration),
              timezone,
              ...(teachers ? { teacher_id: teacherId } : {}),
              ...(students ? { student_id: studentId } : {}),
            });
          }}
          className="grid gap-3 sm:grid-cols-2"
        >
          <div className="sm:col-span-2">
            <label className="text-sm font-medium text-slate-700">Title</label>
            <input required value={title} onChange={(e) => setTitle(e.target.value)} className={inputCls} />
          </div>
          {teachers ? (
            <div>
              <label className="text-sm font-medium text-slate-700">Teacher</label>
              <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)} className={inputCls}>
                {teachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.full_name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {students ? (
            <div>
              <label className="text-sm font-medium text-slate-700">Student</label>
              <select value={studentId} onChange={(e) => setStudentId(e.target.value)} className={inputCls}>
                {students.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <div className="sm:col-span-2">
            <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
              <input
                type="checkbox"
                checked={oneOff}
                onChange={(e) => setOneOff(e.target.checked)}
                className="h-4 w-4"
              />
              One-off class (a single date, not every week)
            </label>
          </div>
          {oneOff ? (
            <div>
              <label className="text-sm font-medium text-slate-700">Date</label>
              <input
                type="date"
                required
                value={classDate}
                onChange={(e) => setClassDate(e.target.value)}
                className={inputCls}
              />
            </div>
          ) : (
            <div>
              <label className="text-sm font-medium text-slate-700">Day of week</label>
              <select value={dayOfWeek} onChange={(e) => setDayOfWeek(e.target.value)} className={inputCls}>
                {DAYS.map((d, i) => (
                  <option key={d} value={i}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="text-sm font-medium text-slate-700">Start time (24-hour)</label>
            <input
              type="time"
              required
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label className="text-sm font-medium text-slate-700">Duration (minutes)</label>
            <input
              type="number"
              min={10}
              max={180}
              required
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label className="text-sm font-medium text-slate-700">Timezone</label>
            <input
              required
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className={inputCls}
            />
          </div>
          <div className="flex gap-2 sm:col-span-2">
            <PrimaryButton type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save changes"}
            </PrimaryButton>
            <SecondaryButton type="button" onClick={() => setEditing(false)}>
              Close
            </SecondaryButton>
          </div>
        </form>
      )}
    </div>
  );
}
