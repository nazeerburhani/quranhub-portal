// Browser attendance helper — the client-side equivalent of
// POST /api/attendance. One row per class + student + date (upsert).
// Runs through createClientBrowser() under the signed-in user's RLS
// policies ("attendance: teacher of class or admin writes").
import { createClientBrowser } from "./supabase-browser";
import { getSessionUserBrowser } from "./session-browser";
import type { Attendance, AttendanceStatus } from "./types";

const STATUSES: AttendanceStatus[] = ["present", "absent", "late", "excused"];

/**
 * Mark attendance for one class occurrence. Throws with a user-facing
 * message when the class/student does not match or the caller may not
 * mark it. Re-marking the same date updates the earlier mark.
 */
export async function upsertAttendanceBrowser(opts: {
  classId: string;
  studentId: string;
  date: string;
  status: AttendanceStatus;
  minutesAttended?: number | null;
}): Promise<Attendance> {
  const user = await getSessionUserBrowser();
  if (!user) throw new Error("Not signed in");
  if (user.role !== "admin" && user.role !== "teacher") {
    throw new Error("You do not have permission to mark attendance");
  }
  const { classId, studentId, date, status } = opts;
  if (!classId || !studentId || !date || !status) {
    throw new Error("classId, studentId, date and status are required");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("date must be YYYY-MM-DD");
  if (!STATUSES.includes(status)) {
    throw new Error(`status must be one of: ${STATUSES.join(", ")}`);
  }
  const minutesAttended = opts.minutesAttended ?? null;
  if (
    minutesAttended !== undefined &&
    minutesAttended !== null &&
    (!Number.isInteger(minutesAttended) || minutesAttended < 0)
  ) {
    throw new Error("minutesAttended must be a whole number of minutes (0 or more)");
  }

  const supabase = createClientBrowser();
  const { data: cls } = await supabase
    .from("classes")
    .select("id, teacher_id, student_id")
    .eq("id", classId)
    .single();
  if (!cls) throw new Error("Class not found");
  if (user.role === "teacher" && cls.teacher_id !== user.id) {
    throw new Error("You can only mark attendance for your own classes");
  }
  if (cls.student_id !== studentId) {
    throw new Error("That student is not in this class");
  }

  const row = {
    class_id: classId,
    student_id: studentId,
    date,
    status,
    minutes_attended: minutesAttended,
    marked_by: user.id,
  };

  const { data: existing } = await supabase
    .from("attendance")
    .select("id")
    .eq("class_id", classId)
    .eq("student_id", studentId)
    .eq("date", date)
    .maybeSingle();

  if (existing) {
    const { data, error } = await supabase
      .from("attendance")
      .update(row)
      .eq("id", (existing as { id: string }).id)
      .select()
      .single();
    if (error) throw new Error(error.message);
    return data as Attendance;
  }
  const { data, error } = await supabase
    .from("attendance")
    .insert(row)
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as Attendance;
}

/** Attendance rows for one student in one month (YYYY-MM), newest first. */
export async function loadAttendanceForMonthBrowser(
  studentId: string,
  month: string,
): Promise<Attendance[]> {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("month must be YYYY-MM");
  const [y, m] = month.split("-").map(Number);
  const to = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  const supabase = createClientBrowser();
  const { data, error } = await supabase
    .from("attendance")
    .select("*")
    .eq("student_id", studentId)
    .gte("date", `${month}-01`)
    .lt("date", to)
    .order("date", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as Attendance[];
}
