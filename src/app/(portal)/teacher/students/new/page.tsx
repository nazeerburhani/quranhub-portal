// Teacher: add my own student (P0 #2).
// Same fields as the admin's Add-student form. If the parent email is
// new, a parent account is created and the teacher shares a one-time
// invite link with the parent (e.g. on WhatsApp) — the parent sets
// their own password on it. No password is ever shown on screen (G8).
//
// Static build (was POST /api/teacher/students):
// - Parent already has an account → the student row is inserted
//   directly (RLS "students: teacher may insert own added students",
//   added_by = the teacher).
// - Parent email is new → the parent Auth account must be created via
//   the admin-create-user Edge Function. That function is admin-only
//   today, so a teacher's call is refused with a clear error — the
//   teacher asks the admin to create the parent account (or a
//   teacher-allowed variant of the function is deployed). See session log.
"use client";

import { useState } from "react";
import Link from "next/link";
import { Card, PageHeader, PrimaryButton } from "@/components/ui";
import { createClientBrowser } from "@/lib/supabase-browser";
import { getSessionUserBrowser } from "@/lib/session-browser";
import { invokeEdgeFunction } from "@/lib/edge-functions";
import { PLAN_OPTIONS } from "@/lib/plans";

const inputCls =
  "mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100";

// Best-effort audit insert (audit_log RLS: any signed-in user may insert).
async function writeAudit(actorId: string, action: string, details: Record<string, unknown>) {
  try {
    const supabase = createClientBrowser();
    await supabase.from("audit_log").insert({ actor_id: actorId, action, details });
  } catch {
    // Audit is a record, not a gate.
  }
}

