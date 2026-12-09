// Hand raise — the student raises a hand without speaking; the teacher sees
// an ordered queue (first raised, first shown). State travels over Supabase
// Realtime broadcast channel `classroom-<id>-signals`.
"use client";

import { useEffect, useRef, useState } from "react";
import { createClientBrowser } from "@/lib/supabase-browser";

interface HandRaiseProps {
  classId: string;
  isTeacher: boolean;
  userId: string;
  userName: string;
  onQueueChange?: (count: number) => void;
}

interface RaisedHand {
  userId: string;
  name: string;
  at: number;
}

export default function HandRaise({ classId, isTeacher, userId, userName, onQueueChange }: HandRaiseProps) {
  const [queue, setQueue] = useState<RaisedHand[]>([]);
  const channelRef = useRef<ReturnType<ReturnType<typeof createClientBrowser>["channel"]> | null>(null);
  const onQueueChangeRef = useRef(onQueueChange);
  onQueueChangeRef.current = onQueueChange;

  const iRaised = queue.some((h) => h.userId === userId);
  const myPosition = queue.findIndex((h) => h.userId === userId) + 1;

  useEffect(() => {
    const supabase = createClientBrowser();
    const channel = supabase.channel(`classroom-${classId}-signals`);
    channelRef.current = channel;
    channel
      .on("broadcast", { event: "hand-raise" }, ({ payload }) => {
        const p = payload as RaisedHand;
        if (!p.userId || !p.name) return;
        setQueue((prev) => {
          if (prev.some((h) => h.userId === p.userId)) return prev;
          return [...prev, p].sort((a, b) => a.at - b.at);
        });
      })
      .on("broadcast", { event: "hand-lower" }, ({ payload }) => {
        const p = payload as { userId?: string };
        if (!p.userId) return;
        setQueue((prev) => prev.filter((h) => h.userId !== p.userId));
      })
      .on("broadcast", { event: "hand-clear" }, () => setQueue([]))
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
      channelRef.current = null;
    };
  }, [classId]);

  useEffect(() => {
    onQueueChangeRef.current?.(queue.length);
  }, [queue.length]);

  const raise = () => {
    const hand: RaisedHand = { userId, name: userName, at: Date.now() };
    setQueue((prev) => (prev.some((h) => h.userId === userId) ? prev : [...prev, hand]));
    void channelRef.current?.send({ type: "broadcast", event: "hand-raise", payload: hand });
  };

  const lower = (targetId: string) => {
    setQueue((prev) => prev.filter((h) => h.userId !== targetId));
    void channelRef.current?.send({ type: "broadcast", event: "hand-lower", payload: { userId: targetId } });
  };

  if (isTeacher) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white px-3 py-2">
        <p className="text-xs font-semibold text-slate-500">
          ✋ Raised hands {queue.length > 0 ? `(${queue.length})` : ""}
        </p>
        {queue.length === 0 ? (
          <p className="mt-0.5 text-xs text-slate-400">No hands raised.</p>
        ) : (
          <ol className="mt-1 space-y-1">
            {queue.map((h, i) => (
              <li key={h.userId} className="flex items-center justify-between gap-2 text-sm">
                <span className="text-slate-800">
                  <span className="font-semibold">{i + 1}.</span> {h.name}
                  <span className="text-xs text-slate-400">
                    {" "}
                    · {new Date(h.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => lower(h.userId)}
                  className="rounded-lg border border-slate-300 px-2 py-0.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Lower
                </button>
              </li>
            ))}
          </ol>
        )}
        {queue.length > 0 ? (
          <button
            type="button"
            onClick={() => {
              setQueue([]);
              void channelRef.current?.send({ type: "broadcast", event: "hand-clear", payload: {} });
            }}
            className="mt-1 text-xs font-semibold text-slate-500 underline"
          >
            Clear all
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div>
      {iRaised ? (
        <div className="flex items-center gap-2">
          <span className="rounded-xl bg-gold-100 px-3 py-2 text-sm font-semibold text-gold-700">
            ✋ Hand raised — you are #{myPosition} in line
          </span>
          <button
            type="button"
            onClick={() => lower(userId)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Lower hand
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={raise}
          className="rounded-xl border border-gold-500 bg-white px-3 py-2 text-sm font-semibold text-gold-700 hover:bg-gold-100"
        >
          ✋ Raise hand
        </button>
      )}
    </div>
  );
}
