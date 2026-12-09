// Waiting room (lobby).
// Student view: "Waiting for your teacher to let you in…" — polls
// the admission state directly in Supabase (lib/admissions.ts) every
// 5s and also announces itself on the `classroom-<id>-signals` channel
// so the teacher sees who is waiting.
// Teacher view: the list of waiting students with an "Admit" button
// (direct Supabase upsert via lib/admissions.ts). Admittance = the
// teacher admits the student; the student then joins the room.
// (The old GET/POST /api/rooms/[id]/admit routes are gone in the
// static build.)
"use client";

import { useEffect, useRef, useState } from "react";
import { createClientBrowser } from "@/lib/supabase-browser";
import { admitStudent, isAdmitted, isLocked } from "@/lib/admissions";
import { canSeeClassBrowser, getSessionUserBrowser } from "@/lib/session-browser";
import { getSettings } from "@/lib/settings";

interface WaitingRoomProps {
  classId: string;
  studentId: string;
  isTeacher: boolean;
  userId: string;
  userName: string;
  /** Student side: called as soon as the teacher admits them. */
  onAdmitted?: () => void;
  /** Teacher side: reports how many students are waiting (for the top bar). */
  onWaitingChange?: (count: number) => void;
}

interface WaitingStudent {
  studentId: string;
  name: string;
  at: number;
}

export default function WaitingRoom({
  classId,
  studentId,
  isTeacher,
  userId,
  userName,
  onAdmitted,
  onWaitingChange,
}: WaitingRoomProps) {
  const [waiting, setWaiting] = useState<WaitingStudent[]>([]);
  const [admitting, setAdmitting] = useState<string | null>(null);
  const [admitError, setAdmitError] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const onAdmittedRef = useRef(onAdmitted);
  onAdmittedRef.current = onAdmitted;
  const onWaitingChangeRef = useRef(onWaitingChange);
  onWaitingChangeRef.current = onWaitingChange;

  // Student: announce presence + poll for admission.
  useEffect(() => {
    if (isTeacher) return;
    const supabase = createClientBrowser();
    const channel = supabase.channel(`classroom-${classId}-signals`);
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        void channel.send({
          type: "broadcast",
          event: "waiting",
          payload: { studentId, name: userName, at: Date.now() },
        });
      }
    });
    const poll = async () => {
      try {
        // The old GET /api/rooms/[id]/admit: when the waiting room is
        // off, students join directly; otherwise the student needs an
        // admission row. A locked class admits nobody new.
        const user = await getSessionUserBrowser();
        if (!user) return;
        const supabase = createClientBrowser();
        const { data: cls } = await supabase
          .from("classes")
          .select("id, teacher_id, student_id")
          .eq("id", classId)
          .single();
        if (!cls) return;
        const { data: student } = await supabase
          .from("students")
          .select("parent_id")
          .eq("id", cls.student_id)
          .single();
        if (
          !(await canSeeClassBrowser(
            user,
            { teacher_id: cls.teacher_id, student_id: cls.student_id },
            student?.parent_id ?? undefined,
          ))
        ) {
          return;
        }
        const settings = await getSettings();
        if (!settings.waiting_room_required) {
          onAdmittedRef.current?.();
          return;
        }
        if (await isLocked(classId)) setLocked(true);
        if (await isAdmitted(classId, studentId)) onAdmittedRef.current?.();
      } catch {
        // Poll again on the next tick — a failed poll is not a refusal.
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 5000);
    // Re-announce every 30s so a teacher who joins late still sees us.
    const announce = setInterval(() => {
      void channel.send({
        type: "broadcast",
        event: "waiting",
        payload: { studentId, name: userName, at: Date.now() },
      });
    }, 30000);
    return () => {
      clearInterval(timer);
      clearInterval(announce);
      void supabase.removeChannel(channel);
    };
  }, [classId, isTeacher, studentId, userName]);

  // Teacher: listen for waiting students.
  useEffect(() => {
    if (!isTeacher) return;
    const supabase = createClientBrowser();
    const channel = supabase.channel(`classroom-${classId}-signals`);
    channel
      .on("broadcast", { event: "waiting" }, ({ payload }) => {
        const p = payload as WaitingStudent;
        if (!p.studentId || !p.name) return;
        setWaiting((prev) => {
          if (prev.some((w) => w.studentId === p.studentId)) return prev;
          return [...prev, p];
        });
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [classId, isTeacher]);

  useEffect(() => {
    onWaitingChangeRef.current?.(waiting.length);
  }, [waiting.length]);

  const admit = async (id: string) => {
    setAdmitting(id);
    setAdmitError(null);
    try {
      // The old POST /api/rooms/[id]/admit: the teacher of this class
      // (or admin) admits the student. A locked class admits nobody new.
      const user = await getSessionUserBrowser();
      if (!user) throw new Error("Not signed in.");
      if (user.role !== "admin" && user.role !== "teacher") {
        throw new Error("You do not have permission to admit students.");
      }
      const supabase = createClientBrowser();
      const { data: cls } = await supabase
        .from("classes")
        .select("id, teacher_id, student_id")
        .eq("id", classId)
        .single();
      if (!cls) throw new Error("Class not found");
      if (user.role === "teacher" && cls.teacher_id !== user.id) {
        throw new Error("You can only admit students to your own classes");
      }
      if (id !== cls.student_id) {
        throw new Error("studentId must be the student of this class");
      }
      if (await isLocked(classId)) {
        throw new Error("This class is locked — no new admissions");
      }
      await admitStudent(classId, id, user.id);
      setWaiting((prev) => prev.filter((w) => w.studentId !== id));
    } catch (err) {
      setAdmitError(err instanceof Error ? err.message : "Could not admit the student");
    } finally {
      setAdmitting(null);
    }
  };

  if (isTeacher) {
    return (
      <div className="rounded-xl border border-gold-200 bg-gold-100/60 px-3 py-2">
        <p className="text-sm font-semibold text-gold-700">
          Waiting room {waiting.length > 0 ? `— ${waiting.length} waiting` : "— nobody waiting"}
        </p>
        {admitError ? <p className="mt-1 text-xs text-red-700">{admitError}</p> : null}
        {waiting.map((w) => (
          <div key={w.studentId} className="mt-1.5 flex items-center justify-between gap-2">
            <span className="text-sm text-slate-800">
              {w.name}
              <span className="text-xs text-slate-500">
                {" "}
                · waiting since {new Date(w.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </span>
            </span>
            <button
              type="button"
              onClick={() => void admit(w.studentId)}
              disabled={admitting === w.studentId}
              className="rounded-lg bg-brand-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
            >
              {admitting === w.studentId ? "Admitting…" : "Admit"}
            </button>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md rounded-2xl border border-emerald-100 bg-white p-8 text-center shadow-sm">
      <p className="text-4xl">🕌</p>
      <h1 className="mt-3 text-xl font-bold text-slate-900">Waiting for your teacher to let you in…</h1>
      <p className="mt-2 text-sm text-slate-500">
        You are in the waiting room. Your teacher will admit you as soon as the class starts — please
        keep this page open.
      </p>
      <p className="mt-4 inline-block animate-pulse rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
        Checking every 5 seconds…
      </p>
      {locked ? (
        <p className="mx-auto mt-3 max-w-sm rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
          This class is locked — the teacher is not admitting new students right now. Please wait
          or message the teacher.
        </p>
      ) : null}
      <p className="mt-4 text-xs text-slate-400">
        If nothing happens, check your class time or ask a parent to message the teacher on WhatsApp
        +1 917 722 5120.
      </p>
    </div>
  );
}
