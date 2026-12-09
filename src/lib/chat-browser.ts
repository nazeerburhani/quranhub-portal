// Browser chat helpers — the client-side equivalent of
// GET/POST /api/messages and GET /api/messages/threads.
//
// Every query runs through createClientBrowser() under the signed-in
// user's RLS policies. The permission checks the API routes did in code
// (mayMessage, thread membership, class-thread resolution) are
// reproduced here; RLS enforces them again in the database.
//
// Known RLS limits (same as the old routes — the server client also ran
// under RLS for these tables, so behaviour is unchanged):
// - Notifications are best-effort: the "notifications: insert own or
//   admin" policy only lets a user insert a notification for themselves
//   (or an admin for anyone), so a teacher/parent notifying the other
//   side of a chat silently fails. Sending the message itself is
//   unaffected.
// - An admin can only post into a class thread they are a participant
//   of ("messages: send as self in own thread"). The admin is added as
//   a participant when they create a class thread (see class-threads.ts);
//   for a thread created before that, the admin's message insert fails
//   and sendMessageBrowser throws.
import { createClientBrowser } from "./supabase-browser";
import {
  classIdFromThreadId,
  isClassThreadId,
  resolveClassThreadBrowser,
} from "./class-threads";
import { getSessionUserBrowser } from "./session-browser";
import type { ChatMessage, ChatThread, SessionUser } from "./types";

const ATTACHMENT_TYPES = ["file", "image", "voice"] as const;

export type AttachmentType = (typeof ATTACHMENT_TYPES)[number];

/** Best-effort notification for the other side of a chat — never blocks the send. */
async function notify(userId: string, title: string, body: string): Promise<void> {
  try {
    const supabase = createClientBrowser();
    await supabase.from("notifications").insert({
      user_id: userId,
      kind: "message",
      title,
      body,
      link: "/contacts",
      read: false,
    });
  } catch {
    // Notifications are a nicety; a failed insert must never fail a message.
  }
}

/** Who may this user start a direct chat with? (spec §1B + §3 chat rules) */
async function mayMessage(
  user: SessionUser,
  otherId: string,
): Promise<{ allowed: boolean; reason?: string }> {
  const supabase = createClientBrowser();
  const { data: other } = await supabase
    .from("profiles")
    .select("id, role, full_name")
    .eq("id", otherId)
    .single();
  if (!other) {
    return {
      allowed: false,
      reason:
        "That person does not have a portal account — students are messaged through their parent's account.",
    };
  }
  if (user.role === "admin") return { allowed: true };
  if (user.role === "parent") {
    if (other.role !== "teacher") {
      return { allowed: false, reason: "Parents can only message their children's teachers." };
    }
    const childIds = (user.children ?? []).map((c) => c.id);
    if (childIds.length === 0) {
      return { allowed: false, reason: "No children on this account yet." };
    }
    const { data } = await supabase
      .from("classes")
      .select("id")
      .eq("teacher_id", otherId)
      .in("student_id", childIds)
      .limit(1);
    return (data?.length ?? 0) > 0
      ? { allowed: true }
      : { allowed: false, reason: "You can only message your own children's teachers." };
  }
  if (user.role === "teacher") {
    if (other.role !== "parent") {
      return {
        allowed: false,
        reason: "Teachers can only message their own students' parents.",
      };
    }
    const { data: classes } = await supabase
      .from("classes")
      .select("student_id")
      .eq("teacher_id", user.id);
    const studentIds = (classes ?? []).map((c) => c.student_id as string);
    if (studentIds.length === 0) {
      return { allowed: false, reason: "You have no students assigned yet." };
    }
    const { data: students } = await supabase
      .from("students")
      .select("id")
      .in("id", studentIds)
      .eq("parent_id", otherId)
      .limit(1);
    return (students?.length ?? 0) > 0
      ? { allowed: true }
      : { allowed: false, reason: "You can only message your own students' parents." };
  }
  return { allowed: false, reason: "Not allowed." };
}

/**
 * Messages for a thread the user is in (or admin). A threadId of
 * "class-<uuid>" resolves to the class's real thread row.
 * Throws on "not signed in" / "thread not found" / "not part of this chat".
 */
export async function loadThreadMessagesBrowser(threadIdRaw: string): Promise<ChatMessage[]> {
  const user = await getSessionUserBrowser();
  if (!user) throw new Error("Not signed in");

  let threadId = threadIdRaw;
  if (isClassThreadId(threadIdRaw)) {
    const classId = classIdFromThreadId(threadIdRaw);
    if (!classId) throw new Error("Thread not found");
    threadId = (await resolveClassThreadBrowser(user, classId)).threadId;
  }

  const supabase = createClientBrowser();
  const { data: thread, error } = await supabase
    .from("threads")
    .select("id, type, participant_ids")
    .eq("id", threadId)
    .single();
  if (error || !thread) throw new Error("Thread not found");

  const participants = (thread.participant_ids ?? []) as string[];
  const isStaff = thread.type === "staff";
  const allowed =
    user.role === "admin" ||
    participants.includes(user.id) ||
    (isStaff && user.role === "teacher");
  if (!allowed) throw new Error("You are not part of this chat");

  const { data, error: msgError } = await supabase
    .from("messages")
    .select("*")
    .eq("thread_id", threadId)
    .order("created_at", { ascending: true })
    .limit(200);
  if (msgError) throw new Error(msgError.message);
  return (data ?? []) as ChatMessage[];
}

/**
 * The current user's direct threads with their last message, plus the
 * "staff" thread for teachers/admin. Pass withUserId to return just the
 * direct thread with that user (or null).
 */
