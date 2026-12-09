// Classroom shell (client): video on the left, tab panel on the
// right (Lesson / Whiteboard / Chat / Polls).
//
// Video providers — P2P + Google Meet ONLY (owner order 20 Nov 07:39:
// keep only our own unlimited P2P and unlimited Meet; REMOVE the rest).
// - p2p: direct browser-to-browser calling (P2PRoom) — OUR OWN calling,
//   no vendor, no minutes, no card. If the direct connection fails the
//   room falls back to Google Meet automatically (?skip=p2p — the
//   classroom then uses the class's stored Meet link; if the class has
//   none, Meet cannot be created in the static build and the classroom
//   says so plainly instead of crashing).
// - meet: Google Meet (no pane — a "Join on Google Meet" button; the
//   video runs in Meet, the portal's features run on this page).
//
// REMOVED 20 Nov 2026: LiveKit Cloud, Agora, Stream, Daily.co, 100ms
// and the self-hosted LiveKit SFU — their room components, token/call
// routes and caps are gone. Never fall back to a removed provider.
//
// Same tabs, same waiting-room gate, same whiteboard/notes/polls/
// hand-raise — only the video pane swaps.
//
// Join flow: teacher + admin observer get a token straight away. A student
// (parent account) waits in the waiting room until the teacher admits them,
// then the token is fetched and the room joins.
// Leaving logs video minutes directly in Supabase (lib/usage.ts);
// ending the class also marks attendance present directly in Supabase
// (lib/attendance-browser.ts, best-effort) and triggers the free
// recorder upload.
//
// STATIC-EXPORT NOTE: there is no /api/rooms/[id]/token route any more.
// The token is assembled in the browser: P2P ICE config is minted here
// with lib/p2p.ts (WebCrypto, public Open Relay secret — no server
// needed) and the signalling channel name is derived from the class id.
// A Meet class uses its stored meet_link only.
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClientBrowser } from "@/lib/supabase-browser";
import {
  canSeeClassBrowser,
  getSessionUserBrowser,
} from "@/lib/session-browser";
import { isAdmitted, isLocked, setLocked as setClassLocked } from "@/lib/admissions";
import { getSettings } from "@/lib/settings";
import { logMinutes as logUsageMinutes } from "@/lib/usage";
import { upsertAttendanceBrowser } from "@/lib/attendance-browser";
import { p2pChannelName, p2pIceServers } from "@/lib/p2p";
import type { ClassSession, SessionUser } from "@/lib/types";
import { Badge, PrimaryButton, SecondaryButton } from "@/components/ui";
import P2PRoom, { type P2PCallHandle, type P2PParticipantInfo } from "./P2PRoom";
import Whiteboard from "./Whiteboard";
import LessonTab from "./LessonTab";
import DocumentsTab from "./DocumentsTab";
import ClassNotes from "./ClassNotes";
import InLessonChat from "./InLessonChat";
import Polls from "./Polls";
import HandRaise from "./HandRaise";
import Reactions from "./Reactions";
import WaitingRoom from "./WaitingRoom";
import Recorder from "./Recorder";

interface ClassroomRoomProps {
  cls: ClassSession;
  user: SessionUser;
  teacherName: string;
  studentName: string;
  /** Admin silently observing (?observe=1): audio/video off, not the host. */
  observe: boolean;
  /** From the admin settings — seeds "Student can draw" (teacher can still toggle it). */
  annotationDefault: boolean;
  /** From the admin settings — shown in the room so everyone knows classes may be recorded. */
  recordingConsentNote: string;
}

type Tab = "lesson" | "whiteboard" | "documents" | "notes" | "chat" | "polls";

type CallHandle = P2PCallHandle;

/** Type guard: the call handle is the P2P one (has kind: "p2p"). */
function isP2PHandle(call: CallHandle): call is P2PCallHandle {
  return (call as P2PCallHandle).kind === "p2p";
}

const TABS: { id: Tab; label: string }[] = [
  { id: "lesson", label: "Lesson" },
  { id: "whiteboard", label: "Whiteboard" },
  { id: "documents", label: "Documents" },
  { id: "notes", label: "Notes" },
  { id: "chat", label: "Chat" },
  { id: "polls", label: "Polls" },
];

