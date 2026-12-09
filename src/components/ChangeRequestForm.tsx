// Parent: ask for a change (P1 #13).
// A parent can ask to change a class time, day, or teacher, or to pause
// classes — and sees the admin's answer here. The admin is notified in
// the portal only (no email is sent); the parent checks back here.
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClientBrowser } from "@/lib/supabase-browser";
import { getSessionUserBrowser } from "@/lib/session-browser";
import { Badge, Card, PageHeader, PrimaryButton } from "@/components/ui";
import type { ChangeRequest } from "@/lib/types";

const inputCls =
  "mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100";

const KINDS: { value: string; label: string }[] = [
  { value: "time", label: "Change the class time" },
  { value: "day", label: "Change the class day" },
  { value: "teacher", label: "Change the teacher" },
  { value: "pause", label: "Pause classes for a while" },
  { value: "other", label: "Something else" },
];

export default function ChangeRequestForm({
  children,
  classes,
  requests,
}: {
  children: { id: string; full_name: string }[];
  classes: { id: string; title: string; student_id: string }[];
  requests: ChangeRequest[];
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [studentId, setStudentId] = useState(children[0]?.id ?? "");
  const [classId, setClassId] = useState("");
  const [kind, setKind] = useState("time");
  const [message, setMessage] = useState("");

  const childClasses = classes.filter((c) => c.student_id === studentId);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      // The old POST /api/change-requests — direct Supabase insert
      // under the signed-in parent's RLS ("change_requests: parents
      // create own"), with the same ownership checks the route did.
      const KINDS = ["time", "day", "teacher", "pause", "other"];
      if (!KINDS.includes(kind)) {
        throw new Error("Choose what the request is about (time, day, teacher, pause, other)");
      }
      const msg = message.trim();
      if (!msg) throw new Error("Please write what you would like to change");
      if (msg.length > 1000) throw new Error("Please keep the message under 1000 characters");
      const user = await getSessionUserBrowser();
      if (!user) throw new Error("Not signed in.");
      if (user.role !== "parent") {
        throw new Error("Only parents can send change requests.");
      }
      const reqStudentId = studentId || null;
      const reqClassId = classId || null;
      const supabase = createClientBrowser();
      // The child (and class, if given) must belong to this parent.
      if (reqStudentId) {
        const { data: s } = await supabase
          .from("students")
          .select("id")
          .eq("id", reqStudentId)
          .eq("parent_id", user.id)
          .maybeSingle();
        if (!s) throw new Error("That child is not on your account");
      }
      if (reqClassId) {
        const { data: c } = await supabase
          .from("classes")
          .select("id, student_id")
          .eq("id", reqClassId)
          .maybeSingle();
        if (!c) throw new Error("Class not found");
        const { data: s } = await supabase
          .from("students")
          .select("id")
          .eq("id", (c as { student_id: string }).student_id)
          .eq("parent_id", user.id)
          .maybeSingle();
        if (!s) throw new Error("That class is not your child's");
      }
      const { data: created, error } = await supabase
        .from("change_requests")
        .insert({
          parent_id: user.id,
          student_id: reqStudentId,
          class_id: reqClassId,
          kind,
          message: msg,
        })
        .select("id")
        .single();
      if (error || !created) throw new Error(error?.message ?? "Could not send the request.");
      try {
        await supabase.from("audit_log").insert({
          actor_id: user.id,
          action: "change_request_created",
          details: { request_id: (created as { id: string }).id, kind },
        });
      } catch {
        // Audit is a record, not a gate.
      }
      setNotice("Request sent — the admin will answer it here.");
      setMessage("");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send the request");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Request a change"
        subtitle="Ask to change a class time, day, or teacher — or to pause classes. The admin answers here."
      />
      {error ? (
        <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
      ) : null}
      {notice ? (
        <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>
      ) : null}

      {children.length === 0 ? (
        <Card>
          <p className="text-sm text-slate-600">
            No children on your account yet — the admin adds them when they enrol.
          </p>
        </Card>
      ) : (
        <Card>
          <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="r-child" className="text-sm font-medium text-slate-700">
                Child
              </label>
              <select
                id="r-child"
                required
                value={studentId}
                onChange={(e) => {
                  setStudentId(e.target.value);
                  setClassId("");
                }}
                className={inputCls}
              >
                {children.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.full_name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="r-class" className="text-sm font-medium text-slate-700">
                Class (optional)
              </label>
              <select
                id="r-class"
                value={classId}
                onChange={(e) => setClassId(e.target.value)}
                className={inputCls}
              >
                <option value="">Whole enrolment</option>
                {childClasses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="r-kind" className="text-sm font-medium text-slate-700">
                What would you like to change?
              </label>
              <select
                id="r-kind"
                value={kind}
                onChange={(e) => setKind(e.target.value)}
                className={inputCls}
              >
                {KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="r-message" className="text-sm font-medium text-slate-700">
                Tell us more
              </label>
              <textarea
                id="r-message"
                required
                rows={3}
                maxLength={1000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                className={inputCls}
                placeholder="e.g. Please move Ayesha's class from 5:30 PM to 6:30 PM on weekdays."
              />
            </div>
            <div className="sm:col-span-2">
              <PrimaryButton type="submit" disabled={busy}>
                {busy ? "Sending…" : "Send request"}
              </PrimaryButton>
            </div>
          </form>
        </Card>
      )}

      <h2 className="text-lg font-bold text-slate-900">Your requests</h2>
      {requests.length === 0 ? (
        <Card>
          <p className="text-sm text-slate-500">No requests yet.</p>
        </Card>
      ) : (
        <div className="space-y-3">
          {requests.map((r) => (
            <Card key={r.id}>
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold text-slate-900">
                  {KINDS.find((k) => k.value === r.kind)?.label ?? r.kind}
                </p>
                <Badge
                  tone={r.status === "done" ? "green" : r.status === "declined" ? "red" : "gold"}
                >
                  {r.status === "open" ? "Waiting for an answer" : r.status === "done" ? "Done" : "Declined"}
                </Badge>
                <span className="ml-auto text-xs text-slate-400">
                  {new Date(r.created_at).toLocaleDateString("en-GB", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </span>
              </div>
              <p className="mt-2 text-sm text-slate-700">{r.message}</p>
              {r.admin_note ? (
                <p className="mt-2 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                  <span className="font-semibold">Admin&apos;s reply:</span> {r.admin_note}
                </p>
              ) : null}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
