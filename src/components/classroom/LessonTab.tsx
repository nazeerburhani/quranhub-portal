// Document tab (MyTutor style): the 77 interactive Noorani Qaida lessons
// from quranhub.online, shown inside the classroom.
//
// Leading Mode: when the teacher has it on, changing the lesson here moves
// the student's tab to the same lesson (channel `classroom-<id>-lesson`).
// The student picks freely only when Leading Mode is off.
//
// The lesson loads in an iframe. Some browsers/servers refuse framing
// (X-Frame-Options) and that failure is silent — there is no reliable way to
// detect it — so the "Open lesson on quranhub.online" link is always shown
// as the fallback, not only on error.
//
// "Annotate" (teacher) overlays the whiteboard on this tab so the teacher can
// draw over the lesson, Zoom-annotation style. The overlay is TRANSPARENT
// (C5): the ink draws on top of the lesson instead of hiding it behind a
// white sheet. True ink-over-a-live-screen-share is impossible in browser
// WebRTC without capturing the share into a canvas — this overlay over the
// lesson/document is the substitute, and the UI says so.
"use client";

import { useEffect, useRef, useState } from "react";
import { createClientBrowser } from "@/lib/supabase-browser";
import { sendMessageBrowser } from "@/lib/chat-browser";
import Whiteboard from "./Whiteboard";

interface LessonTabProps {
  classId: string;
  userId: string;
  userName: string;
  isTeacher: boolean;
  /** Leading Mode on: the teacher's lesson choice follows to the student. */
  leading: boolean;
  canDraw: boolean;
}

const TOTAL_LESSONS = 77;

export default function LessonTab({ classId, userId, userName, isTeacher, leading, canDraw }: LessonTabProps) {
  const [lesson, setLesson] = useState(1);
  const [annotate, setAnnotate] = useState(false);
  const [iframeBlocked, setIframeBlocked] = useState(false);
  const channelRef = useRef<ReturnType<ReturnType<typeof createClientBrowser>["channel"]> | null>(null);
  const leadingRef = useRef(leading);
  leadingRef.current = leading;

  const lessonUrl = `https://quranhub.online/qaida/lesson-${lesson}`;

  // Follow the teacher's lesson choice (student side) / broadcast it (teacher).
  useEffect(() => {
    const supabase = createClientBrowser();
    const channel = supabase.channel(`classroom-${classId}-lesson`);
    channelRef.current = channel;
    channel
      .on("broadcast", { event: "lesson" }, ({ payload }) => {
        const p = payload as { lesson?: number; from?: string };
        if (typeof p.lesson === "number" && p.from !== userId) {
          setLesson(Math.min(Math.max(1, p.lesson), TOTAL_LESSONS));
        }
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
      channelRef.current = null;
    };
  }, [classId, userId]);

  const pickLesson = (n: number) => {
    const next = Math.min(Math.max(1, n), TOTAL_LESSONS);
    setLesson(next);
    setIframeBlocked(false);
    if (isTeacher && leadingRef.current) {
      void channelRef.current?.send({
        type: "broadcast",
        event: "lesson",
        payload: { lesson: next, from: userId },
      });
    }
  };

  const [shareState, setShareState] = useState<"idle" | "copied" | "failed">("idle");

  // Share this lesson: post its link into the in-lesson chat (same channel
  // the Chat tab listens on, `classroom-<id>-chat`, + saved to the class
  // thread history) and copy the link to the clipboard.
  const shareLesson = async () => {
    const text = `📖 Noorani Qaida — Lesson ${lesson}: ${lessonUrl}`;
    const line = {
      id: `${userId}-share-${Date.now()}`,
      senderId: userId,
      senderName: userName,
      body: text,
      at: Date.now(),
    };
    const supabase = createClientBrowser();
    const channel = supabase.channel(`classroom-${classId}-chat`);
    const sendShare = () => {
      void channel.send({ type: "broadcast", event: "message", payload: line });
    };
    // If the Chat tab already subscribed this channel, send at once;
    // otherwise send when the subscription lands. The chat dedupes by id,
    // so a double send shows only once.
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") sendShare();
    });
    sendShare();
    // Persist to the class thread so it is still there when the chat tab
    // opens later (best-effort — the live broadcast already went out).
    try {
      await sendMessageBrowser({ threadId: `class-${classId}`, body: text });
    } catch {
      /* live chat got it; history is best-effort */
    }
    try {
      await navigator.clipboard.writeText(lessonUrl);
      setShareState("copied");
    } catch {
      setShareState("failed");
    }
    setTimeout(() => setShareState("idle"), 3000);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-3 py-2">
        <label htmlFor="qaida-lesson" className="text-xs font-semibold text-slate-500">
          Noorani Qaida lesson
        </label>
        <select
          id="qaida-lesson"
          value={lesson}
          onChange={(e) => pickLesson(Number(e.target.value))}
          className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm font-semibold text-slate-800"
        >
          {Array.from({ length: TOTAL_LESSONS }, (_, i) => (
            <option key={i + 1} value={i + 1}>
              Lesson {i + 1}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => pickLesson(lesson - 1)}
          disabled={lesson <= 1}
          className="rounded-lg border border-slate-200 px-2 py-1 text-sm font-semibold text-slate-700 hover:bg-emerald-50 disabled:opacity-40"
        >
          ← Prev
        </button>
        <button
          type="button"
          onClick={() => pickLesson(lesson + 1)}
          disabled={lesson >= TOTAL_LESSONS}
          className="rounded-lg border border-slate-200 px-2 py-1 text-sm font-semibold text-slate-700 hover:bg-emerald-50 disabled:opacity-40"
        >
          Next →
        </button>
        <button
          type="button"
          onClick={() => void shareLesson()}
          title="Post this lesson's link into the class chat and copy it"
          className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-emerald-50"
        >
          {shareState === "copied"
            ? "✓ Link copied + shared"
            : shareState === "failed"
              ? "Shared — copy failed"
              : "Share lesson"}
        </button>
        {isTeacher ? (
          <button
            type="button"
            onClick={() => setAnnotate((a) => !a)}
            title="Draw over the lesson — the ink sits on top of the lesson, it does not hide it"
            className={`ml-auto rounded-lg border px-2.5 py-1 text-xs font-semibold ${
              annotate
                ? "border-gold-500 bg-gold-100 text-gold-700"
                : "border-slate-200 bg-white text-slate-700 hover:bg-emerald-50"
            }`}
          >
            {annotate ? "Annotate: on — hide" : "Annotate"}
          </button>
        ) : null}
      </div>

      <p className="border-b border-slate-100 bg-emerald-50/60 px-3 py-1.5 text-xs text-emerald-800">
        Share this tab in the video call so your student sees the same lesson.{" "}
        <a href={lessonUrl} target="_blank" rel="noreferrer" className="font-semibold underline">
          Open lesson on quranhub.online
        </a>
        {iframeBlocked ? " — the lesson could not be shown here, please use the link." : ""}
      </p>

      <div className="relative min-h-[420px] flex-1">
        <iframe
          key={lesson}
          src={lessonUrl}
          title={`Noorani Qaida — Lesson ${lesson}`}
          onError={() => setIframeBlocked(true)}
          className="absolute inset-0 h-full w-full border-0 bg-white"
          allow="fullscreen"
        />
        {annotate ? (
          <div className="absolute inset-0 z-10">
            <Whiteboard
              classId={classId}
              userId={userId}
              userName={userName}
              isTeacher={isTeacher}
              canDraw={canDraw}
              transparent
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