export default function ClassroomRoom({
  cls,
  user,
  teacherName,
  studentName,
  observe,
  annotationDefault,
  recordingConsentNote,
}: ClassroomRoomProps) {
  const router = useRouter();
  // Class-based teacher (P0 #3, admin as teacher): whoever the class's
  // teacher_id is, is the teacher — even when that is the admin.
  const isTeacher = user.role === "teacher" || cls.teacher_id === user.id;
  const isObserver = observe && user.role === "admin" && !isTeacher;

  const [token, setToken] = useState<{
    provider?: "p2p" | "meet";
    channel?: string;
    /** P2P only: ICE servers (STUN + TURN from env) — no server token. */
    iceServers?: RTCIceServer[];
    /** Google Meet only: the stored Meet link for this class. */
    meetLink?: string;
  } | null>(null);
  const [admitted, setAdmitted] = useState<boolean | null>(isTeacher || isObserver ? true : null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [joined, setJoined] = useState(false);
  const [participants, setParticipants] = useState<P2PParticipantInfo[]>([]);
  const [activeTab, setActiveTab] = useState<Tab>("lesson");
  const [handCount, setHandCount] = useState(0);
  const [waitingCount, setWaitingCount] = useState(0);
  const [leadingMode, setLeadingMode] = useState(true);
  const [studentCanDraw, setStudentCanDraw] = useState(annotationDefault);
  // C2/C3 — teacher toggles, sent to the student over the P2P signal
  // channel (cooperative — no server enforcement; see P2PRoom.tsx).
  // Default: the student may unmute themselves, but may not share.
  const [allowSelfUnmute, setAllowSelfUnmute] = useState(true);
  const [allowStudentShare, setAllowStudentShare] = useState(false);
  const [locked, setLocked] = useState(false);
  const [lockBusy, setLockBusy] = useState(false);
  const [lockError, setLockError] = useState<string | null>(null);
  const [ending, setEnding] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // Live captions (P1 #10): the Recorder's speech-to-text interim text,
  // shown as a caption bar under the video while recording is on.
  const [caption, setCaption] = useState("");
  const [captionsOn, setCaptionsOn] = useState(true);
  // Shown when P2P failed and the room fell back to Google Meet.
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  // onRecorderSaved must only navigate when the class is actually ending —
  // a manual "Stop & save" also uploads, but the teacher stays in the room.
  const endingRef = useRef(false);

  const callRef = useRef<CallHandle | null>(null);
  const joinedAtRef = useRef<number>(Date.now());
  const leftRef = useRef(false);
  const endFallbackRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // skipProvider: drop one provider from the token candidates —
  // used for the automatic P2P → Google Meet fallback (handleP2PFailed).
  // The old GET /api/rooms/[id]/token logic, assembled in the browser:
  // P2P ICE config is minted locally (lib/p2p.ts), a Meet class uses
  // its stored link only — creating a new Meet link needs the Google
  // Calendar secret, which does not exist in a static build.
  const fetchToken = useCallback(async (skipProvider?: string) => {
    setLoading(true);
    setError(null);
    setFallbackNotice(null);
    try {
      const user = await getSessionUserBrowser();
      if (!user) throw new Error("Not signed in");
      const supabase = createClientBrowser();
      const { data: clsData } = await supabase
        .from("classes")
        .select("*")
        .eq("id", cls.id)
        .single();
      const classRow = (clsData ?? null) as ClassSession | null;
      if (!classRow) throw new Error("Class not found");

      const { data: student } = await supabase
        .from("students")
        .select("id, full_name, parent_id")
        .eq("id", classRow.student_id)
        .single();
      if (
        !(await canSeeClassBrowser(user, classRow, student?.parent_id ?? undefined))
      ) {
        throw new Error("You do not have permission to see this class");
      }

      // Only a scheduled or live class can be joined.
      if (classRow.status !== "scheduled" && classRow.status !== "live") {
        throw new Error(`This class is ${classRow.status} — it cannot be joined`);
      }

      // Class-based ownership (P0 #3): the teacher of THIS class is the host,
      // even when that teacher is the admin (role "admin", teachers row from
      // migration 004).
      const isClassTeacher = classRow.teacher_id === user.id;
      const isAdmin = user.role === "admin";

      // Students (via the parent account) wait in the lobby until admitted —
      // unless the admin turned the waiting room off in Settings.
      if (!isClassTeacher && !isAdmin) {
        const settings = await getSettings();
        if (settings.waiting_room_required) {
          const admittedNow = await isAdmitted(cls.id, classRow.student_id);
          if (!admittedNow) {
            setAdmitted(false);
            return;
          }
        }
      }

      // Google Meet classes (per-class choice at booking): no room, no
      // token — the portal returns the stored Meet link. A class booked
      // as Meet without a stored link cannot get one in the static build.
      if (classRow.video_provider === "meet") {
        if (!classRow.meet_link) {
          throw new Error(
            "Google Meet is not connected yet — this class has no stored Meet link and creating one needs a server step.",
          );
        }
        setToken({ provider: "meet", meetLink: classRow.meet_link });
        setAdmitted(true);
        return;
      }

      // P2P fallback (after the classroom detected a failed direct
      // connection): fall back to Google Meet — stored link only. If
      // Meet has no stored link either, say so plainly; the classroom
      // shows the message and offers a P2P retry.
      if (skipProvider === "p2p") {
        if (!classRow.meet_link) {
          throw new Error(
            "Direct connection did not work, and Google Meet is not connected yet (this class has no stored Meet link) — ask the admin to connect Google Calendar, then try the direct call again.",
          );
        }
        setToken({ provider: "meet", meetLink: classRow.meet_link });
        setAdmitted(true);
        return;
      }

      // P2P direct (our own calling): no server token exists — the
      // browsers connect to each other. ICE config is minted in the
      // browser (lib/p2p.ts) + the Supabase Realtime channel the two
      // browsers signal on. Unlimited.
      const iceServers = await p2pIceServers(cls.id);
      setToken({
        provider: "p2p",
        channel: p2pChannelName(cls.id),
        iceServers,
      });
      setAdmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not join the class");
    } finally {
      setLoading(false);
    }
  }, [cls.id, isObserver]);

  // P2P failed (no direct connection could be made) — fall back to
  // Google Meet automatically. fetchToken("p2p") keeps P2P out of the
  // candidates so the class does not loop back into it; it returns the
  // class's stored Meet link. If the class has no stored link, Meet
  // cannot be created in the static build — the error screen below
  // offers a P2P retry. The teacher and the student both see the notice.
  const handleP2PFailed = useCallback(() => {
    setFallbackNotice("Direct connection did not work — switching to Google Meet…");
    void fetchToken("p2p");
  }, [fetchToken]);

  // Teacher: read the current lock state on mount.
  useEffect(() => {
    if (!isTeacher) return;
    (async () => {
      try {
        setLocked(await isLocked(cls.id));
      } catch {
        // Lock state unknown — default unlocked.
      }
    })();
  }, [cls.id, isTeacher]);

  const toggleLock = useCallback(async () => {
    setLockBusy(true);
    setLockError(null);
    try {
      const next = !locked;
      await setClassLocked(cls.id, next);
      setLocked(next);
    } catch (err) {
      setLockError(err instanceof Error ? err.message : "Could not change the lock");
    } finally {
      setLockBusy(false);
    }
  }, [cls.id, locked]);

  // Join flow: teachers + admin observers go straight in; students wait.
  useEffect(() => {
    if (isTeacher || isObserver) {
      void fetchToken();
      return;
    }
    (async () => {
      try {
        // The old GET /api/rooms/[id]/admit: when the waiting room is
        // off, students join directly; otherwise the student needs an
        // admission row (lib/admissions.ts).
        const user = await getSessionUserBrowser();
        if (!user) throw new Error("Not signed in");
        const supabase = createClientBrowser();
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
          throw new Error("You do not have permission to see this class");
        }
        const settings = await getSettings();
        if (!settings.waiting_room_required) {
          await fetchToken();
          return;
        }
        const admittedNow = await isAdmitted(cls.id, cls.student_id);
        if (admittedNow) {
          await fetchToken();
        } else {
          setAdmitted(false);
          setLoading(false);
        }
      } catch {
        setAdmitted(false);
        setLoading(false);
      }
    })();
  }, [cls.id, cls.student_id, cls.teacher_id, isTeacher, isObserver, fetchToken]);

  useEffect(
    () => () => {
      if (endFallbackRef.current) clearTimeout(endFallbackRef.current);
    },
    [],
  );

  const logMinutes = useCallback(async () => {
    const minutes = Math.max(1, Math.round((Date.now() - joinedAtRef.current) / 60000));
    try {
      // Direct Supabase insert (lib/usage.ts) — the old POST /api/usage
      // route is gone in the static build.
      await logUsageMinutes({
        classId: cls.id,
        minutes,
        kind: "class",
        // Per-provider usage: minutes are counted against the provider
        // this class actually ran on ("p2p" | "meet").
        provider: token?.provider ?? "p2p",
      });
    } catch {
      // Usage logging is best-effort; leaving must never be blocked by it.
    }
  }, [cls.id, token?.provider]);

  const leave = useCallback(
    async (endClass: boolean) => {
      if (leftRef.current) return;
      leftRef.current = true;
      setLeaving(true);
      await logMinutes();
      if (endClass && isTeacher) {
        // Mark attendance present (best-effort — direct Supabase upsert
        // via lib/attendance-browser.ts).
        try {
          await upsertAttendanceBrowser({
            classId: cls.id,
            studentId: cls.student_id,
            date: new Date().toISOString().slice(0, 10),
            status: "present",
          });
        } catch {
          /* attendance is recorded from the dashboard instead */
        }
        setEnding(true);
        endingRef.current = true;
        // Navigate once the recorder has uploaded, or after 20s at the latest
        // so a slow upload never traps the teacher here.
        endFallbackRef.current = setTimeout(() => router.push("/dashboard"), 20000);
      } else {
        router.push("/dashboard");
      }
    },
    [cls.id, cls.student_id, isTeacher, logMinutes, router],
  );

  const onRecorderSaved = useCallback(() => {
    if (!endingRef.current) return;
    if (endFallbackRef.current) clearTimeout(endFallbackRef.current);
    router.push("/dashboard");
  }, [router]);

  const muteStudent = useCallback(() => {
    const call = callRef.current;
    if (!call) return;
    const remote = participants.find((p) => !p.local);
    if (!remote) return;
    if (isP2PHandle(call)) {
      // Cooperative: the student's browser mutes itself on the signal.
      // There is no server to enforce it on P2P — see P2PRoom.tsx.
      void call.muteRemoteAudio(remote.sessionId).catch(() => {
        // A failed signal leaves the student unmuted.
      });
    }
  }, [participants]);

  // Ask the student to unmute (signal message — the student sees a
  // prompt and chooses). Only P2P has this now; on a Meet class the
  // button is hidden (the teacher asks in Meet instead).
  const requestStudentMic = useCallback(() => {
    const call = callRef.current;
    if (!call) return;
    const remote = participants.find((p) => !p.local);
    if (!remote) return;
    if (isP2PHandle(call)) {
      void call.requestMic(remote.sessionId).catch(() => {
        // A failed request is silent — the teacher can ask again.
      });
    }
  }, [participants]);

  // C2/C3 — send the current toggle values to one peer (used when a
  // peer joins, and when a toggle flips). Cooperative signals; a failed
  // send is silent — the toggle still shows its state.
  const sendTogglesTo = useCallback(
    (peerId: string) => {
      const call = callRef.current;
      if (!call || !isP2PHandle(call)) return;
      void call.setAllowSelfUnmute(peerId, allowSelfUnmute).catch(() => {});
      void call.setAllowShare(peerId, allowStudentShare).catch(() => {});
    },
    [allowSelfUnmute, allowStudentShare],
  );

  const toggleAllowSelfUnmute = useCallback(() => {
    const next = !allowSelfUnmute;
    setAllowSelfUnmute(next);
    const call = callRef.current;
    const remote = participants.find((p) => !p.local);
    if (call && isP2PHandle(call) && remote) {
      void call.setAllowSelfUnmute(remote.sessionId, next).catch(() => {});
    }
  }, [allowSelfUnmute, participants]);

  const toggleAllowStudentShare = useCallback(() => {
    const next = !allowStudentShare;
    setAllowStudentShare(next);
    const call = callRef.current;
    const remote = participants.find((p) => !p.local);
    if (call && isP2PHandle(call) && remote) {
      void call.setAllowShare(remote.sessionId, next).catch(() => {});
    }
  }, [allowStudentShare, participants]);

  const handleJoined = useCallback(() => {
    joinedAtRef.current = Date.now();
    setJoined(true);
  }, []);

  // --- Waiting room (student, not admitted yet) --------------------------
  if (admitted === false && !isTeacher && !isObserver) {
    return (
      <div className="py-10">
        <WaitingRoom
          classId={cls.id}
          studentId={cls.student_id}
          isTeacher={false}
          userId={user.id}
          userName={studentName}
          onAdmitted={() => void fetchToken()}
        />
      </div>
    );
  }

  if (loading && !token) {
    return (
      <div className="py-16 text-center">
        <p className="text-lg font-semibold text-slate-700">Joining your class…</p>
        <p className="mt-1 text-sm text-slate-500">Opening the video room.</p>
      </div>
    );
  }

  if (error || !token) {
    return (
      <div className="py-16 text-center">
        <p className="text-lg font-semibold text-red-700">Could not join the class</p>
        <p className="mt-1 text-sm text-slate-500">{error ?? "No meeting token was issued."}</p>
        <div className="mt-4 flex justify-center gap-2">
          <PrimaryButton onClick={() => void fetchToken()}>Try again</PrimaryButton>
          <SecondaryButton onClick={() => router.push("/dashboard")}>Back to dashboard</SecondaryButton>
        </div>
      </div>
    );
  }

  const remoteParticipant = participants.find((p) => !p.local);

  return (
    <div className="flex flex-col gap-4">
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-emerald-100 bg-white px-4 py-3 shadow-sm">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-bold text-slate-900">{cls.title}</h1>
          <p className="truncate text-xs text-slate-500">
            Teacher: {teacherName} · Student: {studentName}
            {isObserver ? " · You are observing silently (camera + mic off)" : ""}
          </p>
        </div>
        {joined ? <Badge tone="green">Live</Badge> : <Badge tone="slate">Joining…</Badge>}
        {locked ? <Badge tone="red">Locked — no new admissions</Badge> : null}
        {waitingCount > 0 ? <Badge tone="gold">{waitingCount} waiting</Badge> : null}
        {handCount > 0 ? <Badge tone="gold">✋ {handCount} hand{handCount === 1 ? "" : "s"} raised</Badge> : null}
        {isTeacher ? (
          <PrimaryButton onClick={() => void leave(true)} disabled={leaving || ending}>
            {ending ? "Ending…" : "End class"}
          </PrimaryButton>
        ) : null}
        <SecondaryButton onClick={() => void leave(false)} disabled={leaving}>
          Leave
        </SecondaryButton>
      </div>

      {/* Teacher: waiting room panel */}
      {isTeacher ? (
        <WaitingRoom
          classId={cls.id}
          studentId={cls.student_id}
          isTeacher
          userId={user.id}
          userName={teacherName}
          onWaitingChange={setWaitingCount}
        />
      ) : null}

      <div className="flex flex-col gap-4 lg:flex-row">
        {/* Left: video + controls */}
        <div className="min-w-0 flex-1">
          <div className="relative">
            <p className="mb-2 rounded-xl border border-gold-200 bg-gold-100/70 px-3 py-2 text-xs font-semibold text-gold-700">
              Share a TAB or WINDOW — never your full screen (privacy). Use the share button in the
              video call and pick just the tab or window the student needs to see.
            </p>
            {fallbackNotice ? (
              <p className="mb-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
                {fallbackNotice}
              </p>
            ) : null}
            <div className="relative h-[420px] overflow-hidden rounded-2xl lg:h-[520px]">
              {token.provider === "p2p" ? (
                <P2PRoom
                  iceServers={token.iceServers ?? []}
                  channel={token.channel ?? ""}
                  userId={user.id}
                  userName={isTeacher ? teacherName : studentName}
                  peerName={isTeacher ? studentName : teacherName}
                  classId={cls.id}
                  isObserver={isObserver}
                  startMuted={!isTeacher && !isObserver}
                  canShare={isTeacher}
                  onReady={(handle) => {
                    callRef.current = handle;
                  }}
                  onParticipantsChange={setParticipants}
                  onJoined={handleJoined}
                  onLeft={() => setJoined(false)}
                  onError={(message) => setError(message)}
                  onP2PFailed={handleP2PFailed}
                  onPeerJoined={(peerId) => {
                    // A (re)joining peer gets the teacher's current
                    // toggle values right away.
                    if (isTeacher) sendTogglesTo(peerId);
                  }}
                />
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-3 bg-emerald-950 p-6 text-center">
                  <p className="text-base font-bold text-white">This class runs on Google Meet</p>
                  <p className="max-w-md text-sm text-emerald-100/80">
                    Video runs in Google Meet — Meet cannot be shown inside the portal. The
                    Lesson, Whiteboard, Notes, Chat and Polls tabs on this page are the
                    portal&apos;s own features: use them here while the video runs in Meet.
                  </p>
                  <a
                    href={token.meetLink ?? ""}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-400"
                  >
                    Join on Google Meet ↗
                  </a>
                  <p className="break-all text-xs text-emerald-100/60">{token.meetLink}</p>
                </div>
              )}
              <Reactions classId={cls.id} userName={isTeacher ? teacherName : studentName} />
            </div>
            {/* Live captions (P1 #10): the Recorder's speech-to-text interim
              text, shown while recording is on. Best-effort — Arabic/Urdu
              recitation may be inaccurate. */}
            {captionsOn && caption ? (
              <p className="mt-2 rounded-xl bg-slate-900/90 px-3 py-2 text-center text-sm text-white">
                {caption}
              </p>
            ) : null}
          </div>

          {/* Controls row */}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {isTeacher ? (
              <>
                <button
                  type="button"
                  onClick={muteStudent}
                  disabled={!remoteParticipant}
                  title="Mute the student's microphone (host control)"
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  {remoteParticipant ? `Mute ${studentName}` : "Mute student"}
                </button>
                <button
                  type="button"
                  onClick={() => setLeadingMode((v) => !v)}
                  title="Leading Mode: when on, the student follows wherever you go in the lesson"
                  className={`rounded-xl border px-3 py-2 text-sm font-semibold ${
                    leadingMode
                      ? "border-brand-600 bg-brand-50 text-brand-800"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  Leading Mode {leadingMode ? "on" : "off"}
                </button>
                <button
                  type="button"
                  onClick={() => setStudentCanDraw((v) => !v)}
                  title="Let the student draw on the whiteboard too (Zoom style)"
                  className={`rounded-xl border px-3 py-2 text-sm font-semibold ${
                    studentCanDraw
                      ? "border-brand-600 bg-brand-50 text-brand-800"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  Student can draw {studentCanDraw ? "on" : "off"}
                </button>
                <button
                  type="button"
                  onClick={() => void toggleLock()}
                  disabled={lockBusy}
                  title="Lock the class: nobody new is admitted from the waiting room. Students already admitted can still join."
                  className={`rounded-xl border px-3 py-2 text-sm font-semibold ${
                    locked
                      ? "border-red-600 bg-red-50 text-red-800"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {lockBusy ? "…" : locked ? "Unlock class" : "Lock class"}
                </button>
                {token.provider === "p2p" ? (
                  <button
                    type="button"
                    onClick={() => requestStudentMic()}
                    disabled={!remoteParticipant}
                    title="Ask the student to unmute their microphone"
                    className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    Ask student to unmute
                  </button>
                ) : null}
                {token.provider === "p2p" ? (
                  <>
                    <button
                      type="button"
                      onClick={() => toggleAllowSelfUnmute()}
                      title="When off, the student cannot unmute their own microphone — only your 'Ask to unmute' can re-enable it. Cooperative on P2P (no server enforcement)."
                      className={`rounded-xl border px-3 py-2 text-sm font-semibold ${
                        allowSelfUnmute
                          ? "border-brand-600 bg-brand-50 text-brand-800"
                          : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      Student can unmute self {allowSelfUnmute ? "on" : "off"}
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleAllowStudentShare()}
                      title="Let the student share their screen too (Zoom style). Cooperative on P2P (no server enforcement)."
                      className={`rounded-xl border px-3 py-2 text-sm font-semibold ${
                        allowStudentShare
                          ? "border-brand-600 bg-brand-50 text-brand-800"
                          : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      Student can share {allowStudentShare ? "on" : "off"}
                    </button>
                  </>
                ) : null}
                {lockError ? <span className="text-xs text-red-700">{lockError}</span> : null}
              </>
            ) : null}
            <button
              type="button"
              onClick={() => setCaptionsOn((v) => !v)}
              title="Show or hide the live caption bar (speech-to-text while recording is on)"
              className={`rounded-xl border px-3 py-2 text-sm font-semibold ${
                captionsOn
                  ? "border-brand-600 bg-brand-50 text-brand-800"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              Captions {captionsOn ? "on" : "off"}
            </button>
            <HandRaise
              classId={cls.id}
              isTeacher={isTeacher}
              userId={user.id}
              userName={isTeacher ? teacherName : studentName}
              onQueueChange={setHandCount}
            />
          </div>

          {/* Free recording + transcript (teacher only; students see nothing). */}
          <p className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">
            🎙️ {recordingConsentNote}
          </p>
          <div className="mt-3">
            <Recorder
              classId={cls.id}
              studentId={cls.student_id}
              isTeacher={isTeacher}
              endRequested={ending}
              onSaved={onRecorderSaved}
              onCaption={setCaption}
            />
          </div>
        </div>

        {/* Right: tab panel */}
        <div className="flex w-full flex-col overflow-hidden rounded-2xl border border-emerald-100 bg-white shadow-sm lg:w-[400px] lg:shrink-0">
          <div className="flex border-b border-slate-200" role="tablist" aria-label="Classroom panels">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={activeTab === t.id}
                onClick={() => setActiveTab(t.id)}
                className={`flex-1 px-2 py-2.5 text-sm font-semibold ${
                  activeTab === t.id
                    ? "border-b-2 border-brand-700 text-brand-800"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="min-h-[480px] flex-1">
            {activeTab === "lesson" ? (
              <LessonTab
                classId={cls.id}
                userId={user.id}
                userName={isTeacher ? teacherName : studentName}
                isTeacher={isTeacher}
                leading={leadingMode}
                canDraw={studentCanDraw}
              />
            ) : null}
            {activeTab === "whiteboard" ? (
              <div className="h-full min-h-[480px]">
                <Whiteboard
                  classId={cls.id}
                  userId={user.id}
                  userName={isTeacher ? teacherName : studentName}
                  isTeacher={isTeacher}
                  canDraw={studentCanDraw}
                />
              </div>
            ) : null}
            {activeTab === "documents" ? (
              <DocumentsTab
                classId={cls.id}
                userId={user.id}
                userName={isTeacher ? teacherName : studentName}
                isTeacher={isTeacher}
                canDraw={studentCanDraw}
              />
            ) : null}
            {activeTab === "notes" ? (
              <ClassNotes classId={cls.id} isTeacher={isTeacher} />
            ) : null}
            {activeTab === "chat" ? (
              <InLessonChat
                classId={cls.id}
                userId={user.id}
                userName={isTeacher ? teacherName : studentName}
                canExport={isTeacher || user.role === "admin"}
              />
            ) : null}
            {activeTab === "polls" ? (
              <Polls
                classId={cls.id}
                isTeacher={isTeacher}
                userName={isTeacher ? teacherName : studentName}
              />
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
