// In-lesson chat (teacher ↔ own student only).
// Live over Supabase Realtime broadcast channel `classroom-<id>-chat`, and
// persisted directly in Supabase through lib/chat-browser.ts (the old
// POST /api/messages route is gone in the static build) — the class
// thread (`class-<id>`) resolves to the class's real thread row
// (migration 005 + lib/class-threads.ts).
// File/image attach (P0 #1): up to 10 MB per file (the Storage free tier
// is 1 GB total). Attachments are stored by STORAGE PATH, not by signed
// URL — a signed URL dies after an hour, but class history must stay
// readable; the path is re-signed on demand when a message renders.
// Chat export (P2 #16): teacher/admin can download the class thread as
// a .txt file.
// Admins can audit this chat (spec v7 §6); that is stated in the parent
// privacy note, not enforced here.
"use client";

import { useEffect, useRef, useState } from "react";
import { createClientBrowser } from "@/lib/supabase-browser";
import { loadThreadMessagesBrowser, sendMessageBrowser } from "@/lib/chat-browser";

/** 10 MB per file — the Storage free tier is 1 GB total. */
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

interface InLessonChatProps {
  classId: string;
  userId: string;
  userName: string;
  /** Teacher (or admin) — shows the Export chat button. */
  canExport?: boolean;
}

interface ChatLine {
  id: string;
  senderId: string;
  senderName: string;
  body: string;
  at: number;
  attachmentUrl?: string | null;
  attachmentType?: "file" | "image" | "voice" | null;
}

/** Renders one attachment. `attachmentUrl` is a Storage path
 * ("class-chat/<classId>/…") — signed on demand — or, for messages
 * stored before this change, a full signed URL (used as-is). */