export default function TeacherAddStudentPage() {
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [inviteLink, setInviteLink] = useState<{ email: string; link: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [fullName, setFullName] = useState("");
  const [age, setAge] = useState("");
  const [plan, setPlan] = useState("regular");
  const [parentName, setParentName] = useState("");
  const [parentEmail, setParentEmail] = useState("");
  const [parentPhone, setParentPhone] = useState("");

  async function onAdd(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    setInviteLink(null);
    try {
      const user = await getSessionUserBrowser();
      if (!user) throw new Error("Not signed in — please sign in again.");
      const childName = fullName.trim();
      const pName = parentName.trim();
      const pEmail = parentEmail.trim().toLowerCase();
      const pPhone = parentPhone.trim() || null;
      const planValue = plan.trim() || null;
      const ageValue = age === "" ? null : Number(age);
      if (!childName) throw new Error("Child name is required");
      if (ageValue !== null && (!Number.isInteger(ageValue) || ageValue < 3 || ageValue > 100)) {
        throw new Error("Age must be a whole number between 3 and 100");
      }
      if (!pName) throw new Error("Parent name is required");
      if (!pEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(pEmail)) {
        throw new Error("A valid parent email is required");
      }

      const supabase = createClientBrowser();
      // Does the parent already have an account?
      const { data: existing } = await supabase
        .from("profiles")
        .select("id, role")
        .eq("email", pEmail)
        .maybeSingle();
      if (existing && existing.role !== "parent" && existing.role !== "admin") {
        throw new Error("That email already belongs to a teacher account — use a different parent email");
      }

      if (!existing) {
        // New parent account — Auth Admin via the admin-create-user Edge
        // Function (also inserts the student row, added_by = the admin).
        // The function is admin-only: a teacher's call is refused, and
        // the error below tells the teacher to ask the admin.
        const res = await invokeEdgeFunction<{
          parent_id: string;
          parent_email: string;
          parent_invite_link?: string | null;
          invite_note?: string | null;
          parent_is_new: boolean;
        }>("admin-create-user", {
          role: "parent",
          full_name: pName,
          email: pEmail,
          phone: pPhone,
          student: { full_name: childName, age: ageValue, plan: planValue },
        });
        if (!res.ok || !res.data) {
          throw new Error(
            `${res.error ?? "Could not create the parent account"} — a new parent account can only be created by the admin. Ask the admin to add this parent, then add the student here.`,
          );
        }
        const d = res.data;
        if (d.parent_is_new && d.parent_invite_link) {
          setInviteLink({ email: d.parent_email, link: d.parent_invite_link });
          setNotice(
            `Student added. A new parent account was created for ${d.parent_email} — share the invite link below with them; they set their own password on it.`,
          );
        } else if (d.parent_is_new) {
          setNotice(
            `Student added. A new parent account was created for ${d.parent_email}. ${d.invite_note ?? ""}`,
          );
        } else {
          setNotice(`Student added under existing parent account ${d.parent_email}.`);
        }
      } else {
        // Existing parent — insert the student row directly.
        const { data: student, error: studentErr } = await supabase
          .from("students")
          .insert({
            parent_id: existing.id,
            full_name: childName,
            age: ageValue,
            plan: planValue,
            added_by: user.id,
          })
          .select("*")
          .single();
        if (studentErr || !student) {
          throw new Error(`Could not add the student: ${studentErr?.message ?? "unknown error"}`);
        }
        await writeAudit(user.id, "student_added", {
          student_id: (student as { id: string }).id,
          full_name: childName,
          parent_id: existing.id,
          parent_email: pEmail,
          parent_is_new: false,
        });
        setNotice(`Student added under existing parent account ${pEmail}.`);
      }
      setFullName("");
      setAge("");
      setPlan("regular");
      setParentName("");
      setParentEmail("");
      setParentPhone("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add student");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Add my student"
        subtitle="A new student agreed a time with you — add them here, then schedule their class."
        actions={
          <Link
            href="/teacher/students"
            className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            ← My students
          </Link>
        }
      />

      {error ? (
        <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
      ) : null}
      {notice ? (
        <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>
      ) : null}
      {inviteLink ? (
        <Card>
          <h2 className="font-bold text-slate-900">Invite link for {inviteLink.email}</h2>
          <p className="mt-1 text-sm text-slate-500">
            Share this link with them (e.g. on WhatsApp). It takes them to the set-a-new-password page.
          </p>
          <p className="mt-3 break-all rounded-xl bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800">
            {inviteLink.link}
          </p>
        </Card>
      ) : null}

      <Card>
        <form onSubmit={onAdd} className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="s-name" className="text-sm font-medium text-slate-700">
              Child name
            </label>
            <input
              id="s-name"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className={inputCls}
              placeholder="Ayesha Khan"
            />
          </div>
          <div>
            <label htmlFor="s-age" className="text-sm font-medium text-slate-700">
              Age
            </label>
            <input
              id="s-age"
              type="number"
              min={3}
              max={100}
              value={age}
              onChange={(e) => setAge(e.target.value)}
              className={inputCls}
              placeholder="8"
            />
          </div>
          <div>
            <label htmlFor="s-plan" className="text-sm font-medium text-slate-700">
              Plan (as agreed with the family)
            </label>
            <select
              id="s-plan"
              value={plan}
              onChange={(e) => setPlan(e.target.value)}
              className={inputCls}
            >
              {PLAN_OPTIONS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="s-parent-name" className="text-sm font-medium text-slate-700">
              Parent name
            </label>
            <input
              id="s-parent-name"
              required
              value={parentName}
              onChange={(e) => setParentName(e.target.value)}
              className={inputCls}
              placeholder="Fatima Khan"
            />
          </div>
          <div>
            <label htmlFor="s-parent-email" className="text-sm font-medium text-slate-700">
              Parent email
            </label>
            <input
              id="s-parent-email"
              type="email"
              required
              value={parentEmail}
              onChange={(e) => setParentEmail(e.target.value)}
              className={inputCls}
              placeholder="parent@example.com"
            />
          </div>
          <div>
            <label htmlFor="s-parent-phone" className="text-sm font-medium text-slate-700">
              Parent phone (optional)
            </label>
            <input
              id="s-parent-phone"
              type="tel"
              value={parentPhone}
              onChange={(e) => setParentPhone(e.target.value)}
              className={inputCls}
              placeholder="+1 917 722 5120"
            />
          </div>
          <div className="sm:col-span-2">
            <PrimaryButton type="submit" disabled={busy}>
              {busy ? "Adding…" : "Add my student"}
            </PrimaryButton>
          </div>
        </form>
      </Card>

      <p className="text-sm text-slate-500">
        After adding, schedule their class from{" "}
        <Link href="/teacher/classes/new" className="font-semibold text-brand-700 underline">
          Schedule class
        </Link>
        . The admin can see who added each student.
      </p>
    </div>
  );
}
