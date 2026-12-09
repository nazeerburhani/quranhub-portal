// Reactions — 👍 ❤️ 🎉 and Yes / No. Sent over the Supabase Realtime
// broadcast channel `classroom-<id>-signals` and shown as floating badges
// over the video area (they fade after a few seconds).
// Render this component INSIDE the relative video wrapper so the badge layer
// overlays the video; the buttons sit at the bottom-left of the video.
"use client";

import { useEffect, useRef, useState } from "react";
import { createClientBrowser } from "@/lib/supabase-browser";

interface ReactionsProps {
  classId: string;
  userName: string;
}

interface FloatingReaction {
  id: string;
  emoji: string;
  from: string;
  x: number; // percent across the video
}

const REACTIONS = [
  { emoji: "👍", label: "Thumbs up" },
  { emoji: "❤️", label: "Love" },
  { emoji: "🎉", label: "Celebrate" },
  { emoji: "Yes", label: "Yes" },
  { emoji: "No", label: "No" },
] as const;

export default function Reactions({ classId, userName }: ReactionsProps) {
  const [floating, setFloating] = useState<FloatingReaction[]>([]);
  const channelRef = useRef<ReturnType<ReturnType<typeof createClientBrowser>["channel"]> | null>(null);

  useEffect(() => {
    const supabase = createClientBrowser();
    const channel = supabase.channel(`classroom-${classId}-signals`);
    channelRef.current = channel;
    channel
      .on("broadcast", { event: "reaction" }, ({ payload }) => {
        const p = payload as { emoji?: string; from?: string };
        if (!p.emoji || typeof p.emoji !== "string") return;
        const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        setFloating((prev) => [
          ...prev.slice(-7),
          { id, emoji: p.emoji as string, from: p.from ?? "Guest", x: 8 + Math.random() * 80 },
        ]);
        setTimeout(() => {
          setFloating((prev) => prev.filter((r) => r.id !== id));
        }, 3500);
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
      channelRef.current = null;
    };
  }, [classId]);

  const send = (emoji: string) => {
    void channelRef.current?.send({
      type: "broadcast",
      event: "reaction",
      payload: { emoji, from: userName },
    });
  };

  return (
    <>
      {/* Floating badges over the video (pointer-events none). */}
      <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden" aria-hidden="true">
        {floating.map((r) => (
          <span
            key={r.id}
            className="absolute bottom-6 animate-bounce rounded-full bg-white/90 px-2.5 py-1 text-lg shadow"
            style={{ left: `${r.x}%` }}
            title={r.from}
          >
            {r.emoji}
          </span>
        ))}
      </div>
      {/* Buttons, bottom-left over the video. */}
      <div className="absolute bottom-2 left-2 z-20 flex gap-1.5">
        {REACTIONS.map((r) => (
          <button
            key={r.emoji}
            type="button"
            onClick={() => send(r.emoji)}
            title={r.label}
            aria-label={`Send reaction: ${r.label}`}
            className="rounded-full bg-white/90 px-2.5 py-1 text-sm font-semibold text-slate-800 shadow hover:bg-white"
          >
            {r.emoji}
          </button>
        ))}
      </div>
    </>
  );
}
