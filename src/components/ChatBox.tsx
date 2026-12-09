"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClientBrowser } from "@/lib/supabase-browser";
import {
  listThreadsBrowser,
  loadThreadMessagesBrowser,
  sendMessageBrowser,
} from "@/lib/chat-browser";
import type { ChatMessage } from "@/lib/types";
import { PrimaryButton } from "./ui";

// 1-to-1 chat: message list + send box + file/image attach (Supabase Storage
// bucket "attachments") + voice-note recording (MediaRecorder → upload).
// Messages go straight to Supabase through lib/chat-browser.ts (the old
// /api/messages route is gone in the static build) — RLS enforces who
// may message whom. Safeguarding (spec §6, v6 decision): the academy
// admin can read teacher ↔ parent/student chats for child safety —
// stated in the note below.
export default function ChatBox({
  otherUserId,
  otherUserName,
  initialThreadId,
  onClose,
}: {
  otherUserId: string;
  otherUserName: string;
  /** Staff-room thread id (group chat) — skips the 1-to-1 thread lookup. */
  initialThreadId?: string | null;
  onClose?: () => void;
}) {
  const [threadId, setThreadId] = useState<string | null>(initialThreadId ?? null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [meId, setMeId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const listRef = useRef<HTMLDivElement>(null);

  const loadMessages = useCallback(async (id: string) => {
    try {
      setMessages(await loadThreadMessagesBrowser(id));
    } catch {
      // History unavailable — the chat box still opens; sending retries below.
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const supabase = createClientBrowser();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!cancelled && user) setMeId(user.id);
      if (initialThreadId) {
        await loadMessages(initialThreadId);
        return;
      }
      const { thread } = (await listThreadsBrowser(otherUserId)) as {
        thread: { id: string } | null;
      };
      if (!thread || cancelled) return;
      setThreadId(thread.id);
      await loadMessages(thread.id);
    })();
    return () => {
      cancelled = true;
    };
  }, [otherUserId, initialThreadId, loadMessages]);

  // Light polling — keeps the chat fresh without depending on a Realtime
  // publication for the chat tables.
  useEffect(() => {
    if (!threadId) return;
    const t = setInterval(() => loadMessages(threadId), 8000);
    return () => clearInterval(t);
  }, [threadId, loadMessages]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages]);

  async function sendMessage(payload: {
    body: string;
    attachmentUrl?: string;
    attachmentType?: "file" | "image" | "voice";
  }) {
    setSending(true);
    setError(null);
    try {
      const msg = await sendMessageBrowser({
        threadId: threadId ?? undefined,
        otherUserId,
        body: payload.body,
        attachmentUrl: payload.attachmentUrl,
        attachmentType: payload.attachmentType,
      });
      setThreadId(msg.thread_id);
      setMessages((prev) => [...prev, msg]);
      setBody("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send the message.");
    } finally {
      setSending(false);
    }
  }

  async function uploadFile(file: File): Promise<{
    url: string;
    type: "file" | "image" | "voice";
  }> {
    const supabase = createClientBrowser();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) throw new Error("Not signed in.");
    const path = `${user.id}/${Date.now()}-${file.name}`;
    const { error } = await supabase.storage.from("attachments").upload(path, file);
    if (error) throw new Error(error.message);
    // The `attachments` bucket is private (see migration 001) — attachments
    // are shared as 1-hour signed URLs, not public links.
    const { data, error: signError } = await supabase.storage
      .from("attachments")
      .createSignedUrl(path, 3600);
    if (signError || !data) throw new Error(signError?.message ?? "Could not sign attachment URL.");
    const type = file.type.startsWith("image/")
      ? "image"
      : file.type.startsWith("audio/")
        ? "voice"
        : "file";
    return { url: data.signedUrl, type };
  }

  async function handleAttach(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const { url, type } = await uploadFile(file);
      await sendMessage({
        body: body.trim() || file.name,
        attachmentUrl: url,
        attachmentType: type,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  }

  async function toggleRecording() {
    if (recording) {
      recorderRef.current?.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setRecording(false);
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        if (blob.size === 0) return;
        setUploading(true);
        try {
          const file = new File([blob], `voice-note-${Date.now()}.webm`, {
            type: "audio/webm",
          });
          const { url } = await uploadFile(file);
          await sendMessage({
            body: "Voice note",
            attachmentUrl: url,
            attachmentType: "voice",
          });
        } catch (err) {
          setError(
            err instanceof Error ? err.message : "Voice note upload failed.",
          );
        } finally {
          setUploading(false);
        }
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      setError(
        "Microphone access was blocked — allow microphone access to record a voice note.",
      );
    }
  }

  return (
    <div className="flex flex-col rounded-2xl border border-emerald-100 bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-emerald-100 px-4 py-3">
        <p className="font-bold text-slate-900">{otherUserName}</p>
        {onClose ? (
          <button
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-sm font-semibold text-slate-500 hover:bg-slate-100"
          >
            Close ✕
          </button>
        ) : null}
      </div>

      <p className="border-b border-gold-100 bg-gold-50 px-4 py-2 text-xs text-gold-700">
        Chats are visible to the academy admin for child safety (see privacy
        note).
      </p>

      <div
        ref={listRef}
        className="max-h-96 flex-1 space-y-2 overflow-y-auto px-4 py-3"
      >
        {messages.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-400">
            No messages yet — say hello to {otherUserName}.
          </p>
        ) : (
          messages.map((msg) => {
            const mine = meId != null && msg.sender_id === meId;
            return (
              <div key={msg.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${
                    mine
                      ? "bg-brand-700 text-white"
                      : "bg-slate-100 text-slate-800"
                  }`}
                >
                  {msg.body ? <p className="whitespace-pre-wrap">{msg.body}</p> : null}
                  <Attachment msg={msg} />
                  <p
                    className={`mt-1 text-[10px] ${
                      mine ? "text-emerald-100" : "text-slate-400"
                    }`}
                  >
                    {new Date(msg.created_at).toLocaleString()}
                  </p>
                </div>
              </div>
            );
          })
        )}
      </div>

      {error ? (
        <p className="border-t border-red-100 bg-red-50 px-4 py-2 text-xs text-red-700">
          {error}
        </p>
      ) : null}

      <div className="flex items-center gap-2 border-t border-emerald-100 px-3 py-3">
        <input
          ref={fileRef}
          type="file"
          className="hidden"
          onChange={handleAttach}
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={uploading || sending}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          title="Attach a file or photo"
        >
          📎
        </button>
        <button
          type="button"
          onClick={toggleRecording}
          disabled={uploading || sending}
          className={`rounded-xl border px-3 py-2 text-sm font-semibold disabled:opacity-60 ${
            recording
              ? "border-red-300 bg-red-50 text-red-700"
              : "border-slate-300 text-slate-700 hover:bg-slate-50"
          }`}
          title={recording ? "Stop recording" : "Record a voice note"}
        >
          {recording ? "⏹ Stop" : "🎙️"}
        </button>
        <input
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && body.trim()) sendMessage({ body: body.trim() });
          }}
          placeholder="Write a message…"
          className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500"
        />
        <PrimaryButton
          onClick={() => body.trim() && sendMessage({ body: body.trim() })}
          disabled={sending || uploading || !body.trim()}
        >
          {uploading ? "Uploading…" : "Send"}
        </PrimaryButton>
      </div>
    </div>
  );
}

function Attachment({ msg }: { msg: ChatMessage }) {
  if (!msg.attachment_url) return null;
  if (msg.attachment_type === "image") {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={msg.attachment_url}
        alt="Shared image"
        className="mt-1 max-w-full rounded-lg"
      />
    );
  }
  if (msg.attachment_type === "voice") {
    return <audio controls src={msg.attachment_url} className="mt-1 w-full" />;
  }
  return (
    <a
      href={msg.attachment_url}
      target="_blank"
      rel="noreferrer"
      className="mt-1 inline-block text-xs font-semibold underline"
    >
      Download attachment
    </a>
  );
}
