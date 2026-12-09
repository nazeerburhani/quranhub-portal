// Past classes — built ONLY from the attendance + classes + lesson_notes
// tables (no invented history). One row per recorded class occurrence:
// date, class, student, attended/missed, and the lesson note for that
// date when the teacher wrote one.
import Link from "next/link";
import { Badge, Card, EmptyState } from "@/components/ui";
import type { AttendanceStatus } from "@/lib/types";

export interface PastClassRow {
  date: string;
  title: string;
  studentName: string;
  studentId: string;
  classId: string;
  status: AttendanceStatus;
  noteSummary?: string | null;
  noteHomework?: string | null;
  /** Where "that lesson's notes" live for this viewer. */
  notesHref: string;
}

const tone: Record<AttendanceStatus, "green" | "gold" | "red" | "slate"> = {
  present: "green",
  late: "gold",
  absent: "red",
  excused: "slate",
};

const label: Record<AttendanceStatus, string> = {
  present: "Attended",
  late: "Late",
  absent: "Missed",
  excused: "Excused",
};

export default function PastClasses({ rows }: { rows: PastClassRow[] }) {
  if (rows.length === 0) {
    return (
      <EmptyState
        title="No past classes yet"
        body="Once classes happen, each one appears here with its attendance and lesson note."
      />
    );
  }
  return (
    <div className="space-y-3">
      {rows.map((r) => (
        <Card key={`${r.classId}-${r.date}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-semibold text-slate-900">
                {r.title} · {r.studentName}
              </p>
              <p className="mt-0.5 text-sm text-slate-500">{r.date}</p>
              {r.noteSummary ? (
                <p className="mt-1 text-sm text-slate-700">{r.noteSummary}</p>
              ) : null}
              {r.noteHomework ? (
                <p className="mt-0.5 text-sm text-slate-700">
                  <span className="font-semibold text-slate-900">Homework: </span>
                  {r.noteHomework}
                </p>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <Badge tone={tone[r.status]}>{label[r.status]}</Badge>
              <Link
                href={r.notesHref}
                className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Notes
              </Link>
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
}
