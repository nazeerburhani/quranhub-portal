// Shared types for the QuranHub Portal.
// Every API route and page uses these — do not change shapes without updating
// the routes and components that consume them.

export type Role = "admin" | "teacher" | "parent";

export type ClassStatus = "scheduled" | "live" | "completed" | "missed" | "cancelled";
export type AttendanceStatus = "present" | "absent" | "late" | "excused";
export type ReportStatus = "draft" | "sent";
export type PresenceStatus = "online" | "offline" | "in_class" | "busy";

export interface Profile {
  id: string; // == auth.users.id
  role: Role;
  full_name: string;
  email: string;
  phone: string | null;
  avatar_url: string | null;
  created_at: string;
}

export interface Teacher {
  id: string; // == profiles.id
  subjects: string[]; // e.g. ["Noorani Qaida", "Tajweed", "Hifz"]
  bio: string | null;
  ijazah: boolean;
  active: boolean;
  created_at: string;
  profile?: Profile;
}

export interface Student {
  id: string; // uuid, NOT an auth user — children live inside a parent account
  parent_id: string; // profiles.id of the parent
  full_name: string;
  age: number | null;
  plan: string | null; // e.g. "starter", "regular", "intensive"
  /** Who added the student (admin or a teacher) — migration 004. */
  added_by?: string | null;
  /** Soft-archived (never hard-deleted) — migration 004. */
  archived?: boolean;
  created_at: string;
}

export interface ClassSession {
  id: string;
  teacher_id: string;
  student_id: string;
  title: string;
  day_of_week: number; // 0 = Sunday … 6 = Saturday
  start_time: string; // "HH:MM" in the student's timezone
  duration_min: number;
  timezone: string;
  status: ClassStatus;
  /** One-off class date (YYYY-MM-DD) — null for recurring classes (004). */
  class_date?: string | null;
  /** False for a one-off class (004). */
  recurring?: boolean;
  /** Who created the class (admin or a teacher) — migration 005. */
  added_by?: string | null;
  /**
   * Pinned video provider for this class (migration 006) — null means
   * automatic routing (P2P first, then Google Meet). "meet" = this class
   * runs on Google Meet (meet_link below).
   */
  video_provider?: string | null;
  /** Google Meet link for a "meet" class, created at booking (006). */
  meet_link?: string | null;
  /** Google Calendar event id for the Meet link (006). */
  meet_event_id?: string | null;
  /** Next concrete occurrence (ISO) — computed by the API for display. */
  next_occurrence?: string | null;
  teacher?: Teacher;
  student?: Student;
}

export interface Enrollment {
  id: string;
  student_id: string;
  class_id: string;
  active: boolean;
  created_at: string;
}

export interface Attendance {
  id: string;
  class_id: string;
  student_id: string;
  date: string; // YYYY-MM-DD
  status: AttendanceStatus;
  joined_at: string | null;
  left_at: string | null;
  minutes_attended: number | null;
  marked_by: string | null;
  created_at: string;
}

export interface LessonProgress {
  id: string;
  student_id: string;
  subject: string; // "Noorani Qaida" | "Quran Reading" | "Memorisation"
  current_lesson: string | null; // e.g. "Lesson 4"
  current_page: number | null; // e.g. 42
  memorisation: string | null; // e.g. "Surah Al-Ikhlas, 4 lines"
  updated_at: string;
  updated_by: string | null;
}

/** One from→to progress line on the monthly report (v4 format). */
export interface ProgressLine {
  label: string; // "Noorani Qaida" | "Quran Reading" | "Memorisation"
  from: string; // "Lesson 1" | "page 35" | "Surah Al-Ikhlas"
  to: string; // "Lesson 3" | "page 45" | "4 lines"
}

export interface ProgressReport {
  id: string;
  student_id: string;
  teacher_id: string;
  month: string; // "2026-11"
  month_label: string; // "November 2026"
  progress_lines: ProgressLine[];
  attended: number;
  total: number;
  note: string | null;
  status: ReportStatus;
  sent_at: string | null;
  sent_via: string[]; // ["email", "whatsapp"]
  created_at: string;
  student?: Student;
  teacher?: Teacher;
}

export interface LessonNote {
  id: string;
  class_id: string;
  student_id: string;
  teacher_id: string;
  date: string;
  summary: string;
  homework: string | null;
  teacher_note: string | null;
  created_at: string;
}

/** A shared note the teacher writes DURING a class (class_notes table). */
export interface ClassNote {
  id: string;
  class_id: string;
  teacher_id: string;
  body: string;
  created_at: string;
  updated_at: string;
}

/** One audit_log row (admin-only read). */
export interface AuditLogEntry {
  id: string;
  actor_id: string | null;
  action: string;
  details: Record<string, unknown>;
  created_at: string;
  actor?: Profile | null;
}

