// Live-class helpers — shared by /api/live, /api/alerts/missed and the
// LiveScreen component. (Moved out of app/api/live/route.ts: route files may
// not export helpers, only handlers.)
import type { ClassSession } from "./types";

export type LiveClassStatus = "live" | "upcoming" | "completed" | "missed" | "cancelled";

export interface LiveClass {
  id: string;
  title: string;
  teacher_id: string;
  teacher_name: string | null;
  student_id: string;
  student_name: string | null;
  parent_id: string | null;
  day_of_week: number;
  start_time: string;
  duration_min: number;
  timezone: string;
  date: string; // YYYY-MM-DD in the class timezone
  start_iso: string;
  end_iso: string;
  status: LiveClassStatus;
}

/** Today's date (YYYY-MM-DD) and weekday in a given IANA timezone. */
export function tzToday(tz: string, now: Date): { date: string; dow: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const date = `${get("year")}-${get("month")}-${get("day")}`;
  const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
  return { date, dow };
}

/** A wall-clock date + HH:MM in `tz`, converted to an absolute Date. */
export function zonedToUtc(date: string, time: string, tz: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  let guess = Date.UTC(y, m - 1, d, hh, mm);
  for (let i = 0; i < 3; i++) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour12: false,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(new Date(guess));
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    const asUtc = Date.UTC(
      get("year"),
      get("month") - 1,
      get("day"),
      get("hour") % 24,
      get("minute"),
      get("second"),
    );
    const diff = asUtc - guess;
    if (diff === 0) break;
    guess -= diff;
  }
  return new Date(guess);
}

export function computeStatus(
  cls: Pick<ClassSession, "status" | "start_time" | "duration_min" | "timezone">,
  attended: boolean,
  now: Date,
): { status: LiveClassStatus; date: string; start: Date; end: Date } {
  const tz = cls.timezone || "Asia/Karachi";
  const { date } = tzToday(tz, now);
  const start = zonedToUtc(date, cls.start_time, tz);
  const end = new Date(start.getTime() + cls.duration_min * 60_000);
  let status: LiveClassStatus;
  if (cls.status === "cancelled") status = "cancelled";
  else if (attended || cls.status === "completed") status = "completed";
  else if (now >= start && now <= end) status = "live";
  else if (now > end) status = "missed";
  else status = "upcoming";
  return { status, date, start, end };
}