export async function listThreadsBrowser(
  withUserId?: string,
): Promise<{ thread: ChatThread | null } | ChatThread[]> {
  const user = await getSessionUserBrowser();
  if (!user) throw new Error("Not signed in");
  const supabase = createClientBrowser();

  const { data, error } = await supabase
    .from("threads")
    .select("*")
    .contains("participant_ids", [user.id])
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  let list = (data ?? []) as ChatThread[];

  if (user.role === "teacher" || user.role === "admin") {
    let staff = list.find((t) => t.type === "staff");
    if (!staff) {
      const { data: staffRows } = await supabase
        .from("threads")
        .select("*")
        .eq("type", "staff")
        .limit(1);
      if (staffRows?.[0]) {
        staff = staffRows[0] as ChatThread;
      } else {
        // First teacher/admin visit creates the staff room (best-effort).
        const { data: created } = await supabase
          .from("threads")
          .insert({ type: "staff", participant_ids: [user.id], title: "Staff room" })
          .select("*")
          .single();
        if (created) staff = created as ChatThread;
      }
    }
    if (staff && !list.some((t) => t.id === staff.id)) list = [staff, ...list];
  }

  if (withUserId) {
    const direct = list.find(
      (t) =>
        t.type === "direct" &&
        t.participant_ids.length === 2 &&
        t.participant_ids.includes(withUserId),
    );
    return { thread: direct ?? null };
  }

  const ids = list.map((t) => t.id);
  const lastByThread = new Map<string, ChatMessage>();
  if (ids.length > 0) {
    const { data: msgs } = await supabase
      .from("messages")
      .select("*")
      .in("thread_id", ids)
      .order("created_at", { ascending: false })
      .limit(200);
    for (const m of (msgs ?? []) as ChatMessage[]) {
      if (!lastByThread.has(m.thread_id)) lastByThread.set(m.thread_id, m);
    }
  }

  return list.map((t) => ({ ...t, last_message: lastByThread.get(t.id) ?? null }));
}

/**
 * Send a message. Creates the direct thread when needed.
 * Throws with a user-facing message when the send is not allowed.
 */
export async function sendMessageBrowser(opts: {
  threadId?: string;
  otherUserId?: string;
  body: string;
  attachmentUrl?: string;
  attachmentType?: AttachmentType;
}): Promise<ChatMessage> {
  const user = await getSessionUserBrowser();
  if (!user) throw new Error("Not signed in");

  const text = opts.body.trim();
  const attachmentUrl = opts.attachmentUrl ?? null;
  const attachmentType =
    opts.attachmentType && (ATTACHMENT_TYPES as readonly string[]).includes(opts.attachmentType)
      ? opts.attachmentType
      : null;
  if (!text && !attachmentUrl) {
    throw new Error("Write a message or attach a file.");
  }

  const supabase = createClientBrowser();
  let threadId: string;
  let notifyIds: string[] = [];

  if (opts.threadId) {
    if (isClassThreadId(opts.threadId)) {
      // In-lesson chat: "class-<uuid>" → the class's real thread row.
      const classId = classIdFromThreadId(opts.threadId);
      if (!classId) throw new Error("Thread not found");
      const resolved = await resolveClassThreadBrowser(user, classId);
      threadId = resolved.threadId;
      notifyIds =
        user.role === "admin"
          ? [resolved.teacherId, resolved.parentId].filter(Boolean) as string[]
          : [resolved.teacherId, resolved.parentId].filter(
              (id): id is string => Boolean(id) && id !== user.id,
            );
    } else {
      // Reply in an existing thread.
      const { data: thread, error } = await supabase
        .from("threads")
        .select("id, type, participant_ids")
        .eq("id", opts.threadId)
        .single();
      if (error || !thread) throw new Error("Thread not found");
      const participants = (thread.participant_ids ?? []) as string[];
      const isStaff = thread.type === "staff";
      const allowed =
        user.role === "admin" ||
        participants.includes(user.id) ||
        (isStaff && user.role === "teacher");
      if (!allowed) throw new Error("You are not part of this chat");
      threadId = thread.id as string;
      if (!isStaff) {
        notifyIds = participants.filter((id) => id !== user.id);
      }
    }
  } else if (opts.otherUserId) {
    // New (or existing) direct thread with another user.
    const otherId = opts.otherUserId;
    if (otherId === user.id) throw new Error("You cannot message yourself.");
    const check = await mayMessage(user, otherId);
    if (!check.allowed) throw new Error(check.reason ?? "Not allowed.");

    const { data: existing } = await supabase
      .from("threads")
      .select("id, participant_ids")
      .eq("type", "direct")
      .contains("participant_ids", [user.id]);
    const found = (existing ?? []).find((t) => {
      const ids = (t.participant_ids ?? []) as string[];
      return ids.length === 2 && ids.includes(otherId);
    });
    if (found) {
      threadId = found.id as string;
    } else {
      const { data: created, error: createError } = await supabase
        .from("threads")
        .insert({
          type: "direct",
          participant_ids: [user.id, otherId],
          title: null,
        })
        .select("id")
        .single();
      if (createError || !created) {
        throw new Error(createError?.message ?? "Could not start the chat.");
      }
      threadId = created.id as string;
    }
    notifyIds = [otherId];
  } else {
    throw new Error("threadId or otherUserId is required");
  }

  const { data: message, error: msgError } = await supabase
    .from("messages")
    .insert({
      thread_id: threadId,
      sender_id: user.id,
      body: text,
      attachment_url: attachmentUrl,
      attachment_type: attachmentType,
    })
    .select("*")
    .single();
  if (msgError || !message) {
    throw new Error(msgError?.message ?? "Could not send the message.");
  }

  for (const id of notifyIds) {
    await notify(id, `New message from ${user.full_name}`, text || "Sent an attachment");
  }

  return message as ChatMessage;
}