function LessonAttachment({ line }: { line: ChatLine }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const raw = line.attachmentUrl ?? null;
  useEffect(() => {
    if (!raw) return;
    if (raw.startsWith("http")) {
      setUrl(raw);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const supabase = createClientBrowser();
        const { data, error } = await supabase.storage
          .from("attachments")
          .createSignedUrl(raw, 3600);
        if (!cancelled && !error && data) setUrl(data.signedUrl);
        else if (!cancelled) setFailed(true);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [raw]);

  if (!raw) return null;
  if (line.attachmentType === "image") {
    if (failed) return <p className="mt-1 text-xs text-slate-400">Image no longer available.</p>;
    if (!url) return <p className="mt-1 text-xs text-slate-400">Loading image…</p>;
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt={line.body || "Shared image"} className="mt-1 max-w-full rounded-lg" />;
  }
  if (line.attachmentType === "voice") {
    if (failed) return <p className="mt-1 text-xs text-slate-400">Voice note no longer available.</p>;
    if (!url) return <p className="mt-1 text-xs text-slate-400">Loading voice note…</p>;
    return <audio controls src={url} className="mt-1 w-full" />;
  }
  if (failed) return <p className="mt-1 text-xs text-slate-400">Attachment no longer available.</p>;
  if (!url) return <p className="mt-1 text-xs text-slate-400">Loading attachment…</p>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="mt-1 inline-block text-xs font-semibold underline"
    >
      ⬇ {line.body || "Download attachment"}
    </a>
  );
}

export default function InLessonChat({ classId, userId, userName, canExport }: InLessonChatProps) {
  const [messages, setMessages] = useState<ChatLine[]>([]);
  const [draft, setDraft] = useState("");
  const [persistFailed, setPersistFailed] = useState(false);
  const [loadedHistory, setLoadedHistory] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const channelRef = useRef<ReturnType<ReturnType<typeof createClientBrowser>["channel"]> | null>(null);

  const threadId = `class-${classId}`;

  // Load past messages from the class thread (best-effort).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const rows = await loadThreadMessagesBrowser(threadId);
        if (cancelled) return;
        const lines: ChatLine[] = rows.map((m) => ({
          id: m.id,
          senderId: m.sender_id,
          senderName: m.sender?.full_name ?? "Teacher",
          body: m.body,
          at: m.created_at ? Date.parse(m.created_at) : Date.now(),
          attachmentUrl: m.attachment_url,
          attachmentType: m.attachment_type,
        }));
        setMessages(lines);
      } catch {
        // History unavailable — live chat below still works.
      } finally {
        if (!cancelled) setLoadedHistory(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [threadId]);

  // Live broadcast.
  useEffect(() => {
    const supabase = createClientBrowser();
    const channel = supabase.channel(`classroom-${classId}-chat`);
    channelRef.current = channel;
    channel
      .on("broadcast", { event: "message" }, ({ payload }) => {
        const p = payload as ChatLine;
        if (!p.body || typeof p.body !== "string") return;
        setMessages((prev) => {
          if (prev.some((m) => m.id === p.id)) return prev;
          return [...prev, p];
        });
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
      channelRef.current = null;
    };
  }, [classId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const persist = async (line: ChatLine) => {
    try {
      await sendMessageBrowser({
        threadId,
        body: line.body,
        attachmentUrl: line.attachmentUrl ?? undefined,
        attachmentType: line.attachmentType ?? undefined,
      });
    } catch {
      setPersistFailed(true);
    }
  };

  const send = async () => {
    const body = draft.trim();
    if (!body) return;
    const line: ChatLine = {
      id: `${userId}-${Date.now()}`,
      senderId: userId,
      senderName: userName,
      body,
      at: Date.now(),
    };
    setMessages((prev) => [...prev, line]);
    setDraft("");
    void channelRef.current?.send({ type: "broadcast", event: "message", payload: line });
    await persist(line);
  };

  const attach = async (file: File) => {
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setUploadError("That file is over the 10 MB limit — send a smaller file.");
      return;
    }
    setUploading(true);
    setUploadError(null);
    try {
      const supabase = createClientBrowser();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Not signed in.");
      const safeName = file.name.replace(/[^A-Za-z0-9._-]+/g, "_");
      const path = `class-chat/${classId}/${user.id}/${Date.now()}-${safeName}`;
      const { error } = await supabase.storage.from("attachments").upload(path, file);
      if (error) throw new Error(error.message);
      const type = file.type.startsWith("image/")
        ? ("image" as const)
        : file.type.startsWith("audio/")
          ? ("voice" as const)
          : ("file" as const);
      const line: ChatLine = {
        id: `${userId}-attach-${Date.now()}`,
        senderId: userId,
        senderName: userName,
        body: file.name,
        at: Date.now(),
        attachmentUrl: path,
        attachmentType: type,
      };
      setMessages((prev) => [...prev, line]);
      void channelRef.current?.send({ type: "broadcast", event: "message", payload: line });
      await persist(line);
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  };

  const exportChat = async () => {
    setExporting(true);
    try {
      const rows = await loadThreadMessagesBrowser(threadId).catch(() => []);
      const lines = rows.map((m) => {
        const at = m.created_at ? new Date(m.created_at).toLocaleString("en-GB") : "";
        const sender = m.sender?.full_name ?? m.sender_id ?? "Unknown";
        const attach = typeof m.attachment_url === "string" ? ` [attachment: ${m.attachment_url}]` : "";
        return `[${at}] ${sender}: ${m.body ?? ""}${attach}`;
      });
      const blob = new Blob([lines.join("\n") || "No messages in this class chat yet.\n"], {
        type: "text/plain",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `class-chat-${classId}.txt`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      {canExport ? (
        <div className="flex items-center justify-between border-b border-slate-200 bg-white px-3 py-2">
          <p className="text-xs font-semibold text-slate-500">Class chat</p>
          <button
            type="button"
            onClick={() => void exportChat()}
            disabled={exporting}
            className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            title="Download this class chat as a .txt file"
          >
            {exporting ? "Exporting…" : "⬇ Export chat (.txt)"}
          </button>
        </div>
      ) : null}
      <div className="min-h-[300px] flex-1 space-y-2 overflow-y-auto px-3 py-3">
        {messages.length === 0 && loadedHistory ? (
          <p className="text-center text-sm text-slate-400">
            No messages yet — say salaam to start the lesson chat.
          </p>
        ) : null}
        {messages.map((m) => {
          const mine = m.senderId === userId;
          return (
            <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
              <div
                className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${
                  mine ? "bg-brand-700 text-white" : "bg-slate-100 text-slate-800"
                }`}
              >
                {!mine ? <p className="text-[11px] font-semibold text-emerald-700">{m.senderName}</p> : null}
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
                <LessonAttachment line={m} />
                <p className={`mt-0.5 text-right text-[10px] ${mine ? "text-emerald-100" : "text-slate-400"}`}>
                  {new Date(m.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </p>
              </div>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>
      {persistFailed ? (
        <p className="border-t border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-800">
          Live chat is working, but messages are not being saved to history right now.
        </p>
      ) : null}
      {uploadError ? (
        <p className="border-t border-red-100 bg-red-50 px-3 py-1.5 text-xs text-red-700">{uploadError}</p>
      ) : null}
      <div className="flex gap-2 border-t border-slate-200 bg-white p-2">
        <input
          ref={fileRef}
          type="file"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void attach(file);
          }}
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={uploading}
          title="Attach a file or photo (max 10 MB)"
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
        >
          📎
        </button>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void send();
          }}
          placeholder="Write a message…"
          aria-label="Chat message"
          className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-600"
        />
        <button
          type="button"
          onClick={() => void send()}
          disabled={!draft.trim() || uploading}
          className="rounded-xl bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
        >
          {uploading ? "Uploading…" : "Send"}
        </button>
      </div>
    </div>
  );
}