export interface Contact {
  id: string;
  name: string;
  role: Role | "student";
  email: string | null;
  /** What this contact is to the viewer: "my teacher" / "my student" / "parent of …" */
  relation: string;
  /**
   * Live presence. "unknown" is what the server returns — the browser overlays
   * real presence from the Supabase Realtime channel (see ContactsList).
   */
  presence: PresenceStatus | "unknown";
  /** Call Now target — a Daily.co room name the API creates on demand. */
  call_room?: string;
}

export interface ChatMessage {
  id: string;
  thread_id: string;
  sender_id: string;
  body: string;
  attachment_url: string | null;
  attachment_type: "file" | "image" | "voice" | null;
  created_at: string;
  sender?: Profile;
}

export interface ChatThread {
  id: string;
  type: "direct" | "staff" | "class";
  participant_ids: string[];
  title: string | null;
  /** For type "class": the class this thread belongs to (migration 005). */
  class_id?: string | null;
  created_at: string;
  last_message?: ChatMessage | null;
  unread?: number;
}

/** One stored poll/quiz result (poll_results table, migration 004). */
export interface PollResult {
  id: string;
  class_id: string;
  question: string;
  options: string[];
  correct_index: number;
  /** {"0": 1, "1": 0, ...} — answer counts per option index. */
  answers: Record<string, number>;
  total: number;
  created_by: string | null;
  created_at: string;
}

/** One file shared as a classroom document (class_documents, 005). */
export interface ClassDocument {
  id: string;
  class_id: string;
  name: string;
  /** Path inside the `attachments` Storage bucket. */
  storage_path: string;
  mime_type: string | null;
  size_bytes: number | null;
  uploaded_by: string | null;
  created_at: string;
}

export type ChangeRequestKind = "time" | "day" | "teacher" | "pause" | "other";
export type ChangeRequestStatus = "open" | "done" | "declined";

/** A parent's request to change a class (P1 #13, change_requests, 005). */
export interface ChangeRequest {
  id: string;
  parent_id: string;
  student_id: string | null;
  class_id: string | null;
  kind: ChangeRequestKind;
  message: string;
  status: ChangeRequestStatus;
  admin_note: string | null;
  created_at: string;
  updated_at: string;
}

export interface NotificationItem {
  id: string;
  user_id: string;
  kind: "missed_class" | "report_ready" | "message" | "reminder" | "flag";
  title: string;
  body: string;
  link: string | null;
  read: boolean;
  created_at: string;
}

export interface ClassRecording {
  id: string;
  class_id: string;
  student_id: string;
  teacher_id: string;
  recorded_at: string;
  /** Supabase Storage path (recordings bucket). Auto-deleted after 7 days. */
  storage_path: string;
  duration_sec: number | null;
  delete_after: string;
}

export interface ClassTranscript {
  id: string;
  class_id: string;
  student_id: string;
  teacher_id: string;
  recorded_at: string;
  /** Free browser speech-to-text output; admin-editable. */
  text: string;
  /** True when a phone/WhatsApp number or personal contact was mentioned. */
  flagged: boolean;
  flag_reason: string | null;
  edited_by: string | null;
  delete_after: string; // 1 month after the class
}

export interface UsageSummary {
  month: string; // "2026-11"
  minutes_used: number;
  minutes_limit: number; // 0 = unlimited (both P2P and Meet are unlimited)
  percent_used: number;
  warn_80: boolean;
  classes_this_month: number;
  /** Active video provider ("p2p" | "meet"). */
  provider?: "p2p" | "meet";
  /** Hard refusal point for this provider — always null now (no caps). */
  hard_cap_minutes?: number | null;
  /** Minutes used this month, split by provider. */
  by_provider?: Record<"p2p" | "meet", number>;
  /** Total minutes across all providers this month. */
  total_minutes?: number;
}

/** What the dashboard shell needs for the signed-in user. */
export interface SessionUser {
  id: string;
  email: string;
  role: Role;
  full_name: string;
  /** For parents: their children. For teachers: their students. For admin: []. */
  children?: Student[];
}

// Composite row types formerly exported from API route files (deleted in the
// static-export conversion — API routes cannot exist under output: "export").
// Moved here so pages keep importing them from "@/lib/types".
export type StudentWithParent = Student & {
  parent?: Profile | null;
  added_by_name?: string | null;
};

export type ClassWithNames = ClassSession & {
  teacher_name: string | null;
  student_name: string | null;
  added_by_name: string | null;
};

export type ChangeRequestWithNames = ChangeRequest & {
  parent_name?: string | null;
  student_name?: string | null;
  class_title?: string | null;
};
