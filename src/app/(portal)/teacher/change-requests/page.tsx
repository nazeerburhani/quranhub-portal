// Teacher: answer parents' change requests for your own classes (A6).
// Time / day / pause / other requests you can answer yourself; requests
// to change the teacher are decided by the admin — they show here
// read-only so you know what the parent asked.
//
// Converted from GET/PATCH /api/change-requests. RLS BLOCKER: the
// change_requests table has NO teacher read/write policy (migration 005
// — parents read own, admin writes only), so the direct browser queries
// below are denied until a teacher policy is added. The scope reproduced
// here is exactly the route's code-enforced scope (my classes / my
// students), so this page works as soon as that policy exists.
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

// The teacher's own student ids: students in their classes OR added by
// them, excluding archived (lib/teacher-students.ts teacherStudentIds).
async function teacherStudentIds(teacherId: string): Promise<string[]> {
  const supabase = createClientBrowser();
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

export default function TeacherChangeRequestsPage() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [requests, setRequests] = useState<ChangeRequestWithNames[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filter, setFilter] = useState("open");
  const [note, setNote] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    getSessionUserBrowser().then((u) => {
      if (!cancelled) setUser(u);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const u = await getSessionUserBrowser();
      if (!u) throw new Error("Not signed in — please sign in again.");
      const supabase = createClientBrowser();
      const myStudentIds = await teacherStudentIds(u.id);
      const { data: myClasses } = await supabase
        .from("classes")
        .select("id")
        .eq("teacher_id", u.id);
      const myClassIds = ((myClasses ?? []) as { id: string }[]).map((c) => c.id);
      if (myClassIds.length === 0 && myStudentIds.length === 0) {
        setRequests([]);
        setError(null);
        return;
      }
      let query = supabase
        .from("change_requests")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(100);
      if (myClassIds.length > 0 && myStudentIds.length > 0) {
        query = query.or(
          `class_id.in.(${myClassIds.join(",")}),student_id.in.(${myStudentIds.join(",")})`,
        );
      } else if (myClassIds.length > 0) {
        query = query.in("class_id", myClassIds);
      } else {
        query = query.in("student_id", myStudentIds);
      }
      if (filter && ["open", "done", "declined"].includes(filter)) {
        query = query.eq("status", filter);
      }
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
    load();
  }, [load]);

  async function answer(id: string, status: "done" | "declined") {
    setBusyId(id);
    setError(null);
    setNotice(null);
    try {
      const u = await getSessionUserBrowser();
      if (!u) throw new Error("Not signed in — please sign in again.");
      const supabase = createClientBrowser();
      // Scope check (as the route did): the request must be for one of my
      // classes or students, and never a "change the teacher" request.
      const { data: request } = await supabase
        .from("change_requests")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (!request) throw new Error("Request not found");
      if (request.kind === "teacher") {
        throw new Error("Requests to change the teacher are decided by the admin");
      }
      let mine = false;
      if (request.class_id) {
        const { data: cls } = await supabase
          .from("classes")
          .select("teacher_id")
          .eq("id", request.class_id)
          .maybeSingle();
        mine = (cls as { teacher_id?: string } | null)?.teacher_id === u.id;
      }
      if (!mine && request.student_id) {
        const mineIds = await teacherStudentIds(u.id);
        mine = mineIds.includes(request.student_id as string);
      }
      if (!mine) throw new Error("That request is not for your classes");

      const { data, error } = await supabase
        .from("change_requests")
        .update({ status, admin_note: (note[id] ?? "").trim() || null, updated_at: new Date().toISOString() })
        .eq("id", id)
        .select("*")
        .single();
      if (error || !data) throw new Error(error?.message ?? "Could not answer the request");
      await writeAudit(u.id, "change_request_answered_by_teacher", { request_id: id, status });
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
        subtitle="Parents asking to change a class time, day, or pause — answer the ones for your classes. Requests to change the teacher are decided by the admin."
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
          <p className="text-sm text-slate-500">No {filter || "any"} requests for your classes.</p>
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
                  <span className="font-semibold">Reply:</span> {r.admin_note}
                </p>
              ) : null}
              {r.status === "open" && r.kind === "teacher" ? (
                <p className="mt-3 text-sm text-slate-500">
                  The admin decides teacher changes — no action needed from you.
                </p>
              ) : null}
              {r.status === "open" && r.kind !== "teacher" ? (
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
