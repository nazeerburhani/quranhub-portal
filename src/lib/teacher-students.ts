// Which students belong to a teacher (P0 #2) — shared by the teacher
// students/classes APIs. A student is "the teacher's" if they teach any
// of their classes OR they added the student themselves
// (students.added_by, migration 004). Archived students are excluded:
// a teacher cannot schedule a class for an archived student.
import type { SupabaseClient } from "@supabase/supabase-js";

export async function teacherStudentIds(
  supabase: SupabaseClient,
  teacherId: string,
): Promise<string[]> {
  const [{ data: classRows }, { data: addedRows }] = await Promise.all([
    supabase.from("classes").select("student_id").eq("teacher_id", teacherId),
    supabase.from("students").select("id").eq("added_by", teacherId),
  ]);
  const ids = [
    ...new Set([
      ...((classRows ?? []) as { student_id: string }[]).map((c) => c.student_id),
      ...((addedRows ?? []) as { id: string }[]).map((s) => s.id),
    ]),
  ];
  if (ids.length === 0) return [];
  const { data: live } = await supabase
    .from("students")
    .select("id")
    .in("id", ids)
    .eq("archived", false);
  return ((live ?? []) as { id: string }[]).map((s) => s.id);
}
