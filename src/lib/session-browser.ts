// Browser session helpers — the client-side equivalent of lib/roles.ts
// getSessionUser / canSeeStudent / canSeeClass / canCall.
//
// Static-export build: there is no server, no next/headers and no
// service-role key. Every query here runs through createClientBrowser()
// under the signed-in user's RLS policies, exactly like the API routes
// did through createClientServer().
import { createClientBrowser } from "./supabase-browser";
import type { Profile, Role, SessionUser, Student } from "./types";

/** Load the signed-in user's profile (or null when not signed in). */
export async function getSessionUserBrowser(): Promise<SessionUser | null> {
  const supabase = createClientBrowser();
  let user: { id: string } | null = null;
  try {
    const {
      data: { user: u },
    } = await supabase.auth.getUser();
    user = u;
  } catch {
    // Supabase unreachable or not configured — treat as signed out.
    return null;
  }
  if (!user) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, role, full_name, email")
    .eq("id", user.id)
    .single();

  if (!profile) return null;
  const p = profile as Pick<Profile, "id" | "role" | "full_name" | "email">;

  let children: Student[] | undefined;
  if (p.role === "parent") {
    const { data } = await supabase
      .from("students")
      .select("*")
      .eq("parent_id", p.id)
      .order("full_name");
    children = (data ?? []) as Student[];
  }

  return { id: p.id, email: p.email, role: p.role as Role, full_name: p.full_name, children };
}

/** True when the user may see a student's data (spec matrix). */
export async function canSeeStudentBrowser(
  user: SessionUser,
  student: Pick<Student, "id" | "parent_id">,
): Promise<boolean> {
  if (user.role === "admin") return true;
  if (user.role === "parent") return student.parent_id === user.id;
  if (user.role === "teacher") {
    // Teacher sees only students assigned to their own classes, or ones
    // they added themselves (migration 004 `added_by`).
    const supabase = createClientBrowser();
    const { data } = await supabase
      .from("classes")
      .select("id")
      .eq("teacher_id", user.id)
      .eq("student_id", student.id)
      .limit(1);
    if ((data?.length ?? 0) > 0) return true;
    const { data: added } = await supabase
      .from("students")
      .select("id")
      .eq("id", student.id)
      .eq("added_by", user.id)
      .limit(1);
    return (added?.length ?? 0) > 0;
  }
  return false;
}

/** True when the user may see a class (own class, or admin sees all). */
export async function canSeeClassBrowser(
  user: SessionUser,
  cls: { teacher_id: string; student_id: string },
  studentParentId?: string,
): Promise<boolean> {
  if (user.role === "admin") return true;
  if (user.role === "teacher") return cls.teacher_id === user.id;
  if (user.role === "parent") return studentParentId === user.id;
  return false;
}

/** True when the user may call the given contact (Call Now rules, spec §1B). */
export function canCall(user: SessionUser, targetRole: Role | "student"): boolean {
  if (user.role === "admin") return true;
  if (user.role === "teacher") return targetRole === "student" || targetRole === "parent";
  if (user.role === "parent") return targetRole === "teacher";
  return false;
}
