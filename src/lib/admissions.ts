// Waiting-room admission state + class lock — DB-backed (migration 004:
// `class_admissions` and `class_locks` tables).
//
// STATIC-EXPORT VERSION: the old file used the Supabase server client
// (createClientServer) plus an in-memory Map/Set fallback for when the
// tables did not exist yet (pre-Addendum-2 deployments). The fallback is
// GONE here: in the browser a per-tab in-memory map is worse than
// useless — the teacher's tab and the student's tab never share it, so
// an admission recorded only in memory would never reach the student.
// The DB is the only source of truth. When a table is missing, reads
// return false (student waits) and writes throw a plain error.
//
// The lock is NOT a video-room lock — the room itself stays open; it only
// means no new admissions through the waiting room. A student admitted
// BEFORE the lock keeps their token and can still join.
import { createClientBrowser } from "./supabase-browser";

export async function isAdmitted(classId: string, studentId: string): Promise<boolean> {
  try {
    const supabase = createClientBrowser();
    const { data, error } = await supabase
      .from("class_admissions")
      .select("id")
      .eq("class_id", classId)
      .eq("student_id", studentId)
      .limit(1);
    if (error) throw error;
    return (data?.length ?? 0) > 0;
  } catch {
    return false;
  }
}

export async function admitStudent(
  classId: string,
  studentId: string,
  admittedBy?: string | null,
): Promise<void> {
  const supabase = createClientBrowser();
  const { error } = await supabase.from("class_admissions").upsert(
    {
      class_id: classId,
      student_id: studentId,
      admitted_by: admittedBy ?? null,
    },
    { onConflict: "class_id,student_id" },
  );
  if (error) throw new Error(error.message);
}

// --- Class lock -----------------------------------------------------------
export async function isLocked(classId: string): Promise<boolean> {
  try {
    const supabase = createClientBrowser();
    const { data, error } = await supabase
      .from("class_locks")
      .select("locked")
      .eq("class_id", classId)
      .maybeSingle();
    if (error) throw error;
    return data?.locked === true;
  } catch {
    return false;
  }
}

export async function setLocked(classId: string, locked: boolean): Promise<void> {
  const supabase = createClientBrowser();
  const { error } = await supabase.from("class_locks").upsert(
    { class_id: classId, locked },
    { onConflict: "class_id" },
  );
  if (error) throw new Error(error.message);
}
