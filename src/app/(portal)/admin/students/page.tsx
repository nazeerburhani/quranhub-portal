// Admin Students — add a child (a new parent account is created if the
// parent email is new), edit name / age / plan, archive / unarchive.
// Plans come from the academy's live price list (P1 #12) — the old
// "starter / regular / intensive / family" list was wrong. "Added by"
// shows who enrolled the child (P0 #2). Archived students are hidden
// from class pickers but kept in history — there is no delete.
"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Card, EmptyState, PageHeader, PrimaryButton } from "@/components/ui";
import { createClientBrowser } from "@/lib/supabase-browser";
import { invokeEdgeFunction } from "@/lib/edge-functions";
import type { Profile, Student, StudentWithParent } from "@/lib/types";
import { PLAN_LABEL, PLAN_OPTIONS, PLAN_VALUES } from "@/lib/plans";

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

export default function AdminStudentsPage() {
  const [students, setStudents] = useState<StudentWithParent[]>([]);
  const [loading, setLoading] = useState(true);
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

  // Inline edit state (P1 #8).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editAge, setEditAge] = useState("");
  const [editPlan, setEditPlan] = useState("");

  // List: direct query (was GET /api/admin/students) — students + parent
  // profiles + "added by" names, newest first.
  const load = useCallback(async () => {
    try {
      const supabase = createClientBrowser();
      const { data: studentRows, error } = await supabase
        .from("students")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw new Error(`Could not list students: ${error.message}`);

      const parentIds = [...new Set((studentRows ?? []).map((s) => s.parent_id))];
      const { data: parents } = parentIds.length
        ? await supabase.from("profiles").select("*").in("id", parentIds)
        : { data: [] as Profile[] };
      const byId = new Map((parents ?? []).map((p) => [p.id, p as Profile]));

      const adderIds = [
        ...new Set((studentRows ?? []).map((s) => (s as Student).added_by).filter(Boolean) as string[]),
      ];
      const { data: adderProfiles } = adderIds.length
        ? await supabase.from("profiles").select("id, full_name").in("id", adderIds)
        : { data: [] as Pick<Profile, "id" | "full_name">[] };
      const adderName = new Map((adderProfiles ?? []).map((p) => [p.id, p.full_name]));

      setStudents(
        (studentRows ?? []).map((s) => ({
          ...(s as Student),
          parent: byId.get(s.parent_id) ?? null,
          added_by_name: (s as Student).added_by
            ? adderName.get((s as Student).added_by!) ?? null
            : null,
        })),
      );
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load students");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Add: find-or-create the parent account + insert the student row via
  // the admin-create-user Edge Function (was POST /api/admin/students).
  // Surfaces a clear error when the function is not deployed yet.
  async function onAdd(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    setInviteLink(null);
    try {
      const res = await invokeEdgeFunction<{
        parent_id: string;
        parent_email: string;
        parent_invite_link?: string | null;
        invite_note?: string | null;
        parent_is_new: boolean;
      }>("admin-create-user", {
        role: "parent",
        full_name: parentName,
        email: parentEmail,
        phone: parentPhone,
        student: {
          full_name: fullName,
          age: age === "" ? null : Number(age),
          plan,
        },
      });
      if (!res.ok || !res.data) throw new Error(res.error ?? "Could not add student");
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
      setFullName("");
      setAge("");
      setPlan("regular");
      setParentName("");
      setParentEmail("");
      setParentPhone("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add student");
    } finally {
      setBusy(false);
    }
  }

  // Edit / archive: direct update (was PATCH /api/admin/students/[id]).
  async function patchStudent(id: string, body: Record<string, unknown>, confirmMsg?: string) {
    if (confirmMsg && !window.confirm(confirmMsg)) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClientBrowser();
      const update: Record<string, unknown> = {};
      if (body.full_name !== undefined) {
        const name = typeof body.full_name === "string" ? body.full_name.trim() : "";
        if (!name) throw new Error("Child name is required");
        update.full_name = name;
      }
      if (body.age !== undefined) {
        const age = body.age === "" || body.age === null ? null : Number(body.age);
        if (age !== null && (!Number.isInteger(age) || age < 3 || age > 100)) {
          throw new Error("Age must be a whole number between 3 and 100");
        }
        update.age = age;
      }
      if (body.plan !== undefined) {
        const plan = typeof body.plan === "string" ? body.plan.trim() : "";
        if (plan && !(PLAN_VALUES as readonly string[]).includes(plan)) {
          throw new Error("That plan is not one of the academy's plans");
        }
        update.plan = plan || null;
      }
      if (body.archived !== undefined) {
        if (typeof body.archived !== "boolean") throw new Error("archived must be true or false");
        update.archived = body.archived;
      }
      if (Object.keys(update).length === 0) throw new Error("Nothing to update");

      const { error } = await supabase.from("students").update(update).eq("id", id);
      if (error) throw new Error(`Could not update the student: ${error.message}`);

      const { data: session } = await supabase.auth.getSession();
      const actorId = session.session?.user.id;
      if (actorId) {
        const action =
          update.archived === true
            ? "student_archived"
            : update.archived === false
              ? "student_unarchived"
              : "student_updated";
        await writeAudit(actorId, action, { student_id: id, changes: update });
      }
      setNotice("Student updated.");
      setEditingId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the student");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Students"
        subtitle="Add a child — if the parent email is new, a parent account is created automatically."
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
        <h2 className="mb-4 text-lg font-semibold text-slate-800">Add a student</h2>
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
              Plan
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
              {busy ? "Adding…" : "Add student"}
            </PrimaryButton>
          </div>
        </form>
      </Card>

      {loading ? (
        <p className="text-sm text-slate-500">Loading students…</p>
      ) : students.length === 0 ? (
        <EmptyState title="No students yet" body="Add your first student above." />
      ) : (
        <Card>
          <ul className="divide-y divide-slate-100">
            {students.map((s) => (
              <li key={s.id} className="py-3">
                {editingId === s.id ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void patchStudent(s.id, {
                        full_name: editName,
                        age: editAge === "" ? null : Number(editAge),
                        plan: editPlan,
                      });
                    }}
                    className="grid gap-3 sm:grid-cols-4"
                  >
                    <input
                      required
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className={inputCls}
                      aria-label="Child name"
                    />
                    <input
                      type="number"
                      min={3}
                      max={100}
                      value={editAge}
                      onChange={(e) => setEditAge(e.target.value)}
                      className={inputCls}
                      aria-label="Age"
                      placeholder="Age"
                    />
                    <select
                      value={editPlan}
                      onChange={(e) => setEditPlan(e.target.value)}
                      className={inputCls}
                      aria-label="Plan"
                    >
                      <option value="">No plan</option>
                      {PLAN_OPTIONS.map((p) => (
                        <option key={p.value} value={p.value}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                    <div className="flex gap-2">
                      <PrimaryButton type="submit" disabled={busy}>
                        Save
                      </PrimaryButton>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-slate-800">
                        {s.full_name}{" "}
                        <span className="font-normal text-slate-400">
                          · {s.age != null ? `${s.age} yrs` : "age not given"}
                        </span>
                        {s.archived ? (
                          <span className="ml-2 rounded-full bg-slate-200 px-2 py-0.5 text-xs font-semibold text-slate-600">
                            Archived
                          </span>
                        ) : null}
                      </p>
                      <p className="text-sm text-slate-500">
                        Parent: {s.parent?.full_name ?? "Unknown"} · {s.parent?.email ?? ""}
                        {s.parent?.phone ? ` · ${s.parent.phone}` : ""}
                        {s.added_by_name ? ` · Added by ${s.added_by_name}` : ""}
                      </p>
                    </div>
                    {s.plan ? <Badge tone="gold">{PLAN_LABEL(s.plan)}</Badge> : null}
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(s.id);
                        setEditName(s.full_name);
                        setEditAge(s.age != null ? String(s.age) : "");
                        setEditPlan(s.plan ?? "");
                      }}
                      className="text-xs font-semibold text-brand-700 underline"
                    >
                      Edit
                    </button>
                    {s.archived ? (
                      <button
                        type="button"
                        onClick={() => void patchStudent(s.id, { archived: false })}
                        disabled={busy}
                        className="text-xs font-semibold text-emerald-700 underline disabled:opacity-50"
                      >
                        Unarchive
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          void patchStudent(
                            s.id,
                            { archived: true },
                            "Archive this student? Their classes, attendance and reports stay in history, but they will no longer appear in class pickers.",
                          )
                        }
                        disabled={busy}
                        className="text-xs font-semibold text-red-700 underline disabled:opacity-50"
                      >
                        Archive
                      </button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
