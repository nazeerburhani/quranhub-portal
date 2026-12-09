"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Card, PageHeader, PrimaryButton } from "@/components/ui";
import { createClientBrowser } from "@/lib/supabase-browser";
import { getSessionUserBrowser } from "@/lib/session-browser";
import type { ChangeRequest, ChangeRequestWithNames, SessionUser } from "@/lib/types";

const inputCls =
  "mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100";

const KIND_LABEL: Record<string, string> = {
  time: "Change the class time",
  day: "Change the class day",
  teacher: "Change the teacher",
  pause: "Pause classes",
  other: "Something else",
};

// Best-effort audit insert (audit_log RLS: any signed-in user may insert).
async function writeAudit(actorId: string, action: string, details: Record<string, unknown>) {
  try {
    const supabase = createClientBrowser();
    await supabase.from("audit_log").insert({ actor_id: actorId, action, details });
  } catch {
    // Audit is a record, not a gate.
  }
}

// Admin: answer parents' change requests (P1 #13).
// Open requests first; each can be marked Done or Declined with a reply
// note the parent reads on their Requests page.
// Converted from GET/PATCH /api/change-requests: admin reads all requests
// directly (RLS "admin writes" policy covers select+update).
export default function AdminChangeRequestsPage() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [requests, setRequests] = useState<ChangeRequestWithNames[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filter, setFilter] = useState("open");
  const [note, setNote] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const supabase = createClientBrowser();
      let query = supabase
        .from("change_requests")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(100);
      if (filter && ["open", "done", "declined"].includes(filter)) query = query.eq("status", filter);
      const { data, error } = await query;
      if (error) throw new Error(error.message);
      const rows = (data ?? []) as ChangeRequest[];

      // Resolve parent / student / class names (as the route's withNames did).
      const parentIds = [...new Set(rows.map((r) => r.parent_id))];
      const studentIds = [...new Set(rows.map((r) => r.student_id).filter(Boolean) as string[])];
      const classIds = [...new Set(rows.map((r) => r.class_id).filter(Boolean) as string[])];
      const { data: parents } = parentIds.length
        ? await supabase.from("profiles").select("id, full_name").in("id", parentIds)
        : { data: [] as { id: string; full_name: string }[] };
      const { data: students } = studentIds.length
        ? await supabase.from("students").select("id, full_name").in("id", studentIds)
        : { data: [] as { id: string; full_name: string }[] };
      const { data: classes } = classIds.length
        ? await supabase.from("classes").select("id, title").in("id", classIds)
        : { data: [] as { id: string; title: string }[] };
      const parentName = new Map((parents ?? []).map((p) => [p.id, p.full_name]));
      const studentName = new Map((students ?? []).map((s) => [s.id, s.full_name]));
      const classTitle = new Map((classes ?? []).map((c) => [c.id, c.title]));

      setRequests(
        rows.map((r) => ({
          ...r,
          parent_name: parentName.get(r.parent_id) ?? null,
          student_name: r.student_id ? (studentName.get(r.student_id) ?? null) : null,
          class_title: r.class_id ? (classTitle.get(r.class_id) ?? null) : null,
        })),
      );
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load requests");
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    let cancelled = false;
    getSessionUserBrowser().then((u) => {
      if (!cancelled) setUser(u);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function answer(id: string, status: "done" | "declined") {
    setBusyId(id);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClientBrowser();
      const { data, error } = await supabase
        .from("change_requests")
        .update({ status, admin_note: (note[id] ?? "").trim() || null, updated_at: new Date().toISOString() })
        .eq("id", id)
        .select("*")
        .single();
      if (error || !data) throw new Error(error?.message ?? "Could not answer the request");
      if (user) {
        await writeAudit(user.id, "change_request_answered", { request_id: id, status });
      }
      setNotice(status === "done" ? "Marked done." : "Marked declined.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not answer the request");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Change requests"
        subtitle="Parents asking to change a class time, day, or teacher — or to pause. Answer each with a note they can read."
        actions={
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700"
            aria-label="Filter by status"
          >
            <option value="open">Open</option>
            <option value="done">Done</option>
            <option value="declined">Declined</option>
            <option value="">All</option>
          </select>
        }
      />

      {error ? (
        <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
      ) : null}
      {notice ? (
        <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>
      ) : null}

      {loading ? (
        <p className="text-sm text-slate-500">Loading requests…</p>
      ) : requests.length === 0 ? (
        <Card>
          <p className="text-sm text-slate-500">No {filter || "any"} requests.</p>
        </Card>
      ) : (
        <div className="space-y-3">
          {requests.map((r) => (
            <Card key={r.id}>
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold text-slate-900">{KIND_LABEL[r.kind] ?? r.kind}</p>
                <Badge tone={r.status === "done" ? "green" : r.status === "declined" ? "red" : "gold"}>
                  {r.status}
                </Badge>
                <span className="ml-auto text-xs text-slate-400">
                  {new Date(r.created_at).toLocaleDateString("en-GB", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </span>
              </div>
              <p className="mt-1 text-sm text-slate-500">
                {r.parent_name ?? "Parent"}
                {r.student_name ? ` · ${r.student_name}` : ""}
                {r.class_title ? ` · ${r.class_title}` : ""}
              </p>
              <p className="mt-2 text-sm text-slate-700">{r.message}</p>
              {r.admin_note ? (
                <p className="mt-2 rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-700">
                  <span className="font-semibold">Your reply:</span> {r.admin_note}
                </p>
              ) : null}
              {r.status === "open" ? (
                <div className="mt-3 space-y-2">
                  <input
                    value={note[r.id] ?? ""}
                    onChange={(e) => setNote((n) => ({ ...n, [r.id]: e.target.value }))}
                    className={inputCls}
                    placeholder="Reply to the parent (optional) — e.g. Done, moved to 6:30 PM from Monday."
                  />
                  <div className="flex gap-2">
                    <PrimaryButton
                      onClick={() => void answer(r.id, "done")}
                      disabled={busyId === r.id}
                    >
                      Mark done
                    </PrimaryButton>
                    <button
                      type="button"
                      onClick={() => void answer(r.id, "declined")}
                      disabled={busyId === r.id}
                      className="rounded-xl border border-red-300 bg-white px-3 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              ) : null}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
