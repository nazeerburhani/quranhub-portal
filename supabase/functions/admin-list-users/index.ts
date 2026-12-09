// admin-list-users — list every Auth user with role/status/counts (admin only).
//
// Mirrors GET /api/admin/accounts: every Auth user is listed with their
// role (from profiles), banned status, counts (classes / children),
// last sign-in and created date. Teachers rows without an Auth user
// are listed anyway. The account object shape is identical to the route.
//
// Pagination (new — the route always read the first 1000 users): the
// body may carry { page, perPage }. Defaults: page 1, perPage 100
// (max 1000, the route's value). The counts are computed over the whole
// tables, exactly as the route did.
//
// Request body: {} or { page?: number, perPage?: number }
// Response: { ok: true, data: { users: Account[], page, perPage, hasMore } }
// Errors: { ok: false, error } with 401/403/500.
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import {
  fail,
  isPreflight,
  jsonBody,
  ok,
  preflightResponse,
  requireAdmin,
} from "../_shared/auth.ts";

type ListBody = { page?: number; perPage?: number };

type Account = {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  role: string;
  active: boolean;
  banned: boolean;
  banned_until: string | null;
  last_sign_in_at: string | null;
  created_at: string;
  email_confirmed: boolean;
  teacher_id: string | null;
  class_count: number;
  child_count: number;
  teaches: boolean;
};

serve(async (req) => {
  if (isPreflight(req)) return preflightResponse(req);
  if (req.method !== "POST") return fail(req, "Method not allowed", 405);

  const auth = await requireAdmin(req);
  if ("error" in auth) return auth.error;
  const { service } = auth;

  // Empty body is fine (client may POST with no pagination args).
  let page = 1;
  let perPage = 100;
  if (req.headers.get("content-type")?.includes("application/json")) {
    const parsed = await jsonBody<ListBody>(req);
    if ("error" in parsed) return parsed.error;
    if (typeof parsed.body.page === "number" && parsed.body.page >= 1) {
      page = Math.floor(parsed.body.page);
    }
    if (typeof parsed.body.perPage === "number" && parsed.body.perPage >= 1) {
      perPage = Math.min(1000, Math.floor(parsed.body.perPage));
    }
  }

  const { data: authUsers, error: authErr } = await service.auth.admin.listUsers({
    page,
    perPage,
  });
  if (authErr) return fail(req, `Could not list accounts: ${authErr.message}`, 500);

  const { data: profiles } = await service.from("profiles").select("*");
  const profileById = new Map(
    (profiles ?? []).map((p) => [p.id as string, p as {
      id: string;
      role: string;
      full_name: string;
      phone: string | null;
    }]),
  );
  const { data: teachers } = await service.from("teachers").select("id, active");
  const teacherById = new Map(
    (teachers ?? []).map((t) => [t.id as string, t as { id: string; active: boolean }]),
  );
  const { data: studentRows } = await service.from("students").select("parent_id");
  const childCount = new Map<string, number>();
  for (const s of studentRows ?? []) {
    const pid = s.parent_id as string;
    childCount.set(pid, (childCount.get(pid) ?? 0) + 1);
  }
  const { data: classRows } = await service.from("classes").select("teacher_id");
  const classCount = new Map<string, number>();
  for (const c of classRows ?? []) {
    const tid = c.teacher_id as string;
    classCount.set(tid, (classCount.get(tid) ?? 0) + 1);
  }

  const accounts: Account[] = (authUsers?.users ?? []).map((u) => {
    const p = profileById.get(u.id);
    const role = p?.role ?? "unknown";
    const isBanned =
      u.banned_until !== null &&
      u.banned_until !== undefined &&
      new Date(u.banned_until).getTime() > Date.now();
    const teacher = teacherById.get(u.id);
    return {
      id: u.id,
      email: u.email ?? "",
      full_name: p?.full_name ?? (u.user_metadata?.full_name as string | undefined) ?? "(no name)",
      phone: p?.phone ?? null,
      role,
      active: role === "teacher" ? (teacher?.active ?? true) : true,
      banned: isBanned,
      banned_until: u.banned_until ?? null,
      last_sign_in_at: u.last_sign_in_at ?? null,
      created_at: u.created_at,
      email_confirmed: !!u.email_confirmed_at,
      teacher_id: role === "teacher" ? u.id : null,
      class_count: classCount.get(u.id) ?? 0,
      child_count: childCount.get(u.id) ?? 0,
      teaches: role === "teacher" || role === "admin",
    };
  });

  // Teachers row without an Auth user (should not happen) — list it anyway.
  for (const t of teachers ?? []) {
    const tid = t.id as string;
    if (!authUsers?.users.some((u) => u.id === tid)) {
      accounts.push({
        id: tid,
        email: "(no account)",
        full_name: "(teacher record without an account)",
        phone: null,
        role: "teacher",
        active: (t as { active: boolean }).active,
        banned: false,
        banned_until: null,
        last_sign_in_at: null,
        created_at: "",
        email_confirmed: false,
        teacher_id: tid,
        class_count: classCount.get(tid) ?? 0,
        child_count: 0,
        teaches: true,
      });
    }
  }

  accounts.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  return ok(req, {
    users: accounts,
    page,
    perPage,
    hasMore: (authUsers?.users ?? []).length === perPage,
  });
});
