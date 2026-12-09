// Shared class-form validation for the admin and teacher class routes
// (P0 #2 + P1 #8). One-off classes (P1 #8): recurring=false with a
// class_date — day_of_week is derived from the date server-side (the
// column stays NOT NULL).
export interface ParsedClassForm {
  teacherId: string;
  studentId: string;
  title: string;
  dayOfWeek: number;
  startTime: string;
  durationMin: number;
  timezone: string;
  recurring: boolean;
  classDate: string | null;
  /**
   * "meet" = this class runs on Google Meet (the route creates the Meet
   * link at booking time — lib/meet.ts). null = automatic routing
   * (P2P first, then Google Meet).
   */
  videoProvider: "meet" | null;
}

export function parseClassForm(body: {
  teacher_id?: unknown;
  student_id?: unknown;
  title?: unknown;
  day_of_week?: unknown;
  start_time?: unknown;
  duration_min?: unknown;
  timezone?: unknown;
  recurring?: unknown;
  class_date?: unknown;
  video_provider?: unknown;
}): { ok: true; data: ParsedClassForm } | { ok: false; error: string } {
  const teacherId = typeof body.teacher_id === "string" ? body.teacher_id.trim() : "";
  const studentId = typeof body.student_id === "string" ? body.student_id.trim() : "";
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const startTime = typeof body.start_time === "string" ? body.start_time.trim() : "";
  const durationMin = Number(body.duration_min);
  const timezone =
    (typeof body.timezone === "string" ? body.timezone.trim() : "") || "Asia/Karachi";
  const recurring = body.recurring !== false && body.recurring !== "false";
  const classDate =
    typeof body.class_date === "string" && body.class_date.trim()
      ? body.class_date.trim()
      : null;
  // Only "meet" is a bookable choice; anything else means automatic routing.
  const videoProvider = body.video_provider === "meet" ? ("meet" as const) : null;

  if (!teacherId) return { ok: false, error: "Choose a teacher" };
  if (!studentId) return { ok: false, error: "Choose a student" };
  if (!title) return { ok: false, error: "Class title is required" };
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)) {
    return { ok: false, error: "Start time must be HH:MM (24-hour)" };
  }
  if (!Number.isInteger(durationMin) || durationMin < 10 || durationMin > 180) {
    return { ok: false, error: "Duration must be between 10 and 180 minutes" };
  }

  let dayOfWeek = Number(body.day_of_week);
  if (!recurring) {
    if (!classDate || !/^\d{4}-\d{2}-\d{2}$/.test(classDate)) {
      return { ok: false, error: "A one-off class needs a date (YYYY-MM-DD)" };
    }
    const d = new Date(`${classDate}T12:00:00Z`);
    if (Number.isNaN(d.getTime())) {
      return { ok: false, error: "That date is not valid" };
    }
    dayOfWeek = d.getUTCDay();
  } else if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) {
    return { ok: false, error: "Day of week must be 0 (Sunday) to 6 (Saturday)" };
  }

  return {
    ok: true,
    data: {
      teacherId,
      studentId,
      title,
      dayOfWeek,
      startTime,
      durationMin,
      timezone,
      recurring,
      classDate: recurring ? null : classDate,
      videoProvider,
    },
  };
}

/** Validate a partial class update (P1 #8 edit). Only the fields present
 * in the body are validated and returned. */
