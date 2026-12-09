"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Card, EmptyState, PageHeader, PrimaryButton } from "@/components/ui";
import { createClientBrowser } from "@/lib/supabase-browser";
import { invokeEdgeFunction } from "@/lib/edge-functions";
import type { Profile, Teacher } from "@/lib/types";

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

export default function AdminTeachersPage() {
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [inviteLink, setInviteLink] = useState<{ email: string; link: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [subjects, setSubjects] = useState("");
  const [bio, setBio] = useState("");

  // Inline edit state (P1 #8).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editSubjects, setEditSubjects] = useState("");
  const [editBio, setEditBio] = useState("");

  // List: direct query (was GET /api/admin/teachers) — teachers rows +
  // their profiles, newest first.
  const load = useCallback(async () => {
    try {
      const supabase = createClientBrowser();
      const { data: teacherRows, error } = await supabase
        .from("teachers")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw new Error(`Could not list teachers: ${error.message}`);
      const ids = (teacherRows ?? []).map((t) => t.id);
      const { data: profiles } = ids.length
        ? await supabase.from("profiles").select("*").in("id", ids)
        : { data: [] as Profile[] };
      const byId = new Map((profiles ?? []).map((p) => [p.id, p as Profile]));
      setTeachers(
        (teacherRows ?? []).map((t) => ({ ...(t as Teacher), profile: byId.get(t.id) })),
      );
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load teachers");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Invite: Auth Admin createUser lives in the admin-create-user Edge
  // Function (was POST /api/admin/teachers). Surfaces a clear error
  // when the function is not deployed yet.
  async function onInvite(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    setInviteLink(null);
    try {
      const res = await invokeEdgeFunction<{
        email: string;
        invite_link?: string | null;
        invite_note?: string;
      }>("admin-create-user", {
        role: "teacher",
        full_name: fullName,
        email,
        subjects,
        bio,
      });
      if (!res.ok || !res.data) throw new Error(res.error ?? "Invite failed");
      if (res.data.invite_link) {
        setInviteLink({ email: res.data.email, link: res.data.invite_link });
        setNotice(
          `Teacher invited: ${res.data.email}. Share the invite link below with them (e.g. on WhatsApp) — they set their own password on it. No password is shown here.`,
        );
      } else {
        setNotice(`Teacher invited: ${res.data.email}. ${res.data.invite_note ?? ""}`);
      }
      setFullName("");
      setEmail("");
      setSubjects("");
      setBio("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invite failed");
    } finally {
      setBusy(false);
    }
  }

  async function patchTeacher(
    id: string,
    body: Record<string, unknown>,
    confirmMsg?: string,
  ) {
    if (confirmMsg && !window.confirm(confirmMsg)) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClientBrowser();
      const activeChanged = typeof body.active === "boolean";
      const nextActive = activeChanged ? (body.active as boolean) : undefined;

      // Ban/reactivate first (was PATCH /api/admin/teachers/[id] via Auth
      // Admin updateUserById) — the Edge Function bans the Auth user and
      // flips teachers.active. If the ban fails, nothing changes.
      if (activeChanged) {
        const manage = await invokeEdgeFunction("admin-manage-user", {
          userId: id,
          action: nextActive ? "reactivate" : "ban",
        });
        if (!manage.ok) throw new Error(manage.error ?? "Could not change the sign-in ban");
      }

      const update: Record<string, unknown> = {};
      if (body.subjects !== undefined) {
        const subjects =
          typeof body.subjects === "string"
            ? body.subjects.split(",").map((s) => s.trim()).filter(Boolean)
            : Array.isArray(body.subjects)
              ? body.subjects.map((s) => String(s).trim()).filter(Boolean)
              : null;
        if (subjects === null || subjects.length === 0) {
          throw new Error("At least one subject is required");
        }
        update.subjects = subjects;
      }
      if (body.bio !== undefined) {
        update.bio = typeof body.bio === "string" ? body.bio.trim() || null : null;
      }
      if (activeChanged) update.active = nextActive;
      if (Object.keys(update).length === 0) throw new Error("Nothing to update");

      const { error } = await supabase.from("teachers").update(update).eq("id", id);
      if (error) throw new Error(`Could not update the teacher: ${error.message}`);

      const { data: session } = await supabase.auth.getSession();
      const actorId = session.session?.user.id;
      if (actorId) {
        await writeAudit(
          actorId,
          activeChanged ? (nextActive ? "teacher_reactivated" : "teacher_deactivated") : "teacher_updated",
          { teacher_id: id, changes: update },
        );
      }
      setNotice("Teacher updated.");
      setEditingId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the teacher");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Teachers"
        subtitle="Invite teachers by email — they sign in with the temporary password you share with them."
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
        <h2 className="mb-4 text-lg font-semibold text-slate-800">Invite a teacher</h2>
        <form onSubmit={onInvite} className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="t-name" className="text-sm font-medium text-slate-700">
              Full name
            </label>
            <input
              id="t-name"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className={inputCls}
              placeholder="Qari Ateeq Ur Rahman"
            />
          </div>
          <div>
            <label htmlFor="t-email" className="text-sm font-medium text-slate-700">
              Email
            </label>
            <input
              id="t-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={inputCls}
              placeholder="teacher@example.com"
            />
          </div>
          <div>
            <label htmlFor="t-subjects" className="text-sm font-medium text-slate-700">
              Subjects (comma-separated)
            </label>
            <input
              id="t-subjects"
              required
              value={subjects}
              onChange={(e) => setSubjects(e.target.value)}
              className={inputCls}
              placeholder="Noorani Qaida, Tajweed, Hifz"
            />
          </div>
          <div>
            <label htmlFor="t-bio" className="text-sm font-medium text-slate-700">
              Bio (optional)
            </label>
            <input
              id="t-bio"
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              className={inputCls}
              placeholder="MA Arabic & Islamiyat, Ijazah holder"
            />
          </div>
          <div className="sm:col-span-2">
            <PrimaryButton type="submit" disabled={busy}>
              {busy ? "Inviting…" : "Invite teacher"}
            </PrimaryButton>
          </div>
        </form>
      </Card>

      {loading ? (
        <p className="text-sm text-slate-500">Loading teachers…</p>
      ) : teachers.length === 0 ? (
        <EmptyState title="No teachers yet" body="Invite your first teacher above." />
      ) : (
        <Card>
          <ul className="divide-y divide-slate-100">
            {teachers.map((t) => (
              <li key={t.id} className="py-3">
                {editingId === t.id ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void patchTeacher(t.id, { subjects: editSubjects, bio: editBio });
                    }}
                    className="grid gap-3 sm:grid-cols-3"
                  >
                    <input
                      required
                      value={editSubjects}
                      onChange={(e) => setEditSubjects(e.target.value)}
                      className={inputCls}
                      aria-label="Subjects (comma-separated)"
                      placeholder="Noorani Qaida, Tajweed, Hifz"
                    />
                    <input
                      value={editBio}
                      onChange={(e) => setEditBio(e.target.value)}
                      className={inputCls}
                      aria-label="Bio"
                      placeholder="Bio"
                    />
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
                        {t.profile?.full_name ?? "Unknown"}{" "}
                        <span className="font-normal text-slate-400">· {t.profile?.email}</span>
                      </p>
                      {t.bio ? <p className="text-sm text-slate-500">{t.bio}</p> : null}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {t.subjects.map((s) => (
                        <Badge key={s} tone="gold">
                          {s}
                        </Badge>
                      ))}
                    </div>
                    <Badge tone={t.active ? "green" : "slate"}>
                      {t.active ? "Active" : "Inactive"}
                    </Badge>
                    {t.ijazah ? <Badge tone="green">Ijazah</Badge> : null}
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(t.id);
                        setEditSubjects(t.subjects.join(", "));
                        setEditBio(t.bio ?? "");
                      }}
                      className="text-xs font-semibold text-brand-700 underline"
                    >
                      Edit
                    </button>
                    {t.active ? (
                      <button
                        type="button"
                        onClick={() =>
                          void patchTeacher(
                            t.id,
                            { active: false },
                            "Deactivate this teacher? They will no longer be able to sign in, and they will be hidden from the class picker. Their classes, attendance and reports stay in history.",
                          )
                        }
                        disabled={busy}
                        className="text-xs font-semibold text-red-700 underline disabled:opacity-50"
                      >
                        Deactivate
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void patchTeacher(t.id, { active: true })}
                        disabled={busy}
                        className="text-xs font-semibold text-emerald-700 underline disabled:opacity-50"
                      >
                        Reactivate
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
