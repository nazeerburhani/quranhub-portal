// Admin Accounts (P0 #4) — one table for every account in the portal:
// admin, teachers, parents. Role, status (active/deactivated), counts
// (classes taught / children), last sign-in, created date. Per account:
// reset-password link (generated here, shared by the admin — see
// /api/auth/password), deactivate / reactivate. No hard delete —
// deactivate only (sign-in is banned; history stays intact).
// Standalone parent accounts (no children yet) are created here too.
//
// Static build: Auth Admin operations run through Supabase Edge
// Functions (admin-list-users, admin-get-user, admin-manage-user,
// admin-create-user, forgot-password-link) — never from the browser.
// The functions are not deployed yet; each call surfaces a clear error
// in the UI until they are.
"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, PageHeader, PrimaryButton } from "@/components/ui";
import { invokeEdgeFunction } from "@/lib/edge-functions";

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
  class_count: number;
  child_count: number;
  teaches: boolean;
};

type AccountDetail = {
  account: Account;
  teacher: { subjects: string[]; bio: string | null; ijazah: boolean } | null;
  classes: Array<{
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
  }>;
  students: Array<{ id: string; full_name: string; age: number | null; plan: string | null; archived: boolean }>;
  reports: Array<{ id: string; student_name: string | null; month_label: string; status: string; created_at: string }>;
  attendance: { present: number; total: number };
  audit: Array<{ id: string; action: string; details: Record<string, unknown>; created_at: string }>;
};

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const inputCls =
  "mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100";

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export default function AdminAccountsPage() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [resetLink, setResetLink] = useState<{ email: string; link: string } | null>(null);
  const [inviteLink, setInviteLink] = useState<{ email: string; link: string } | null>(null);
  const [showParentForm, setShowParentForm] = useState(false);
  const [parentName, setParentName] = useState("");
  const [parentEmail, setParentEmail] = useState("");
  const [parentPhone, setParentPhone] = useState("");
  const [detail, setDetail] = useState<AccountDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  // List: admin-list-users Edge Function (was GET /api/admin/accounts).
  const load = useCallback(async () => {
    try {
      const res = await invokeEdgeFunction<{ users: Account[] }>("admin-list-users", {});
      if (!res.ok || !res.data) throw new Error(res.error ?? "Could not load accounts");
      setAccounts(res.data.users as Account[]);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load accounts");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function act(
    id: string,
    action: "reset" | "resend" | "deactivate" | "reactivate",
    label: string,
  ) {
    if (action !== "reset" && action !== "resend" && !window.confirm(`${label} this account?`)) return;
    setBusyId(id);
    setError(null);
    setNotice(null);
    setResetLink(null);
    setInviteLink(null);
    try {
      if (action === "reset" || action === "resend") {
        // Password-reset / invite link: forgot-password-link Edge Function
        // (was POST /api/admin/accounts/[id]/reset|resend). No email is
        // ever sent from the function — the link is returned for the
        // admin to share directly.
        const res = await invokeEdgeFunction<{
          emailed: boolean;
          email: string;
          action_link?: string;
        }>("forgot-password-link", {
          userId: id,
          kind: action === "resend" ? "invite" : "reset",
        });
        if (!res.ok || !res.data) throw new Error(res.error ?? "Action failed");
        if (action === "reset") {
          if (res.data.emailed) {
            setNotice(`Reset email sent to ${res.data.email}. They can set a new password from the link in their inbox.`);
          } else {
            setResetLink({ email: res.data.email, link: res.data.action_link ?? "" });
            setNotice(
              `Reset link generated for ${res.data.email}. Share it with them directly — reset emails are not sent yet (SMTP is not set up).`,
            );
          }
        } else {
          if (res.data.emailed) {
            setNotice(`Invite email sent to ${res.data.email}. They can set their password from the link in their inbox.`);
          } else {
            setInviteLink({ email: res.data.email, link: res.data.action_link ?? "" });
            setNotice(
              `Invite link generated for ${res.data.email}. Share it with them directly — invite emails are not sent yet (SMTP is not set up).`,
            );
          }
        }
      } else {
        // Deactivate / reactivate: admin-manage-user Edge Function
        // (was POST /api/admin/accounts/[id]/deactivate|reactivate).
        const res = await invokeEdgeFunction("admin-manage-user", {
          userId: id,
          action: action === "deactivate" ? "ban" : "reactivate",
        });
        if (!res.ok) throw new Error(res.error ?? "Action failed");
        setNotice(
          action === "deactivate"
            ? "Account deactivated — they can no longer sign in."
            : "Account reactivated.",
        );
        await load();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusyId(null);
    }
  }

  // Detail drawer: admin-get-user Edge Function (was GET /api/admin/accounts/[id]).
  async function openDetail(id: string) {
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const res = await invokeEdgeFunction<AccountDetail>("admin-get-user", { userId: id });
      if (!res.ok || !res.data) throw new Error(res.error ?? "Could not load account detail");
      setDetail(res.data);
    } catch (e) {
      setDetailError(e instanceof Error ? e.message : "Could not load account detail");
    } finally {
      setDetailLoading(false);
    }
  }

  // Standalone parent account: admin-create-user Edge Function
  // (was POST /api/admin/parents).
  async function createParent(e: React.FormEvent) {
    e.preventDefault();
    setBusyId("new-parent");
    setError(null);
    setNotice(null);
    setInviteLink(null);
    try {
      const res = await invokeEdgeFunction<{
        email: string;
        invite_link?: string | null;
        invite_note?: string;
      }>("admin-create-user", {
        role: "parent",
        full_name: parentName,
        email: parentEmail,
        phone: parentPhone,
      });
      if (!res.ok || !res.data) throw new Error(res.error ?? "Could not create the parent account");
      if (res.data.invite_link) {
        setInviteLink({ email: res.data.email, link: res.data.invite_link });
        setNotice(
          `Parent account created for ${res.data.email}. Share the invite link below with them — they set their own password on it.`,
        );
      } else {
        setNotice(
          `Parent account created for ${res.data.email}. ${res.data.invite_note ?? ""}`,
        );
      }
      setParentName("");
      setParentEmail("");
      setParentPhone("");
      setShowParentForm(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create the parent account");
    } finally {
      setBusyId(null);
    }
  }

  const counts = {
    admin: accounts.filter((a) => a.role === "admin").length,
    teacher: accounts.filter((a) => a.role === "teacher").length,
    parent: accounts.filter((a) => a.role === "parent").length,
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Accounts"
        subtitle={`${accounts.length} accounts — ${counts.admin} admin · ${counts.teacher} teachers · ${counts.parent} parents. Deactivate to stop a sign-in; nothing is ever deleted.`}
        actions={
          <PrimaryButton onClick={() => setShowParentForm((v) => !v)}>
            ＋ New parent account
          </PrimaryButton>
        }
      />

      {error ? (
        <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
      ) : null}
      {notice ? (
        <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>
      ) : null}
      {resetLink ? (
        <Card>
          <h2 className="font-bold text-slate-900">Reset link for {resetLink.email}</h2>
          <p className="mt-1 text-sm text-slate-500">
            Share this link with them (e.g. on WhatsApp). It takes them to the set-a-new-password page.
          </p>
          <p className="mt-3 break-all rounded-xl bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800">
            {resetLink.link}
          </p>
        </Card>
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

      {showParentForm ? (
        <Card>
          <h2 className="font-bold text-slate-900">New parent account</h2>
          <p className="mt-1 text-sm text-slate-500">
            A parent account with no children yet — add their children afterwards from Students.
          </p>
          <form onSubmit={createParent} className="mt-4 grid gap-4 sm:grid-cols-3">
            <div>
              <label className="text-sm font-medium text-slate-700">Parent name</label>
              <input
                required
                value={parentName}
                onChange={(e) => setParentName(e.target.value)}
                className={inputCls}
                placeholder="Fatima Khan"
              />
            </div>
            <div>
              <label className="text-sm font-medium text-slate-700">Email</label>
              <input
                type="email"
                required
                value={parentEmail}
                onChange={(e) => setParentEmail(e.target.value)}
                className={inputCls}
                placeholder="parent@example.com"
              />
            </div>
            <div>
              <label className="text-sm font-medium text-slate-700">Phone (optional)</label>
              <input
                type="tel"
                value={parentPhone}
                onChange={(e) => setParentPhone(e.target.value)}
                className={inputCls}
                placeholder="+1 917 722 5120"
              />
            </div>
            <div className="sm:col-span-3">
              <PrimaryButton type="submit" disabled={busyId === "new-parent"}>
                {busyId === "new-parent" ? "Creating…" : "Create parent account"}
              </PrimaryButton>
            </div>
          </form>
        </Card>
      ) : null}

      {loading ? (
        <p className="text-sm text-slate-500">Loading accounts…</p>
      ) : accounts.length === 0 ? (
        <Card>
          <p className="text-sm text-slate-500">No accounts found.</p>
        </Card>
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                  <th className="py-2 pr-3">Name</th>
                  <th className="py-2 pr-3">Email</th>
                  <th className="py-2 pr-3">Role</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Classes / children</th>
                  <th className="py-2 pr-3">Last sign-in</th>
                  <th className="py-2 pr-3">Created</th>
                  <th className="py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((a) => (
                  <tr key={a.id} className="border-b border-slate-100 last:border-0">
                    <td className="py-2 pr-3">
                      <button
                        type="button"
                        onClick={() => void openDetail(a.id)}
                        className="font-semibold text-brand-700 underline"
                        title="Open account detail"
                      >
                        {a.full_name}
                      </button>
                    </td>
                    <td className="py-2 pr-3 text-slate-700">{a.email}</td>
                    <td className="py-2 pr-3 capitalize text-slate-700">{a.role}</td>
                    <td className="py-2 pr-3">
                      {a.banned || !a.active ? (
                        <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">
                          Deactivated
                        </span>
                      ) : (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-700">
                          Active
                        </span>
                      )}
                      {!a.email_confirmed ? (
                        <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700">
                          Email unconfirmed
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3 text-slate-700">
                      {a.role === "teacher"
                        ? `${a.class_count} class${a.class_count === 1 ? "" : "es"}`
                        : a.role === "parent"
                          ? `${a.child_count} child${a.child_count === 1 ? "" : "ren"}`
                          : "—"}
                    </td>
                    <td className="py-2 pr-3 text-slate-700">{fmtDate(a.last_sign_in_at)}</td>
                    <td className="py-2 pr-3 text-slate-700">{fmtDate(a.created_at)}</td>
                    <td className="py-2">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void act(a.id, "reset", "Reset password for")}
                          disabled={busyId === a.id}
                          className="text-xs font-semibold text-brand-700 underline disabled:opacity-50"
                        >
                          Reset password
                        </button>
                        <button
                          type="button"
                          onClick={() => void act(a.id, "resend", "Resend invite to")}
                          disabled={busyId === a.id}
                          className="text-xs font-semibold text-brand-700 underline disabled:opacity-50"
                        >
                          Resend invite
                        </button>
                        {a.role === "admin" ? null : a.banned || !a.active ? (
                          <button
                            type="button"
                            onClick={() => void act(a.id, "reactivate", "Reactivate")}
                            disabled={busyId === a.id}
                            className="text-xs font-semibold text-emerald-700 underline disabled:opacity-50"
                          >
                            Reactivate
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void act(a.id, "deactivate", "Deactivate")}
                            disabled={busyId === a.id}
                            className="text-xs font-semibold text-red-700 underline disabled:opacity-50"
                          >
                            Deactivate
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-4 text-xs text-slate-500">
            The admin account cannot be deactivated from here. Deactivating bans the sign-in and (for
            teachers) hides them from the class picker — their classes, attendance, reports and audit
            history stay in place. A second admin account is not offered in v1 — the owner is the only
            admin (spec §2); if the academy ever needs one, that is a spec decision first, not a button
            here. Click a name to open that account's detail.
          </p>
        </Card>
      )}

      {/* Account detail drawer (E2) — click a name in the table. */}
      {detailLoading || detail || detailError ? (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40" onClick={() => { setDetail(null); setDetailError(null); }}>
          <div
            className="h-full w-full max-w-lg overflow-y-auto bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-lg font-bold text-slate-900">Account detail</h2>
              <button
                type="button"
                onClick={() => { setDetail(null); setDetailError(null); }}
                className="rounded-lg border border-slate-300 px-2 py-1 text-sm font-semibold text-slate-600"
              >
                ✕ Close
              </button>
            </div>
            {detailLoading ? (
              <p className="mt-4 text-sm text-slate-500">Loading…</p>
            ) : detailError ? (
              <p className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{detailError}</p>
            ) : detail ? (
              <div className="mt-4 space-y-5 text-sm">
                <div>
                  <p className="text-base font-bold text-slate-900">{detail.account.full_name}</p>
                  <p className="text-slate-600">{detail.account.email}</p>
                  <p className="mt-1 text-slate-600">
                    {detail.account.role} · {detail.account.banned || !detail.account.active ? "Deactivated" : "Active"}
                    {detail.account.phone ? ` · ${detail.account.phone}` : ""}
                  </p>
                  <p className="text-slate-500">
                    Last sign-in: {fmtDate(detail.account.last_sign_in_at)} · Created: {fmtDate(detail.account.created_at)}
                  </p>
                </div>
                {detail.teacher ? (
                  <div>
                    <h3 className="font-bold text-slate-900">Teacher</h3>
                    <p className="text-slate-600">
                      Subjects: {detail.teacher.subjects.length > 0 ? detail.teacher.subjects.join(", ") : "— (set subjects on the Teachers page)"}
                    </p>
                    {detail.teacher.bio ? <p className="text-slate-600">Bio: {detail.teacher.bio}</p> : null}
                    <p className="text-slate-600">Ijazah: {detail.teacher.ijazah ? "Yes" : "Not recorded"}</p>
                  </div>
                ) : null}
                <div>
                  <h3 className="font-bold text-slate-900">
                    Classes ({detail.classes.length})
                  </h3>
                  {detail.classes.length === 0 ? (
                    <p className="text-slate-500">No classes.</p>
                  ) : (
                    <ul className="mt-1 space-y-1">
                      {detail.classes.map((c) => (
                        <li key={c.id} className="rounded-lg bg-slate-50 px-3 py-2">
                          <span className="font-semibold text-slate-800">{c.title}</span>
                          <span className="block text-xs text-slate-500">
                            {c.recurring
                              ? `${DAY_NAMES[c.day_of_week] ?? ""} ${c.start_time} · ${c.duration_min} min`
                              : `One-off ${c.class_date ?? ""} ${c.start_time} · ${c.duration_min} min`}
                            {" · "}
                            {c.status}
                            {c.student_name ? ` · Student: ${c.student_name}` : ""}
                            {detail.account.role === "parent" && c.teacher_name ? ` · Teacher: ${c.teacher_name}` : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <h3 className="font-bold text-slate-900">
                    {detail.account.role === "parent" ? `Children (${detail.students.length})` : `Students (${detail.students.length})`}
                  </h3>
                  {detail.students.length === 0 ? (
                    <p className="text-slate-500">None.</p>
                  ) : (
                    <ul className="mt-1 space-y-1">
                      {detail.students.map((s) => (
                        <li key={s.id} className="rounded-lg bg-slate-50 px-3 py-2 text-slate-700">
                          {s.full_name}
                          {s.age !== null ? ` · age ${s.age}` : ""}
                          {s.plan ? ` · ${s.plan}` : ""}
                          {s.archived ? " · archived" : ""}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <h3 className="font-bold text-slate-900">Attendance</h3>
                  <p className="text-slate-600">
                    {detail.attendance.present} of {detail.attendance.total} classes attended
                    {detail.attendance.total === 0 ? " (no attendance recorded yet)" : ""}
                  </p>
                </div>
                <div>
                  <h3 className="font-bold text-slate-900">Recent reports ({detail.reports.length})</h3>
                  {detail.reports.length === 0 ? (
                    <p className="text-slate-500">No reports yet.</p>
                  ) : (
                    <ul className="mt-1 space-y-1">
                      {detail.reports.map((r) => (
                        <li key={r.id} className="rounded-lg bg-slate-50 px-3 py-2 text-slate-700">
                          {r.student_name ? `${r.student_name} — ` : ""}{r.month_label} · {r.status}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <h3 className="font-bold text-slate-900">Recent activity ({detail.audit.length})</h3>
                  {detail.audit.length === 0 ? (
                    <p className="text-slate-500">No audit entries yet.</p>
                  ) : (
                    <ul className="mt-1 space-y-1">
                      {detail.audit.map((e) => (
                        <li key={e.id} className="rounded-lg bg-slate-50 px-3 py-2 text-slate-700">
                          {e.action}
                          <span className="block text-xs text-slate-400">
                            {new Date(e.created_at).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
