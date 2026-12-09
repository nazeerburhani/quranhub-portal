"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createClientBrowser } from "@/lib/supabase-browser";
import { getSessionUserBrowser, canCall } from "@/lib/session-browser";
import { listThreadsBrowser } from "@/lib/chat-browser";
import { p2pCallChannel, p2pCallRoomName } from "@/lib/p2p";
import type { ChatThread, Contact, PresenceStatus, Role } from "@/lib/types";
import { Badge, Card, EmptyState, SecondaryButton } from "./ui";
import ChatBox from "./ChatBox";

// Role-scoped contacts directory (the old /api/contacts logic, now run
// directly against Supabase) with live presence via the Supabase
// Realtime channel "portal-presence", Call Now, and 1-to-1 chat.
// The old /api/presence heartbeat was a no-op validation — presence
// lives only in the Realtime channel, which this component already
// tracks on — so the heartbeat is gone, not replaced.
const DOT: Record<string, string> = {
  online: "bg-emerald-500",
  in_class: "bg-amber-500",
  busy: "bg-red-500",
  offline: "bg-slate-300",
  unknown: "bg-slate-300",
};

const PRESENCE_LABEL: Record<string, string> = {
  online: "Online",
  in_class: "In class",
  busy: "Busy",
  offline: "Offline",
  unknown: "Unknown",
};

interface SelectedChat {
  id: string;
  name: string;
  threadId?: string | null;
}

