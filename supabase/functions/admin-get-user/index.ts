// admin-get-user — one account's detail (admin only).
//
// Mirrors GET /api/admin/accounts/[id]: the person's classes,
// students/children, recent reports, attendance summary, and their
// audit entries. Children have no Auth account of their own, so a child
// never appears here — children are managed on /admin/students.
//
// Request body: { userId: string } (also accepts { id: string })
// Response: { ok: true, data: { account, teacher, classes, students,
//   reports, attendance, audit } } — the exact shape of the route.
// Errors: { ok: false, error } with 400/401/403/404/500.
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import {
  fail,
  isPreflight,
  jsonBody,
  ok,
  preflightResponse,
  requireAdmin,
} from "../_shared/auth.ts";

type GetBody = { userId?: string; id?: string };

type ChildRow = {
  id: string;
  full_name: string;
  age: number | null;
  plan: string | null;
  archived: boolean;
};

type ClassRow = {
  id: string;
  title: string;
  day_of_week: number;
  start_time: string;
  duration_min: number;
  timezone: string;
  status: string;
  class_date: string | null;
  recurring: boolean;
  student_name: string | null;
  teacher_name: string | null;
  student_id?: string;
  teacher_id?: string;
  [key: string]: unknown;
};

serve(async (req) => {
  if (isPreflight(req)) return preflightResponse(req);
  if (req.method !== "POST") return fail(req, "Method not allowed", 405);

  const auth = await requireAdmin(req);
  if ("error" in auth) return auth.error;
  const { service } = auth;

  const parsed = await jsonBody<GetBody>(req);
  if ("error" in parsed) return parsed.error;
  const id = parsed.body.userId ?? parsed.body.id;
  if (!id || typeof id !== "string") return fail(req, "userId is required");

  const { data: target, error: targetErr } = await service.auth.admin.getUserById(id);
  if (targetErr || !target?.user) return fail(req, "Account not found", 404);
  const u = target.user;

  const { data: profile } = await service
    .from("profiles")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  const role = (profile as { role?: string } | null)?.role ?? "unknown";
  const isBanned =
    u.banned_until !== null &&
    u.banned_until !== undefined &&
    new Date(u.banned_until).getTime() > Date.now();

  const { data: teacherRow } = await service
    .from("teachers")
    .select("subjects, bio, ijazah, active")
    .eq("id", id)
    .maybeSingle();

  // The person's students: a teacher's own students (via their classes),
  // a parent's children (via parent_id). An admin-as-teacher gets their
  // own students the same way as a teacher.
  let studentIds: string[] = [];
  let children: ChildRow[] = [];
  if (role === "parent") {
    const { data: kids } = await service
      .from("students")
      .select("id, full_name, age, plan, archived")
      .eq("parent_id", id)
      .order("full_name");
    children = (kids ?? []) as ChildRow[];
    studentIds = children.map((c) => c.id);
  } else {
    const { data: classRows } = await service
      .from("classes")
      .select("student_id")
      .eq("teacher_id", id);
    studentIds = [...new Set((classRows ?? []).map((c) => c.student_id as string))];
    if (studentIds.length > 0) {
      const { data: studs } = await service
        .from("students")
        .select("id, full_name, age, plan, archived")
        .in("id", studentIds)
        .order("full_name");
      children = (studs ?? []) as ChildRow[];
    }
  }

  // Classes: taught by this person (teacher/admin), or their children's
  // classes (parent).
  let classes: ClassRow[] = [];
  if (role === "parent") {
    if (studentIds.length > 0) {
      const { data: rows } = await service
        .from("classes")
        .select("*")
        .in("student_id", studentIds)
        .order("day_of_week");
      classes = (rows ?? []).map((c) => ({
        ...(c as Record<string, unknown>),
        student_name: null,
        teacher_name: null,
      })) as ClassRow[];
    }
  } else {
    const { data: rows } = await service
      .from("classes")
      .select("*")
      .eq("teacher_id", id)
      .order("day_of_week");
    classes = (rows ?? []).map((c) => ({
      ...(c as Record<string, unknown>),
      student_name: null,
      teacher_name: null,
    })) as ClassRow[];
  }
  // Resolve names for the class rows.
  if (classes.length > 0) {
    const sIds = [...new Set(classes.map((c) => c.student_id as string))];
    const tIds = [...new Set(classes.map((c) => c.teacher_id as string))];
    const { data: studs } = await service.from("students").select("id, full_name").in("id", sIds);
    const { data: profs } = await service.from("profiles").select("id, full_name").in("id", tIds);
    const sName = new Map((studs ?? []).map((s) => [s.id as string, s.full_name as string]));
    const tName = new Map((profs ?? []).map((p) => [p.id as string, p.full_name as string]));
    classes = classes.map((c) => ({
      ...c,
      student_name: sName.get(c.student_id as string) ?? null,
      teacher_name: tName.get(c.teacher_id as string) ?? null,
    }));
  }

  // Recent reports for these students (newest first, max 10).
  let reports: Array<{
    id: string;
    student_name: string | null;
    month_label: string;
    status: string;
    created_at: string;
  }> = [];
  if (studentIds.length > 0) {
    const { data: rows } = await service
      .from("progress_reports")
      .select("id, student_id, month_label, status, created_at")
      .in("student_id", studentIds)
      .order("created_at", { ascending: false })
      .limit(10);
    const sName = new Map(children.map((c) => [c.id, c.full_name]));
    reports = (rows ?? []).map((r) => ({
      id: r.id as string,
      student_name: sName.get(r.student_id as string) ?? null,
      month_label: r.month_label as string,
      status: r.status as string,
      created_at: r.created_at as string,
    }));
  }

  // Attendance summary for these students.
  let attendance = { present: 0, total: 0 };
  if (studentIds.length > 0) {
    const { data: rows } = await service
      .from("attendance")
      .select("status")
      .in("student_id", studentIds);
    attendance = {
      present: (rows ?? []).filter((r) => r.status === "present").length,
      total: (rows ?? []).length,
    };
  }

  // The person's own audit entries (newest first, max 20).
  const { data: auditRows } = await service
    .from("audit_log")
    .select("id, action, details, created_at")
    .eq("actor_id", id)
    .order("created_at", { ascending: false })
    .limit(20);

  return ok(req, {
    account: {
      id: u.id,
      email: u.email ?? "",
      full_name:
        (profile as { full_name?: string } | null)?.full_name ??
        (u.user_metadata?.full_name as string | undefined) ??
        "(no name)",
      phone: (profile as { phone?: string | null } | null)?.phone ?? null,
      role,
      active: role === "teacher" ? ((teacherRow as { active?: boolean } | null)?.active ?? true) : true,
      banned: isBanned,
      banned_until: u.banned_until ?? null,
      last_sign_in_at: u.last_sign_in_at ?? null,
      created_at: u.created_at,
      email_confirmed: !!u.email_confirmed_at,
      class_count: classes.length,
      child_count: role === "parent" ? children.length : 0,
    },
    teacher: teacherRow
      ? {
          subjects: (teacherRow as { subjects?: string[] }).subjects ?? [],
          bio: (teacherRow as { bio?: string | null }).bio ?? null,
          ijazah: (teacherRow as { ijazah?: boolean }).ijazah ?? false,
        }
      : null,
    classes,
    students: children,
    reports,
    attendance,
    audit: (auditRows ?? []) as Array<{
      id: string;
      action: string;
      details: Record<string, unknown>;
      created_at: string;
    }>,
  });
});
