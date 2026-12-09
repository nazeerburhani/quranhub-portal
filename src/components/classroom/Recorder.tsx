// FREE recording + transcript route (spec v7 — no paid cloud recording, no
// paid transcription).
//
// Recording: MediaRecorder captures the local camera+mic stream (getUserMedia)
// during the class into webm chunks. On "End class" the teacher's browser
// uploads the blob to Supabase Storage bucket "recordings" at
// recordings/<classId>/<date>.webm and inserts the recordings row
// directly in Supabase. The recording is labelled "Recording (free,
// stored 1 week)" — it auto-deletes after 7 days.
//
// Transcript: webkitSpeechRecognition (Chrome) runs during the class
// (continuous, interim results). Best-effort: Arabic/Urdu recitation may be
// inaccurate. Saved at the end by inserting the transcripts row directly
// in Supabase; phone/WhatsApp mentions are flagged for admin review with
// the same rules the old /api/transcripts route used. If
// SpeechRecognition is unavailable the UI says so honestly — no fake
// transcript is ever produced.
//
// (The old POST /api/recordings and POST /api/transcripts routes are
// gone in the static build.)
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClientBrowser } from "@/lib/supabase-browser";
import { getSessionUserBrowser } from "@/lib/session-browser";

// Phone numbers: optional +, then 8+ digits allowing spaces, dashes, brackets.
const PHONE_REGEX = /\+?[\d][\d\s\-()]{7,}\d/;
const WHATSAPP_REGEX = /whatsapp/i;

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

function flagTranscript(text: string): { flagged: boolean; flagReason: string | null } {
  const reasons: string[] = [];
  if (PHONE_REGEX.test(text)) reasons.push("phone number mentioned");
  if (WHATSAPP_REGEX.test(text)) reasons.push('"whatsapp" mentioned');
  return {
    flagged: reasons.length > 0,
    flagReason: reasons.length > 0 ? reasons.join("; ") : null,
  };
}

interface RecorderProps {
  classId: string;
  studentId: string;
  isTeacher: boolean;
  /** Set by the classroom when the teacher ends the class — triggers
   *  stop + upload automatically. */
  endRequested: boolean;
  onSaved?: () => void;
  /** Live captions (P1 #10): called with the current interim transcript
   *  text while recording, so the classroom can show it as a caption bar.
   *  Called with "" when recording stops. */
  onCaption?: (text: string) => void;
}

interface SpeechRecognitionLike extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  onresult: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

function getSpeechRecognition(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null) as
    | (new () => SpeechRecognitionLike)
    | null;
}