export default function ContactsList() {
  const router = useRouter();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [presence, setPresence] = useState<Record<string, PresenceStatus>>({});
  const [meId, setMeId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [callingId, setCallingId] = useState<string | null>(null);
  const [selected, setSelected] = useState<SelectedChat | null>(null);
  const channelRef = useRef<RealtimeChannel | null>(null);

  // Role-scoped directory (spec §1B) — the old GET /api/contacts logic,
  // run directly against Supabase under the signed-in user's RLS.
  const loadContacts = useCallback(async () => {
    const user = await getSessionUserBrowser();
    if (!user) return;
    const supabase = createClientBrowser();
    const contacts: Contact[] = [];
    const push = (c: Contact) => {
      if (c.id !== user.id && !contacts.some((x) => x.id === c.id)) contacts.push(c);
    };

    if (user.role === "admin") {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, role, full_name, email")
        .order("full_name");
      if (error) return;
      for (const p of data ?? []) {
        push({
          id: p.id as string,
          name: p.full_name as string,
          role: p.role as Role,
          email: p.email as string | null,
          relation:
            p.role === "teacher" ? "Teacher" : p.role === "parent" ? "Parent" : "Admin",
          presence: "unknown",
        });
      }
      setContacts(contacts);
      return;
    }

    if (user.role === "teacher") {
      const { data: classes } = await supabase
        .from("classes")
        .select("student_id")
        .eq("teacher_id", user.id);
      const studentIds = [...new Set((classes ?? []).map((c) => c.student_id as string))];
      if (studentIds.length > 0) {
        const { data: students } = await supabase
          .from("students")
          .select("id, full_name, parent_id")
          .in("id", studentIds);
        const parentIds = [...new Set((students ?? []).map((s) => s.parent_id as string))];
        const { data: parents } =
          parentIds.length > 0
            ? await supabase
                .from("profiles")
                .select("id, role, full_name, email")
                .in("id", parentIds)
            : { data: [] as never[] };
        const parentById = new Map((parents ?? []).map((p) => [p.id as string, p]));
        for (const s of students ?? []) {
          push({
            id: s.id as string,
            name: s.full_name as string,
            role: "student",
            email: null,
            relation: "My student",
            presence: "unknown",
          });
          const parent = parentById.get(s.parent_id as string);
          if (parent) {
            push({
              id: parent.id as string,
              name: parent.full_name as string,
              role: "parent",
              email: parent.email as string | null,
              relation: `Parent of ${s.full_name as string}`,
              presence: "unknown",
            });
          }
        }
      }
      setContacts(contacts);
      return;
    }

    // Parent: only the teachers of their own children.
    const childIds = (user.children ?? []).map((c) => c.id);
    const childById = new Map((user.children ?? []).map((c) => [c.id, c.full_name]));
    if (childIds.length > 0) {
      const { data: classes } = await supabase
        .from("classes")
        .select("teacher_id, student_id")
        .in("student_id", childIds);
      const teacherIds = [...new Set((classes ?? []).map((c) => c.teacher_id as string))];
      const teacherToChildren = new Map<string, string[]>();
      for (const c of classes ?? []) {
        const list = teacherToChildren.get(c.teacher_id as string) ?? [];
        const name = childById.get(c.student_id as string);
        if (name && !list.includes(name)) list.push(name);
        teacherToChildren.set(c.teacher_id as string, list);
      }
      if (teacherIds.length > 0) {
        const { data: teachers } = await supabase
          .from("profiles")
          .select("id, role, full_name, email")
          .in("id", teacherIds);
        for (const t of teachers ?? []) {
          const kids = teacherToChildren.get(t.id as string) ?? [];
          push({
            id: t.id as string,
            name: t.full_name as string,
            role: "teacher",
            email: t.email as string | null,
            relation: `Teacher of ${kids.join(", ")}`,
            presence: "unknown",
          });
        }
      }
    }
    setContacts(contacts);
  }, []);

  const loadThreads = useCallback(async () => {
    try {
      const threads = (await listThreadsBrowser()) as ChatThread[];
      setThreads(threads);
    } catch {
      // Threads unavailable — the contact list still works.
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await Promise.all([loadContacts(), loadThreads()]);
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [loadContacts, loadThreads]);

  // Presence: track myself on "portal-presence" and overlay everyone else's
  // live status on the contact list. No presence table exists by design —
  // presence lives only in this Realtime channel — there is no
  // presence table and no heartbeat endpoint in the static build.
  useEffect(() => {
    const supabase = createClientBrowser();
    let active = true;
    (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user || !active) return;
      setMeId(user.id);
      const ch = supabase.channel("portal-presence", {
        config: { presence: { key: user.id } },
      });
      channelRef.current = ch;
      ch.on("presence", { event: "sync" }, () => {
        const state = ch.presenceState();
        const next: Record<string, PresenceStatus> = {};
        for (const [key, list] of Object.entries(state)) {
          const first = (list as Array<{ status?: PresenceStatus }>)[0];
          if (first?.status) next[key] = first.status;
        }
        setPresence(next);
      });
      ch.subscribe(async (status) => {
        if (status === "SUBSCRIBED") {
          await ch.track({ user_id: user.id, status: "online" });
        }
      });
    })();
    return () => {
      active = false;
      if (channelRef.current) supabase.removeChannel(channelRef.current);
    };
  }, []);

  async function callNow(contact: Contact) {
    setCallingId(contact.id);
    setNotice(null);
    try {
      // Call Now (spec §1B) — the old POST /api/rooms/call logic, run
      // directly against Supabase. P2P only: no server room, no token —
      // the room name + signalling channel are derived locally and the
      // call page mints its own ICE config (see lib/p2p.ts).
      const user = await getSessionUserBrowser();
      if (!user) throw new Error("Not signed in.");
      const supabase = createClientBrowser();
      const targetOnline = presence[contact.id]
        ? presence[contact.id] !== "offline"
        : true;

      // Resolve the target: a profile, or a student (→ their parent's account).
      let targetRole: Role | "student";
      let notifyUserId = contact.id;
      const { data: targetProfile } = await supabase
        .from("profiles")
        .select("id, role, full_name")
        .eq("id", contact.id)
        .single();
      if (targetProfile) {
        targetRole = targetProfile.role as Role;
      } else {
        const { data: student } = await supabase
          .from("students")
          .select("id, full_name, parent_id")
          .eq("id", contact.id)
          .single();
        if (!student) throw new Error("Contact not found");
        targetRole = "student";
        notifyUserId = student.parent_id as string;
      }

      if (!canCall(user, targetRole)) {
        throw new Error("You cannot call this contact");
      }

      // Verify the target is one of the caller's permitted contacts.
      let permitted = false;
      if (user.role === "admin") {
        permitted = true;
      } else if (user.role === "teacher") {
        const { data: classes } = await supabase
          .from("classes")
          .select("student_id")
          .eq("teacher_id", user.id);
        const studentIds = (classes ?? []).map((c) => c.student_id as string);
        if (targetRole === "student") {
          permitted = studentIds.includes(contact.id);
        } else if (targetRole === "parent") {
          const { data: students } = await supabase
            .from("students")
            .select("parent_id")
            .in(
              "id",
              studentIds.length > 0
                ? studentIds
                : ["00000000-0000-0000-0000-000000000000"],
            );
          permitted = (students ?? []).some((s) => s.parent_id === contact.id);
        }
      } else if (user.role === "parent") {
        if (targetRole === "teacher") {
          const childIds = (user.children ?? []).map((c) => c.id);
          const { data } = await supabase
            .from("classes")
            .select("id")
            .eq("teacher_id", contact.id)
            .in(
              "student_id",
              childIds.length > 0 ? childIds : ["00000000-0000-0000-0000-000000000000"],
            )
            .limit(1);
          permitted = (data?.length ?? 0) > 0;
        }
      }
      if (!permitted) {
        throw new Error("You cannot call this contact");
      }

      const roomName = p2pCallRoomName(user.id, contact.id);
      // The signalling channel is derived from the room name (the call
      // page joins `p2pCallChannel(roomName)`); nothing to store server-side.
      void p2pCallChannel(roomName);
      if (!targetOnline) {
        // Missed-call note for the target — best-effort: RLS only lets
        // a user insert a notification for themselves (or an admin for
        // anyone), so a teacher/parent caller's insert fails silently.
        let noted = false;
        try {
          const { error } = await supabase.from("notifications").insert({
            user_id: notifyUserId,
            kind: "message",
            title: `Missed call from ${user.full_name}`,
            body: `${user.full_name} tried to call you while you were offline.`,
            link: `/call?room=${encodeURIComponent(roomName)}&provider=p2p`,
            read: false,
          });
          noted = !error;
        } catch {
          // Never fail the call response on a notification insert.
        }
        setNotice(
          noted
            ? `${contact.name} is offline — a missed-call note was left for them.`
            : `${contact.name} is offline — try again when they are online.`,
        );
      } else {
        // P2P calls join in-portal on /call?room=<roomName> — there is
        // no token; the call page mints its ICE config itself.
        router.push(`/call?room=${encodeURIComponent(roomName)}`);
      }
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Could not start the call.");
    } finally {
      setCallingId(null);
    }
  }

  function openThread(thread: ChatThread) {
    if (thread.type === "staff") {
      setSelected({ id: thread.id, name: thread.title ?? "Staff room", threadId: thread.id });
      return;
    }
    const otherId = thread.participant_ids.find((id) => id !== meId);
    if (!otherId) return;
    const contact = contacts.find((c) => c.id === otherId);
    setSelected({
      id: otherId,
      name: contact?.name ?? "Chat",
      threadId: thread.id,
    });
  }

  if (loading) {
    return <p className="py-8 text-center text-sm text-slate-500">Loading contacts…</p>;
  }

  return (
    <div className="space-y-6">
      {notice ? (
        <div className="rounded-xl border border-gold-200 bg-gold-50 px-4 py-3 text-sm text-gold-700">
          {notice}
        </div>
      ) : null}

      {contacts.length === 0 ? (
        <EmptyState
          title="No contacts yet"
          body="Your teachers will appear here once the admin assigns your children's classes."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {contacts.map((c) => {
            const status: PresenceStatus = presence[c.id] ?? c.presence ?? "unknown";
            const isStudent = c.role === "student";
            return (
              <Card key={c.id}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-bold text-slate-900">{c.name}</p>
                    <p className="text-sm text-slate-500">{c.relation}</p>
                  </div>
                  <span
                    className={`mt-1.5 h-3 w-3 shrink-0 rounded-full ${DOT[status] ?? DOT.unknown}`}
                    title={PRESENCE_LABEL[status] ?? "Unknown"}
                  />
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <Badge tone={c.role === "teacher" ? "green" : c.role === "parent" ? "gold" : "slate"}>
                    {c.role}
                  </Badge>
                  <span className="text-xs text-slate-500">
                    {PRESENCE_LABEL[status] ?? "Unknown"}
                  </span>
                </div>
                {c.email ? (
                  <p className="mt-2 truncate text-xs text-slate-400">{c.email}</p>
                ) : null}
                <div className="mt-4 flex gap-2">
                  <button
                    onClick={() => callNow(c)}
                    disabled={callingId === c.id}
                    className="flex-1 rounded-xl bg-brand-700 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-60"
                  >
                    {callingId === c.id ? "Calling…" : "📞 Call now"}
                  </button>
                  <SecondaryButton
                    onClick={() => setSelected({ id: c.id, name: c.name })}
                    disabled={isStudent}
                    title={
                      isStudent
                        ? "Students have no account of their own — message their parent instead."
                        : "Open chat"
                    }
                    className="flex-1"
                  >
                    💬 Message
                  </SecondaryButton>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {threads.length > 0 ? (
        <div>
          <h2 className="mb-3 text-lg font-bold text-slate-900">Recent chats</h2>
          <div className="space-y-2">
            {threads.map((t) => {
              const otherId = t.participant_ids.find((id) => id !== meId);
              const contact = contacts.find((c) => c.id === otherId);
              const label =
                t.type === "staff"
                  ? t.title ?? "Staff room"
                  : contact?.name ?? "Chat";
              return (
                <button
                  key={t.id}
                  onClick={() => openThread(t)}
                  className="w-full rounded-2xl border border-emerald-100 bg-white px-4 py-3 text-left hover:bg-emerald-50/50"
                >
                  <span className="text-sm font-semibold text-slate-800">{label}</span>
                  {t.last_message ? (
                    <span className="block truncate text-xs text-slate-500">
                      {t.last_message.body || "Attachment"}
                    </span>
                  ) : (
                    <span className="block text-xs text-slate-400">No messages yet</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {selected ? (
        <ChatBox
          otherUserId={selected.id}
          otherUserName={selected.name}
          initialThreadId={selected.threadId ?? null}
          onClose={() => setSelected(null)}
        />
      ) : null}
    </div>
  );
}
