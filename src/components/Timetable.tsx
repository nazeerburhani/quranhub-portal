import Link from "next/link";
import { Badge } from "./ui";

// Weekly timetable grid (Sun–Sat columns) shared by the parent pages.
// The classroom lives at /classroom?id=<id> (static build) — Join links point there.

export interface TimetableClass {
  id: string;
  title: string;
  day_of_week: number; // 0 = Sunday … 6 = Saturday
  start_time: string; // "HH:MM"
  duration_min: number;
  teacherName: string | null;
  studentName: string | null;
}

export const DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

function parseTime(startTime: string): { h: number; m: number } {
  const [h, m] = startTime.split(":").map((n) => Number(n));
  return { h: h || 0, m: m || 0 };
}

export function formatTime(startTime: string): string {
  const { h, m } = parseTime(startTime);
  const ampm = h >= 12 ? "PM" : "AM";
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, "0")} ${ampm}`;
}

export function endTime(startTime: string, durationMin: number): string {
  const { h, m } = parseTime(startTime);
  const total = h * 60 + m + durationMin;
  const eh = Math.floor(total / 60) % 24;
  const em = total % 60;
  return formatTime(
    `${String(eh).padStart(2, "0")}:${String(em).padStart(2, "0")}`,
  );
}

/** Next occurrence of this weekly slot that has not fully ended yet. */
export function currentOrNextOccurrence(
  dayOfWeek: number,
  startTime: string,
  durationMin: number,
): Date {
  const now = new Date();
  const { h, m } = parseTime(startTime);
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  const diff = (dayOfWeek - now.getDay() + 7) % 7;
  d.setDate(now.getDate() + diff);
  if (diff === 0 && d.getTime() + durationMin * 60000 < now.getTime()) {
    d.setDate(d.getDate() + 7);
  }
  return d;
}

export function minutesUntilStart(
  cls: Pick<TimetableClass, "day_of_week" | "start_time" | "duration_min">,
): number {
  return Math.round(
    (currentOrNextOccurrence(cls.day_of_week, cls.start_time, cls.duration_min).getTime() -
      Date.now()) /
      60000,
  );
}

/** Join opens 15 minutes before the class starts and stays open while it is live. */
export function isJoinable(
  cls: Pick<TimetableClass, "day_of_week" | "start_time" | "duration_min">,
): boolean {
  const mins = minutesUntilStart(cls);
  return mins <= 15 && mins >= -cls.duration_min;
}

function ClassCard({
  cls,
  showStudent,
}: {
  cls: TimetableClass;
  showStudent: boolean;
}) {
  const joinable = isJoinable(cls);
  return (
    <div className="rounded-xl border border-emerald-100 bg-emerald-50/50 p-3">
      <p className="text-sm font-bold text-slate-800">{cls.title}</p>
      <p className="mt-0.5 text-xs text-slate-500">
        {formatTime(cls.start_time)} – {endTime(cls.start_time, cls.duration_min)}
      </p>
      {cls.teacherName ? (
        <p className="mt-1 text-xs text-slate-600">Teacher: {cls.teacherName}</p>
      ) : null}
      {showStudent && cls.studentName ? (
        <p className="text-xs text-slate-600">Student: {cls.studentName}</p>
      ) : null}
      {joinable ? (
        <Link
          href={`/classroom?id=${cls.id}`}
          className="mt-2 inline-block rounded-lg bg-brand-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-800"
        >
          Join class
        </Link>
      ) : (
        <p className="mt-2 text-xs text-slate-400">
          Join opens 15 minutes before the class.
        </p>
      )}
    </div>
  );
}

export default function Timetable({
  classes,
  showStudent = true,
}: {
  classes: TimetableClass[];
  showStudent?: boolean;
}) {
  const today = new Date().getDay();
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-7">
      {DAY_NAMES.map((name, day) => {
        const dayClasses = classes
          .filter((c) => c.day_of_week === day)
          .sort((a, b) => a.start_time.localeCompare(b.start_time));
        const isToday = day === today;
        return (
          <div
            key={day}
            className={`rounded-2xl border p-3 ${
              isToday
                ? "border-gold-300 bg-gold-50"
                : "border-emerald-100 bg-white"
            }`}
          >
            <div className="mb-2 flex items-center justify-between gap-1">
              <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                {name}
              </p>
              {isToday ? <Badge tone="gold">Today</Badge> : null}
            </div>
            {dayClasses.length === 0 ? (
              <p className="py-2 text-xs text-slate-400">No class</p>
            ) : (
              <div className="space-y-2">
                {dayClasses.map((c) => (
                  <ClassCard key={c.id} cls={c} showStudent={showStudent} />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