function formatTime(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function Recorder({ classId, studentId, isTeacher, endRequested, onSaved, onCaption }: RecorderProps) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [transcript, setTranscript] = useState("");
  const [interim, setInterim] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [speechSupported] = useState(() => getSpeechRecognition() !== null);
  const [mediaSupported] = useState(
    () => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined",
  );

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const finalTextRef = useRef("");
  const startedAtRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const uploadingRef = useRef(false);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const onCaptionRef = useRef(onCaption);
  onCaptionRef.current = onCaption;

  const stopTimer = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const stopRecognition = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      /* already stopped */
    }
    recognitionRef.current = null;
  }, []);

  const startRecognition = useCallback(() => {
    const SR = getSpeechRecognition();
    if (!SR) return;
    try {
      const rec = new SR();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = "en-US";
      rec.onresult = (event: unknown) => {
        const e = event as { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> };
        let interimText = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const result = e.results[i];
          if (!result) continue;
          if (result.isFinal) {
            finalTextRef.current += `${result[0]?.transcript ?? ""} `;
            setTranscript(finalTextRef.current.trim());
          } else {
            interimText += result[0]?.transcript ?? "";
          }
        }
        setInterim(interimText);
        // Live captions: interim text (or the latest final text) goes to
        // the classroom caption bar.
        onCaptionRef.current?.(interimText || finalTextRef.current.trim());
      };
      rec.onerror = () => {
        // Speech errors (e.g. no mic permission) are non-fatal: the recording
        // is still saved for review.
      };
      rec.start();
      recognitionRef.current = rec;
    } catch {
      // Recognition failed to start — recording continues without transcript.
    }
  }, []);

  const upload = useCallback(async () => {
    if (uploadingRef.current) return;
    uploadingRef.current = true;
    const durationSec = startedAtRef.current
      ? Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000))
      : 0;
    const text = finalTextRef.current.trim();
    try {
      const blob = new Blob(chunksRef.current, { type: "video/webm" });
      if (blob.size > 0) {
        const date = new Date().toISOString().slice(0, 10);
        const storagePath = `recordings/${classId}/${date}.webm`;
        const supabase = createClientBrowser();
        const { error: uploadError } = await supabase.storage
          .from("recordings")
          .upload(storagePath, blob, { contentType: "video/webm", upsert: false });
        if (uploadError) throw new Error(`Storage upload failed: ${uploadError.message}`);
        // The old POST /api/recordings — direct Supabase insert
        // (recordings row, delete_after = now + 7 days).
        const user = await getSessionUserBrowser();
        if (!user) throw new Error("Not signed in.");
        const { data: clsData } = await supabase
          .from("classes")
          .select("*")
          .eq("id", classId)
          .single();
        const cls = clsData as { teacher_id: string; student_id: string } | null;
        if (!cls) throw new Error("Class not found");
        if (user.role === "teacher" && cls.teacher_id !== user.id) {
          throw new Error("You can only record your own classes");
        }
        if (cls.student_id !== studentId) {
          throw new Error("studentId does not belong to this class");
        }
        const now = new Date();
        const { error } = await supabase.from("recordings").insert({
          class_id: classId,
          student_id: studentId,
          teacher_id: cls.teacher_id,
          recorded_at: now.toISOString(),
          storage_path: storagePath,
          duration_sec: durationSec,
          delete_after: new Date(now.getTime() + SEVEN_DAYS_MS).toISOString(),
        });
        if (error) throw new Error(`Could not save recording: ${error.message}`);
        setStatus("Recording saved — free, stored 1 week.");
      } else {
        setStatus("Recording was empty — nothing uploaded.");
      }
      if (text.length > 0) {
        // The old POST /api/transcripts — direct Supabase insert
        // (transcript row, delete_after = now + 30 days, flagged when a
        // phone number or "whatsapp" was mentioned).
        const supabase = createClientBrowser();
        const user = await getSessionUserBrowser();
        if (!user) throw new Error("Not signed in.");
        const { data: clsData } = await supabase
          .from("classes")
          .select("*")
          .eq("id", classId)
          .single();
        const cls = clsData as { teacher_id: string; student_id: string } | null;
        if (!cls) throw new Error("Class not found");
        if (user.role === "teacher" && cls.teacher_id !== user.id) {
          throw new Error("You can only save transcripts for your own classes");
        }
        if (cls.student_id !== studentId) {
          throw new Error("studentId does not belong to this class");
        }
        const { flagged, flagReason } = flagTranscript(text);
        const now = new Date();
        const { error } = await supabase.from("transcripts").insert({
          class_id: classId,
          student_id: studentId,
          teacher_id: cls.teacher_id,
          recorded_at: now.toISOString(),
          text,
          flagged,
          flag_reason: flagReason,
          edited_by: null,
          delete_after: new Date(now.getTime() + THIRTY_DAYS_MS).toISOString(),
        });
        if (error) {
          setStatus((s) => `${s ?? ""} Transcript could not be saved.`.trim());
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the recording");
    } finally {
      uploadingRef.current = false;
      onSavedRef.current?.();
    }
  }, [classId, studentId]);

  const stopAll = useCallback(() => {
    stopTimer();
    stopRecognition();
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
    } else {
      // Nothing was recording — still flush any transcript.
      void upload();
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setRecording(false);
    setInterim("");
    onCaptionRef.current?.("");
  }, [stopRecognition, upload]);

  const start = useCallback(async () => {
    setError(null);
    setStatus(null);
    if (!mediaSupported) {
      setError("Recording is not supported in this browser.");
      return;
    }
    try {
      // Note: the P2P call already holds the camera/mic. A second
      // getUserMedia usually reuses the same devices; if the browser refuses,
      // the error below is shown and the class continues unrecorded.
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
      } catch {
        // Some browsers reject the explicit mime type — fall back to default.
        recorder = new MediaRecorder(stream);
      }
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => void upload();
      recorder.start(5000); // 5s chunks, so a crash still leaves most of the class
      recorderRef.current = recorder;
      startedAtRef.current = Date.now();
      setElapsed(0);
      timerRef.current = setInterval(() => {
        if (startedAtRef.current) setElapsed(Math.floor((Date.now() - startedAtRef.current) / 1000));
      }, 1000);
      setRecording(true);
      startRecognition();
    } catch (err) {
      setError(
        err instanceof Error
          ? `Could not start recording: ${err.message}`
          : "Could not start recording — camera/mic unavailable.",
      );
    }
  }, [mediaSupported, startRecognition, upload]);

  // Auto-stop + upload when the teacher ends the class. If nothing was
  // recording there is nothing to upload — report back immediately so the
  // classroom does not wait on the fallback timer.
  useEffect(() => {
    if (!endRequested) return;
    if (recording) stopAll();
    else onSavedRef.current?.();
  }, [endRequested, recording, stopAll]);

  useEffect(() => stopTimer, []);

  if (!isTeacher) return null;

  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-slate-800">
          {recording ? (
            <>
              <span className="mr-1 inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-red-600" />
              Recording (free, stored 1 week) · {formatTime(elapsed)}
            </>
          ) : (
            "Recording (free, stored 1 week)"
          )}
        </span>
        {recording ? (
          <button
            type="button"
            onClick={stopAll}
            className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
          >
            Stop &amp; save
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void start()}
            disabled={!mediaSupported}
            className="rounded-lg bg-brand-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
          >
            Start recording
          </button>
        )}
        <span className="text-xs text-slate-400">
          Browser recording → Supabase Storage. Auto-deletes after 7 days.
        </span>
      </div>

      {!speechSupported ? (
        <p className="mt-1.5 text-xs text-amber-700">
          Live transcript not supported in this browser — the recording is still saved for review.
        </p>
      ) : (
        <p className="mt-1.5 text-xs text-slate-500">
          Live transcript: {recording ? "listening…" : "starts with the recording."} Best-effort —
          Arabic/Urdu recitation may be inaccurate. Phone/WhatsApp mentions are flagged for admin review.
          {transcript ? ` (${transcript.split(/\s+/).length} words so far)` : ""}
        </p>
      )}
      {interim && recording ? <p className="mt-1 text-xs italic text-slate-400">{interim}</p> : null}
      {status ? <p className="mt-1.5 text-xs font-semibold text-emerald-700">{status}</p> : null}
      {error ? <p className="mt-1.5 text-xs font-semibold text-red-700">{error}</p> : null}
    </div>
  );
}
