// Live polls / quizzes in the classroom.
// The teacher creates a quick question ("Which letter is this?") with 2–4
// options and one correct answer. The student answers; results are shown
// live to the teacher, and to the student after they have answered.
// State travels over Supabase Realtime broadcast channel `classroom-<id>-polls`.
// Closing a poll stores the result in `poll_results` (P1 #10) so the
// outcome shows on the class detail page after the class.
"use client";

import { useEffect, useRef, useState } from "react";
import { createClientBrowser } from "@/lib/supabase-browser";
import { getSessionUserBrowser } from "@/lib/session-browser";

interface PollsProps {
  classId: string;
  isTeacher: boolean;
  userName: string;
}

interface Poll {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  createdBy: string;
  createdAt: number;
}

export default function Polls({ classId, isTeacher, userName }: PollsProps) {
  const [activePoll, setActivePoll] = useState<Poll | null>(null);
  // The broadcast handlers are registered once, so they read the active poll
  // through a ref instead of a stale state closure.
  const activePollRef = useRef<Poll | null>(null);
  useEffect(() => {
    activePollRef.current = activePoll;
  }, [activePoll]);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [myAnswer, setMyAnswer] = useState<number | null>(null);
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState<string[]>(["", "", "", ""]);
  const [correctIndex, setCorrectIndex] = useState(0);
  const channelRef = useRef<ReturnType<ReturnType<typeof createClientBrowser>["channel"]> | null>(null);

  useEffect(() => {
    const supabase = createClientBrowser();
    const channel = supabase.channel(`classroom-${classId}-polls`);
    channelRef.current = channel;
    channel
      .on("broadcast", { event: "poll-created" }, ({ payload }) => {
        const p = payload as Poll;
        if (p.id && Array.isArray(p.options)) {
          setActivePoll(p);
          setAnswers({});
          setMyAnswer(null);
        }
      })
      .on("broadcast", { event: "poll-answer" }, ({ payload }) => {
        const p = payload as { pollId?: string; optionIndex?: number };
        if (typeof p.optionIndex !== "number") return;
        setAnswers((prev) => {
          const current = activePollRef.current;
          if (current && p.pollId !== current.id) return prev;
          return { ...prev, [p.optionIndex as number]: (prev[p.optionIndex as number] ?? 0) + 1 };
        });
      })
      .on("broadcast", { event: "poll-closed" }, ({ payload }) => {
        const p = payload as { pollId?: string };
        setActivePoll((prev) => (prev && prev.id === p.pollId ? null : prev));
        setAnswers({});
        setMyAnswer(null);
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
      channelRef.current = null;
    };
  }, [classId]);

  const totalAnswers = Object.values(answers).reduce((a, b) => a + b, 0);

  const createPoll = () => {
    const cleanOptions = options.map((o) => o.trim()).filter((o) => o.length > 0);
    if (!question.trim() || cleanOptions.length < 2) return;
    const poll: Poll = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      question: question.trim(),
      options: cleanOptions.slice(0, 4),
      correctIndex: Math.min(correctIndex, cleanOptions.length - 1),
      createdBy: userName,
      createdAt: Date.now(),
    };
    setActivePoll(poll);
    setAnswers({});
    setMyAnswer(null);
    setQuestion("");
    setOptions(["", "", "", ""]);
    setCorrectIndex(0);
    void channelRef.current?.send({ type: "broadcast", event: "poll-created", payload: poll });
  };

  const answer = (optionIndex: number) => {
    if (!activePoll || myAnswer !== null) return;
    setMyAnswer(optionIndex);
    setAnswers((prev) => ({ ...prev, [optionIndex]: (prev[optionIndex] ?? 0) + 1 }));
    void channelRef.current?.send({
      type: "broadcast",
      event: "poll-answer",
      payload: { pollId: activePoll.id, optionIndex },
    });
  };

  const closePoll = () => {
    if (!activePoll) return;
    void channelRef.current?.send({
      type: "broadcast",
      event: "poll-closed",
      payload: { pollId: activePoll.id },
    });
    // Store the result so it survives the class (P1 #10) — best-effort,
    // the live poll already closed either way. Direct Supabase insert
    // (the old POST /api/polls route is gone in the static build).
    const poll = activePoll;
    const result = { ...answers };
    void (async () => {
      try {
        const user = await getSessionUserBrowser();
        if (!user) return;
        if (user.role !== "admin" && user.role !== "teacher") return;
        const supabase = createClientBrowser();
        const { data: cls } = await supabase
          .from("classes")
          .select("teacher_id")
          .eq("id", classId)
          .maybeSingle();
        if (!cls) return;
        if (user.role === "teacher" && (cls as { teacher_id: string }).teacher_id !== user.id) {
          return;
        }
        const total = Object.values(result).reduce((a, b) => a + b, 0);
        await supabase.from("poll_results").insert({
          class_id: classId,
          question: poll.question,
          options: poll.options,
          correct_index: poll.correctIndex,
          answers: result,
          total,
          created_by: user.id,
        });
      } catch {
        /* stored results are a bonus — the class detail page shows them when they save */
      }
    })();
    setActivePoll(null);
    setAnswers({});
    setMyAnswer(null);
  };

  const showResults = isTeacher || myAnswer !== null;

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      {isTeacher ? (
        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <p className="text-sm font-semibold text-slate-800">New quick poll / quiz</p>
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder='Question — e.g. "Which letter is this?"'
            aria-label="Poll question"
            className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-600"
          />
          <div className="mt-2 space-y-1.5">
            {options.map((opt, i) => (
              <div key={i} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="correct-option"
                  checked={correctIndex === i}
                  onChange={() => setCorrectIndex(i)}
                  aria-label={`Option ${i + 1} is the correct answer`}
                  title="Mark as the correct answer"
                />
                <input
                  value={opt}
                  onChange={(e) =>
                    setOptions((prev) => prev.map((o, j) => (j === i ? e.target.value : o)))
                  }
                  placeholder={`Option ${i + 1}${i < 2 ? " (required)" : " (optional)"}`}
                  aria-label={`Option ${i + 1}`}
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm outline-none focus:border-brand-600"
                />
              </div>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-slate-400">Fill in at least 2 options; tick the correct one.</p>
          <button
            type="button"
            onClick={createPoll}
            disabled={!question.trim() || options.filter((o) => o.trim()).length < 2}
            className="mt-2 rounded-xl bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
          >
            Start poll
          </button>
        </div>
      ) : null}

      {activePoll ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
          <p className="text-sm font-semibold text-slate-800">{activePoll.question}</p>
          <p className="text-xs text-slate-500">Asked by {activePoll.createdBy}</p>
          <div className="mt-2 space-y-1.5">
            {activePoll.options.map((opt, i) => {
              const count = answers[i] ?? 0;
              const pct = totalAnswers > 0 ? Math.round((count / totalAnswers) * 100) : 0;
              const isCorrect = i === activePoll.correctIndex;
              const picked = myAnswer === i;
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => answer(i)}
                  disabled={isTeacher || myAnswer !== null}
                  className={`w-full rounded-lg border px-3 py-2 text-left text-sm ${
                    showResults && isCorrect
                      ? "border-emerald-500 bg-emerald-100 font-semibold text-emerald-900"
                      : picked
                        ? "border-brand-600 bg-brand-50 font-semibold text-brand-800"
                        : "border-slate-200 bg-white text-slate-800 hover:bg-emerald-50"
                  } disabled:cursor-default`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span>
                      {opt}
                      {showResults && isCorrect ? " ✓ correct" : ""}
                      {picked ? " (your answer)" : ""}
                    </span>
                    {showResults ? (
                      <span className="text-xs text-slate-500">
                        {count} · {pct}%
                      </span>
                    ) : null}
                  </span>
                  {showResults ? (
                    <span className="mt-1 block h-1.5 overflow-hidden rounded bg-slate-200">
                      <span
                        className={`block h-full ${isCorrect ? "bg-emerald-500" : "bg-brand-500"}`}
                        style={{ width: `${pct}%` }}
                      />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          {isTeacher ? (
            <div className="mt-2 flex items-center justify-between">
              <p className="text-xs text-slate-500">
                {totalAnswers} answer{totalAnswers === 1 ? "" : "s"} so far
              </p>
              <button
                type="button"
                onClick={closePoll}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Close poll
              </button>
            </div>
          ) : null}
          {!isTeacher && myAnswer === null ? (
            <p className="mt-2 text-xs text-slate-500">Tap an answer — results appear after you answer.</p>
          ) : null}
        </div>
      ) : (
        <p className="rounded-xl border border-dashed border-slate-300 bg-white/60 px-4 py-6 text-center text-sm text-slate-500">
          No poll running. {isTeacher ? "Start one above to quiz your student live." : "Your teacher will start a poll here."}
        </p>
      )}
    </div>
  );
}
