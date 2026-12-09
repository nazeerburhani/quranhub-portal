// Class threads — the fix for the class-chat persistence bug (P0 #1).
//
// The in-lesson chat (and LessonTab's "Share lesson") address a class's
// chat as the string "class-<classId>". That is NOT a uuid, and
// messages.thread_id IS a uuid — so every history load and every persist
// call failed and class chat was live-only. The fix: a class has ONE real
// thread row (type 'class', class_id = the class, migration 005), and this
// helper resolves "class-<uuid>" to that row's real id, creating it when
// it does not exist yet.
//
// STATIC-EXPORT VERSION: the old helper ran on the SERVICE client
// (after the permission check) because the thread insert RLS policy
// requires the caller to be a participant, and the admin — who may
// read/audit any class thread — is not one. In the browser there is no
// service client, so the thread is created under the signed-in user's
// session instead. Permission is still enforced HERE, in code, before
// any write: admin, the class's teacher, or the student's parent.
// One consequence: when the ADMIN creates a class thread that does not
// exist yet, the admin is added to participant_ids (RLS "threads:
// create with self as participant" requires it) — the admin can then
// also post in that thread, which matches the audit role the admin
// already has. A teacher or parent creates the thread with just the
// teacher + parent as participants, as before.
import { createClientBrowser } from "./supabase-browser";
import type { SessionUser } from "./types";

const CLASS_THREAD_PREFIX = "class-";

export function isClassThreadId(threadId: string): boolean {
  return threadId.startsWith(CLASS_THREAD_PREFIX);
}

export function classIdFromThreadId(threadId: string): string | null {
  if (!isClassThreadId(threadId)) return null;
  const id = threadId.slice(CLASS_THREAD_PREFIX.length);
  // A uuid: 8-4-4-4-12 hex. Anything else is a malformed client id.
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
    ? id
    : null;
}

export interface ClassThreadInfo {
  /** The real threads.id uuid. */
  threadId: string;
  classId: string;
  teacherId: string;
  parentId: string | null;
}

/**
 * Resolve "class-<uuid>" to the class's thread (creating it when needed).
 * Throws an Error with a user-facing message when the caller may not
 * use this class's chat, or the class does not exist.
 */
export async function resolveClassThreadBrowser(
  user: SessionUser,
  classId: string,
): Promise<ClassThreadInfo> {
  const supabase = createClientBrowser();

  const { data: cls } = await supabase
    .from("classes")
    .select("id, teacher_id, student_id, title")
    .eq("id", classId)
    .maybeSingle();
  if (!cls) throw new Error("Class not found.");

  const { data: student } = await supabase
    .from("students")
    .select("id, parent_id")
    .eq("id", (cls as { student_id: string }).student_id)
    .maybeSingle();

  const teacherId = (cls as { teacher_id: string }).teacher_id;
  const parentId = (student as { parent_id?: string } | null)?.parent_id ?? null;

  const allowed =
    user.role === "admin" || teacherId === user.id || parentId === user.id;
  if (!allowed) {
    throw new Error("You are not part of this class.");
  }

  // Find the existing class thread, or create it.
  const { data: existing } = await supabase
    .from("threads")
    .select("id")
    .eq("type", "class")
    .eq("class_id", classId)
    .maybeSingle();
  if (existing) {
    return { threadId: (existing as { id: string }).id, classId, teacherId, parentId };
  }

  // RLS requires the creator to be a participant: the teacher and the
  // parent are participants; the admin adds themselves (see header).
  const participants = [teacherId, parentId, ...(user.role === "admin" ? [user.id] : [])].filter(
    Boolean,
  ) as string[];
  const { data: created, error } = await supabase
    .from("threads")
    .insert({
      type: "class",
      class_id: classId,
      participant_ids: [...new Set(participants)],
      title: (cls as { title?: string }).title ?? "Class chat",
    })
    .select("id")
    .single();
  if (error || !created) {
    throw new Error(error?.message ?? "Could not open the class chat.");
  }
  return { threadId: (created as { id: string }).id, classId, teacherId, parentId };
}

/**
 * DEPRECATED — the old server-side resolver (service-role client).
 * Kept only so the not-yet-deleted /api/messages route still type-checks
 * until the API routes are removed at the end of the migration. It
 * always throws: the service client does not exist in the static build.
 * Browser code must use resolveClassThreadBrowser() instead.
 */
export async function resolveClassThread(
  _user: SessionUser,
  _classId: string,
): Promise<ClassThreadInfo> {
  throw new Error(
    "resolveClassThread is not available in the static build — use resolveClassThreadBrowser() instead.",
  );
}
