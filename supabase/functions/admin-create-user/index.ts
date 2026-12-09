// admin-create-user — create an Auth account + profile (admin only).
//
// Mirrors the three invite/create flows in the Next.js API routes:
//   - POST /api/admin/teachers  (role "teacher"): Auth user + profiles
//     row (role teacher) + teachers row, then a one-time invite link.
//   - POST /api/admin/parents   (role "parent"): Auth user + profiles
//     row (role parent), then a one-time invite link.
//   - POST /api/admin/students  (role "parent" + student object):
//     find-or-create the parent by email, then insert the student row
//     (added_by = the calling admin); the invite link is minted only
//     when the parent account is new.
//
// G8 rule (from the routes): no password is ever shown on screen. The
// account is created with a random password nobody ever sees; the
// person gets a one-time invite link and sets their own password on
// /reset-password. No email is sent from this function (SMTP is not
// configured) — the admin shares the returned link directly.
//
// Request body:
//   {
//     role: "teacher" | "parent",
//     full_name: string,            // teacher name, or parent name
//     email: string,               // teacher email, or parent email
//     phone?: string,              // parent only
//     subjects?: string[] | string,// teacher only, at least one required
//     bio?: string,                // teacher only
//     student?: {                  // parent only — add a child at the same time
//       full_name: string,
//       age?: number | string,
//       plan?: string
//     }
//   }
//
// Response (201): { ok: true, data: { ... } } — see the per-role shapes
// below. Errors: { ok: false, error } with 400/401/403/404/500.
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import {
  EMAIL_RE,
  SHARE_LINK_NOTE,
  fail,
  isPreflight,
  jsonBody,
  mintRecoveryLink,
  ok,
  preflightResponse,
  randomPassword,
  requireAdmin,
  writeAudit,
} from "../_shared/auth.ts";

type CreateBody = {
  role?: string;
  full_name?: string;
  email?: string;
  phone?: string;
  subjects?: string[] | string;
  bio?: string;
  student?: { full_name?: string; age?: number | string; plan?: string };
};

function parseSubjects(input: CreateBody["subjects"]): string[] {
  if (typeof input === "string") {
    return input.split(",").map((s) => s.trim()).filter(Boolean);
  }
  if (Array.isArray(input)) {
    return input.map((s) => String(s).trim()).filter(Boolean);
  }
  return [];
}

function parseAge(input: unknown): number | null {
  if (input === undefined || input === "" || input === null) return null;
  return Number(input);
}