export function parseClassPatch(
  body: Record<string, unknown>,
  existing: { day_of_week: number; class_date?: string | null; recurring?: boolean },
): { ok: true; data: Record<string, unknown> } | { ok: false; error: string } {
  const update: Record<string, unknown> = {};
  if (body.title !== undefined) {
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title) return { ok: false, error: "Class title is required" };
    update.title = title;
  }
  if (body.start_time !== undefined) {
    const startTime = typeof body.start_time === "string" ? body.start_time.trim() : "";
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)) {
      return { ok: false, error: "Start time must be HH:MM (24-hour)" };
    }
    update.start_time = startTime;
  }
  if (body.duration_min !== undefined) {
    const durationMin = Number(body.duration_min);
    if (!Number.isInteger(durationMin) || durationMin < 10 || durationMin > 180) {
      return { ok: false, error: "Duration must be between 10 and 180 minutes" };
    }
    update.duration_min = durationMin;
  }
  if (body.timezone !== undefined) {
    const timezone = typeof body.timezone === "string" ? body.timezone.trim() : "";
    if (!timezone) return { ok: false, error: "Timezone is required" };
    update.timezone = timezone;
  }
  if (body.status !== undefined) {
    const status = typeof body.status === "string" ? body.status : "";
    if (!["scheduled", "live", "completed", "missed", "cancelled"].includes(status)) {
      return { ok: false, error: "That class status is not valid" };
    }
    update.status = status;
  }
  // Video provider switch. Only "meet" (or null = automatic routing) is
  // accepted from the form; the route creates the Meet link when a class
  // is switched to "meet" without one (ensureMeetLinkForClass).
  if (body.video_provider !== undefined) {
    if (body.video_provider === "meet") {
      update.video_provider = "meet";
    } else if (
      body.video_provider === null ||
      body.video_provider === "auto" ||
      body.video_provider === ""
    ) {
      update.video_provider = null;
    } else {
      return { ok: false, error: "That video provider is not valid" };
    }
  }
  // One-off ↔ recurring switch.
  if (body.recurring !== undefined) {
    const recurring = body.recurring !== false && body.recurring !== "false";
    update.recurring = recurring;
    if (!recurring) {
      const classDate =
        typeof body.class_date === "string" && body.class_date.trim()
          ? body.class_date.trim()
          : existing.class_date ?? null;
      if (!classDate || !/^\d{4}-\d{2}-\d{2}$/.test(classDate)) {
        return { ok: false, error: "A one-off class needs a date (YYYY-MM-DD)" };
      }
      const d = new Date(`${classDate}T12:00:00Z`);
      if (Number.isNaN(d.getTime())) return { ok: false, error: "That date is not valid" };
      update.class_date = classDate;
      update.day_of_week = d.getUTCDay();
    } else {
      update.class_date = null;
      if (body.day_of_week !== undefined) {
        const dayOfWeek = Number(body.day_of_week);
        if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) {
          return { ok: false, error: "Day of week must be 0 (Sunday) to 6 (Saturday)" };
        }
        update.day_of_week = dayOfWeek;
      }
    }
  } else if (body.day_of_week !== undefined) {
    const dayOfWeek = Number(body.day_of_week);
    if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) {
      return { ok: false, error: "Day of week must be 0 (Sunday) to 6 (Saturday)" };
    }
    update.day_of_week = dayOfWeek;
  }
  if (body.class_date !== undefined && update.recurring === undefined) {
    const classDate = typeof body.class_date === "string" ? body.class_date.trim() : "";
    if (classDate && !/^\d{4}-\d{2}-\d{2}$/.test(classDate)) {
      return { ok: false, error: "Date must be YYYY-MM-DD" };
    }
    update.class_date = classDate || null;
    if (classDate) {
      const d = new Date(`${classDate}T12:00:00Z`);
      if (!Number.isNaN(d.getTime())) update.day_of_week = d.getUTCDay();
    }
  }
  // Reassignment (admin only — the teacher PATCH route rejects these
  // fields outright). The admin route validates that the teacher exists
  // and is active and that the student exists and is not archived.
  if (body.teacher_id !== undefined) {
    const teacherId = typeof body.teacher_id === "string" ? body.teacher_id.trim() : "";
    if (!teacherId) return { ok: false, error: "Choose a teacher" };
    update.teacher_id = teacherId;
  }
  if (body.student_id !== undefined) {
    const studentId = typeof body.student_id === "string" ? body.student_id.trim() : "";
    if (!studentId) return { ok: false, error: "Choose a student" };
    update.student_id = studentId;
  }
  if (Object.keys(update).length === 0) {
    return { ok: false, error: "Nothing to update" };
  }
  return { ok: true, data: update };
}