serve(async (req) => {
  if (isPreflight(req)) return preflightResponse(req);
  if (req.method !== "POST") return fail(req, "Method not allowed", 405);

  const auth = await requireAdmin(req);
  if ("error" in auth) return auth.error;
  const { admin, service } = auth;

  const parsed = await jsonBody<CreateBody>(req);
  if ("error" in parsed) return parsed.error;
  const body = parsed.body;

  const role = body.role;
  if (role !== "teacher" && role !== "parent") {
    return fail(req, 'Role must be "teacher" or "parent"');
  }

  const fullName = (body.full_name ?? "").trim();
  const email = (body.email ?? "").trim().toLowerCase();
  if (!fullName) {
    return fail(req, role === "teacher" ? "Teacher name is required" : "Parent name is required");
  }
  if (!email || !EMAIL_RE.test(email)) {
    return fail(req, "A valid email address is required");
  }

  // ---- Role "teacher": mirror POST /api/admin/teachers ----
  if (role === "teacher") {
    const subjects = parseSubjects(body.subjects);
    const bio = (body.bio ?? "").trim() || null;
    if (subjects.length === 0) return fail(req, "At least one subject is required");

    // Duplicate check (mirror POST /api/admin/parents).
    const { data: existing } = await service.auth.admin.listUsers({ perPage: 1000 });
    if (existing?.users.some((u) => u.email?.toLowerCase() === email)) {
      return fail(req, "An account with that email already exists");
    }

    // 1. Create the Auth user (email already confirmed — admin invite).
    const { data: created, error: createErr } = await service.auth.admin.createUser({
      email,
      password: randomPassword(),
      email_confirm: true,
      user_metadata: { full_name: fullName },
    });
    if (createErr || !created.user) {
      return fail(
        req,
        `Could not create the teacher account: ${createErr?.message ?? "unknown error"}`,
        500,
      );
    }
    const userId = created.user.id;

    // 2. Profile row (role teacher) + teachers row. Clean up the Auth
    // user if either insert fails so we never leave an orphan login.
    const { error: profileErr } = await service.from("profiles").insert({
      id: userId,
      role: "teacher",
      full_name: fullName,
      email,
      phone: null,
      avatar_url: null,
    });
    if (profileErr) {
      await service.auth.admin.deleteUser(userId);
      return fail(req, `Could not create the teacher profile: ${profileErr.message}`, 500);
    }

    const { error: teacherErr } = await service.from("teachers").insert({
      id: userId,
      subjects,
      bio,
      ijazah: false,
      active: true,
    });
    if (teacherErr) {
      await service.from("profiles").delete().eq("id", userId);
      await service.auth.admin.deleteUser(userId);
      return fail(req, `Could not create the teacher record: ${teacherErr.message}`, 500);
    }

    const link = await mintRecoveryLink(service, email);
    await writeAudit(service, admin.id, "teacher_invited", {
      teacher_id: userId,
      full_name: fullName,
      email,
      subjects,
      invite_emailed: false,
    });
    return ok(
      req,
      {
        user_id: userId,
        teacher_id: userId,
        full_name: fullName,
        email,
        subjects,
        invite_link: link,
        invite_emailed: false,
        invite_note: link
          ? SHARE_LINK_NOTE
          : "The invite link could not be generated — use Accounts → Reset password for this person.",
      },
      201,
    );
  }

  // ---- Role "parent": mirror POST /api/admin/parents, and with a
  // student object, POST /api/admin/students (find-or-create parent). ----
  const phone = (body.phone ?? "").trim() || null;
  const student = body.student;

  if (student) {
    const childName = (student.full_name ?? "").trim();
    const plan = (student.plan ?? "").trim() || null;
    const age = parseAge(student.age);
    if (!childName) return fail(req, "Child name is required");
    if (age !== null && (!Number.isInteger(age) || age < 3 || age > 100)) {
      return fail(req, "Age must be a whole number between 3 and 100");
    }

    // Find-or-create the parent profile by email.
    let parentId: string | null = null;
    let parentIsNew = false;
    const { data: existing } = await service
      .from("profiles")
      .select("id, role")
      .eq("email", email)
      .maybeSingle();
    if (existing) {
      if (existing.role !== "parent" && existing.role !== "admin") {
        return fail(
          req,
          "That email already belongs to a teacher account — use a different parent email",
        );
      }
      parentId = existing.id as string;
    } else {
      const { data: created, error: createErr } = await service.auth.admin.createUser({
        email,
        password: randomPassword(),
        email_confirm: true,
        user_metadata: { full_name: fullName },
      });
      if (createErr || !created.user) {
        return fail(
          req,
          `Could not create the parent account: ${createErr?.message ?? "unknown error"}`,
          500,
        );
      }
      parentId = created.user.id;
      parentIsNew = true;
      const { error: profileErr } = await service.from("profiles").insert({
        id: parentId,
        role: "parent",
        full_name: fullName,
        email,
        phone,
        avatar_url: null,
      });
      if (profileErr) {
        await service.auth.admin.deleteUser(parentId);
        return fail(req, `Could not create the parent profile: ${profileErr.message}`, 500);
      }
    }

    const { data: studentRow, error: studentErr } = await service
      .from("students")
      .insert({ parent_id: parentId, full_name: childName, age, plan, added_by: admin.id })
      .select("*")
      .single();
    if (studentErr || !studentRow) {
      return fail(
        req,
        `Could not add the student: ${studentErr?.message ?? "unknown error"}`,
        500,
      );
    }

    await writeAudit(service, admin.id, "student_added", {
      student_id: (studentRow as { id: string }).id,
      full_name: childName,
      parent_id: parentId,
      parent_email: email,
      parent_is_new: parentIsNew,
    });

    const parentInvite = parentIsNew ? await mintRecoveryLink(service, email) : null;
    return ok(
      req,
      {
        student: studentRow,
        parent_id: parentId,
        parent_email: email,
        parent_invite_link: parentInvite,
        invite_emailed: false,
        invite_note: parentIsNew
          ? parentInvite
            ? SHARE_LINK_NOTE
            : "The invite link could not be generated — use Accounts → Reset password for this person."
          : null,
        parent_is_new: parentIsNew,
      },
      201,
    );
  }

  // Standalone parent account (no child yet) — mirror /api/admin/parents.
  const { data: existing } = await service.auth.admin.listUsers({ perPage: 1000 });
  if (existing?.users.some((u) => u.email?.toLowerCase() === email)) {
    return fail(req, "An account with that email already exists");
  }

  const { data: created, error: createErr } = await service.auth.admin.createUser({
    email,
    password: randomPassword(),
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (createErr || !created?.user) {
    return fail(
      req,
      `Could not create the parent account: ${createErr?.message ?? "unknown error"}`,
      500,
    );
  }
  const userId = created.user.id;

  // NOTE: the route used upsert WITHOUT the email column, but profiles.email
  // is NOT NULL (migration 001), so the email is inserted here explicitly.
  const { error: profileErr } = await service.from("profiles").insert({
    id: userId,
    role: "parent",
    full_name: fullName,
    email,
    phone,
    avatar_url: null,
  });
  if (profileErr) {
    await service.auth.admin.deleteUser(userId);
    return fail(req, `Could not create the parent profile: ${profileErr.message}`, 500);
  }

  const link = await mintRecoveryLink(service, email);
  await writeAudit(service, admin.id, "parent_account_created", {
    parent_id: userId,
    email,
    invite_emailed: false,
  });
  return ok(
    req,
    {
      user_id: userId,
      parent_id: userId,
      email,
      invite_link: link,
      invite_emailed: false,
      invite_note: link
        ? SHARE_LINK_NOTE
        : "The invite link could not be generated — use Accounts → Reset password for this person.",
    },
    201,
  );
});
