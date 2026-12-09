// P2P WebRTC room — the portal's OWN calling system (owner order
// 20 Nov 06:49: "our own calling, like Zoom or Daily.co, built into
// the portal, with the features I told you about").
//
// No vendor, no minutes, no card: the two browsers connect DIRECTLY to
// each other (full mesh — every pair of peers has one RTCPeerConnection).
// Signalling (offers/answers/ICE candidates, presence) rides on the
// portal's own Supabase Realtime channel — no vendor server ever sees
// the media. The ICE servers (Google STUN + Metered Open Relay TURN,
// env TURN overrides) come from the token route; see lib/p2p.ts.
//
// ALL classroom features work on this path because they are portal-side,
// not video-side: whiteboard (tldraw), Lesson tab, Notes, Chat, Polls,
// hand raise, lock, waiting room, attendance, recording (MediaRecorder
// on the local stream) and screen share (getDisplayMedia) all run in
// ClassroomRoom.tsx around this pane.
//
// HONEST LIMITS (say them plainly, in code and in the report):
// - Remote mute is COOPERATIVE: there is no server to enforce it, so
//   "Mute student" sends a "mute-me" message and the student's browser
//   mutes its own microphone. A hostile client could ignore it — the
//   teacher's real control is the admin's ability to remove the student
//   from the class. On a server-based provider the mute would be
//   server-enforced; P2P has no server, so the mute is cooperative.
//   The same applies to the two teacher toggles: "allow-self-unmute"
//   (the student cannot unmute their own mic while it is off) and
//   "allow-share" (the student may share their screen only while it is
//   on) — both are signals the other browser honours, not server rules.
//   The teacher re-sends the current values whenever a peer joins
//   (onPeerJoined), so a late joiner gets them too.
// - Noise suppression is a LOCAL mic setting (browser constraint on the
//   audio track) — it cleans up this browser's own microphone, nothing
//   remote.
// - If a direct connection cannot be made (both sides behind strict
//   NATs and the Open Relay quota is spent — 20 GB/month free, ≈22
//   relayed classes/month), this component calls onP2PFailed() ONCE and
//   the classroom shell falls back to Google Meet automatically (token route
//   ?skip=p2p). That is the designed behaviour, not a bug.
// - The fallback trigger: a peer is present in the channel but no media
//   arrives from anyone within 30 s, or a present peer's connection
//   fails and does not recover within 5 s. If nobody else has joined
//   yet, the room simply waits — a late teacher is not a failure.
// - A third peer (admin observing) joins the mesh like any other peer
//   but publishes nothing (subscribe-only).
// - Screen share replaces the camera track in every connection; when
//   the share ends, the camera track is restored.
// - Background effects (Blur / Studio) are processed ON THIS DEVICE
//   with MediaPipe Selfie Segmentation (lib/background-effects.ts):
//   the canvas stream's video track is what the peer sees. The
//   processed video is capped at 640x360 and segmentation runs at most
//   ~12 frames/s, so a phone stays usable. The effect is local only —
//   it never touches the other person's video and does not apply to
//   screen sharing. If the model fails to load, the room falls back to
//   the raw camera and the call never breaks over it.
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClientBrowser } from "@/lib/supabase-browser";
import {
  BackgroundEffectProcessor,
  BACKGROUND_MODES,
  type BackgroundMode,
} from "@/lib/background-effects";
import type { RealtimeChannel } from "@supabase/supabase-js";

/** Same shape as the other room handles, so ClassroomRoom shares one list. */
export interface P2PParticipantInfo {
  sessionId: string; // the remote peer's user id (not a server identity)
  userName: string;
  audio: boolean;
  video: boolean;
  local: boolean;
}

/** Minimal control handle handed to ClassroomRoom via onReady (host mute). */
export interface P2PCallHandle {
  kind: "p2p";
  /** Ask one remote peer to mute (cooperative — see the header note). */
  muteRemoteAudio: (userId: string) => Promise<void>;
  /** Hand-raise lives in the portal's own Realtime channel, not in the
   *  WebRTC peer connection — a no-op that resolves, kept so the handle
   *  shape matches the other providers. */
  lowerRemoteHand: (userId: string) => Promise<void>;
  /** Ask one remote peer to unmute (a message they can accept). */
  requestMic: (userId: string) => Promise<void>;
  /** Allow / stop one remote peer unmuting their own mic (cooperative). */
  setAllowSelfUnmute: (userId: string, value: boolean) => Promise<void>;
  /** Allow / stop one remote peer sharing their screen (cooperative). */
  setAllowShare: (userId: string, value: boolean) => Promise<void>;
}

interface P2PRoomProps {
  iceServers: RTCIceServer[];
  /** Supabase Realtime channel name for this room's signalling. */
  channel: string;
  userId: string;
  userName: string;
  /** Display name of the other side (for the "waiting for …" line). */
  peerName?: string;
  /** Class id — used only for the status line; the mute route is not used. */
  classId?: string;
  /** Admin observer: no camera/mic, subscribe-only. */
  isObserver?: boolean;
  /** Mute-on-entry: join with the microphone off (students). */
  startMuted?: boolean;
  /** Only the teacher shares their screen in a class; both parties in a call. */
  canShare?: boolean;
  onReady?: (handle: P2PCallHandle) => void;
  onParticipantsChange?: (participants: P2PParticipantInfo[]) => void;
  onJoined?: () => void;
  onLeft?: () => void;
  onError?: (message: string) => void;
  /** Called ONCE when a direct connection to a present peer fails — the
   *  classroom shell falls back to Google Meet. */
  onP2PFailed?: () => void;
  /** Called when a peer (re)joins — the shell re-sends the teacher's
   *  current toggle values (allow-self-unmute / allow-share) to them. */
  onPeerJoined?: (peerId: string) => void;
}

type SignalPayload = {
  from: string;
  to?: string;
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  fromName?: string;
  /** Carried by "allow-self-unmute" / "allow-share". */
  value?: boolean;
};

const MIC_CAPTURE = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

/** How long to wait for media from a present peer before falling back. */
const NO_MEDIA_FALLBACK_MS = 30_000;
/** Grace after a connection failure before falling back. */
const FAILED_GRACE_MS = 5_000;

function initials(name: string): string {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
}

export default function P2PRoom({
  iceServers,
  channel: channelName,
  userId,
  userName,
  peerName,
  classId: _classId,
  isObserver = false,
  startMuted = false,
  canShare = false,
  onReady,
  onParticipantsChange,
  onJoined,
  onLeft,
  onError,
  onP2PFailed,
  onPeerJoined,
}: P2PRoomProps) {
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [remoteNames, setRemoteNames] = useState<Record<string, string>>({});
  const [micOn, setMicOn] = useState(!startMuted && !isObserver);
  const [camOn, setCamOn] = useState(!isObserver);
  const [sharing, setSharing] = useState(false);
  const [micRequest, setMicRequest] = useState<{ from: string } | null>(null);
  const [status, setStatus] = useState<string>("Connecting directly…");
  const [error, setError] = useState<string | null>(null);
  // C2 — the teacher decides whether this browser may unmute its own
  // mic. Default on (a student joins able to unmute); the teacher's
  // toggle sends "allow-self-unmute". Read through a ref in toggleMic
  // (its callback closes over the first render's value).
  const [allowSelfUnmute, setAllowSelfUnmute] = useState(true);
  const allowSelfUnmuteRef = useRef(true);
  // C3 — the teacher may let this browser share its screen too.
  // Effective share permission is the prop OR the granted flag.
  const [shareGranted, setShareGranted] = useState(false);
  const canShareEffective = canShare || shareGranted;
  // C4 — noise suppression on this browser's own microphone (browser
  // constraint, default on — the capture constraint sets it at join).
  const [noiseSuppression, setNoiseSuppression] = useState(true);
  // Background effect on this browser's own camera (Blur / Studio).
  // "none" = the raw camera. The effect is processed on this device;
  // the peer sees the processed track (see applyBackgroundMode).
  const [bgMode, setBgMode] = useState<BackgroundMode>("none");
  const [bgStatus, setBgStatus] = useState<string | null>(null);
  const bgModeRef = useRef<BackgroundMode>("none");
  const bgProcessorRef = useRef<BackgroundEffectProcessor | null>(null);
  /** Generation counter — a slow model load must not overwrite a
   *  newer mode choice (e.g. Blur → Off while the model loads). */
  const bgTokenRef = useRef(0);

  const pcsRef = useRef(new Map<string, RTCPeerConnection>());
  const channelRef = useRef<RealtimeChannel | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  /** The raw camera/mic stream from getUserMedia. localStreamRef is the
   *  PUBLISHED stream: with a background effect on, its video track is
   *  the processed canvas track and its audio tracks are the raw mic
   *  tracks (the same objects as in rawStreamRef, so mic controls keep
   *  working). */
  const rawStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamsRef = useRef<Record<string, MediaStream>>({});
  const presentPeersRef = useRef(new Map<string, { name: string; seenAt: number }>());
  const failedPeersRef = useRef(new Map<string, number>());
  const joinedRef = useRef(false);
  const fallbackFiredRef = useRef(false);
  const mountedRef = useRef(true);
  const callbacksRef = useRef({ onReady, onParticipantsChange, onJoined, onLeft, onError, onP2PFailed, onPeerJoined });
  callbacksRef.current = { onReady, onParticipantsChange, onJoined, onLeft, onError, onP2PFailed, onPeerJoined };
  const iceServersRef = useRef(iceServers);
  iceServersRef.current = iceServers;

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  /** Sharing state as a ref — the screen track's onended handler closes
   *  over toggleShare, so a state closure would be stale. */
  const sharingRef = useRef(false);

  // Attach the local stream to its tile.
  useEffect(() => {
    if (localVideoRef.current) localVideoRef.current.srcObject = localStream;
  }, [localStream]);

  // Report the participant list whenever it changes.
  const reportParticipants = useCallback(() => {
    const list: P2PParticipantInfo[] = [
      {
        sessionId: userId,
        userName,
        audio: micOn,
        video: camOn && !isObserver,
        local: true,
      },
      ...Object.entries(remoteStreamsRef.current).map(([id, stream]) => ({
        sessionId: id,
        userName: remoteNames[id] ?? id.slice(0, 8),
        audio: stream.getAudioTracks().length > 0,
        video: stream.getVideoTracks().length > 0,
        local: false,
      })),
    ];
    callbacksRef.current.onParticipantsChange?.(list);
  }, [userId, userName, micOn, camOn, isObserver, remoteNames]);

  useEffect(() => {
    reportParticipants();
  }, [reportParticipants, remoteStreams]);

  // --- signalling -------------------------------------------------------

  const sendSignal = useCallback((event: string, payload: SignalPayload) => {
    void channelRef.current?.send({ type: "broadcast", event, payload });
  }, []);

  const closePC = useCallback((remoteId: string) => {
    const pc = pcsRef.current.get(remoteId);
    if (pc) {
      try {
        pc.close();
      } catch {
        // Already closed.
      }
      pcsRef.current.delete(remoteId);
    }
    failedPeersRef.current.delete(remoteId);
    setRemoteStreams((prev) => {
      if (!(remoteId in prev)) return prev;
      const next = { ...prev };
      delete next[remoteId];
      remoteStreamsRef.current = next;
      return next;
    });
  }, []);

  /** Swap the video track every peer receives (background effect on /
   *  off, screen share). The audio tracks are untouched. */
  const replacePublishedVideoTrack = useCallback(async (track: MediaStreamTrack) => {
    for (const pc of pcsRef.current.values()) {
      const sender = pc.getSenders().find((s) => s.track?.kind === "video");
      if (sender) {
        try {
          await sender.replaceTrack(track);
        } catch {
          // Connection gone — ignore.
        }
      }
    }
  }, []);

  /** Apply a background effect to this browser's own camera. "none"
   *  restores the raw camera track. While the model loads, the raw
   *  camera stays published — the tile is never blank. On any failure
   *  the effect turns itself off and the raw camera stays on. */
  const applyBackgroundMode = useCallback(
    async (mode: BackgroundMode) => {
      const token = ++bgTokenRef.current;
      bgModeRef.current = mode;
      setBgMode(mode);
      const raw = rawStreamRef.current;
      if (!raw) return;
      if (mode === "none") {
        bgProcessorRef.current?.stop();
        bgProcessorRef.current = null;
        const camTrack = raw.getVideoTracks()[0];
        if (camTrack) {
          await replacePublishedVideoTrack(camTrack);
          if (bgTokenRef.current !== token) return;
          localStreamRef.current = raw;
          setLocalStream(raw);
        }
        setBgStatus(null);
        return;
      }
      setBgStatus("Loading background effect…");
      const processor = new BackgroundEffectProcessor();
      processor.onError = (message) => {
        // The effect died (model failed, one bad frame) — fall back to
        // the raw camera instead of leaving a broken tile.
        if (bgTokenRef.current !== token) return;
        setBgStatus(message);
        bgModeRef.current = "none";
        setBgMode("none");
        void applyBackgroundMode("none");
      };
      const output = await processor.start(raw, mode);
      if (bgTokenRef.current !== token) {
        // The user changed the mode while the model was loading.
        processor.stop();
        return;
      }
      if (!output) {
        bgProcessorRef.current = null;
        setBgStatus("Background effects are not available in this browser — showing your normal camera.");
        bgModeRef.current = "none";
        setBgMode("none");
        return;
      }
      const videoTrack = output.getVideoTracks()[0];
      if (!videoTrack) {
        processor.stop();
        bgProcessorRef.current = null;
        setBgStatus("Background effects are not available in this browser — showing your normal camera.");
        bgModeRef.current = "none";
        setBgMode("none");
        return;
      }
      bgProcessorRef.current = processor;
      // The published stream is the processed video track + the raw
      // mic tracks (same objects, so mic controls keep working).
      const published = new MediaStream([videoTrack, ...raw.getAudioTracks()]);
      await replacePublishedVideoTrack(videoTrack);
      if (bgTokenRef.current !== token) return;
      localStreamRef.current = published;
      setLocalStream(published);
      setBgStatus(null);
    },
    [replacePublishedVideoTrack],
  );
  const ensurePC = useCallback(
    (remoteId: string): RTCPeerConnection => {
      const existing = pcsRef.current.get(remoteId);
      if (existing) return existing;
      const pc = new RTCPeerConnection({ iceServers: iceServersRef.current });
      pcsRef.current.set(remoteId, pc);

      // Publish the local tracks (if the camera/mic are ready yet).
      const stream = localStreamRef.current;
      if (stream) {
        for (const track of stream.getTracks()) pc.addTrack(track, stream);
      }

      pc.ontrack = (e) => {
        const [stream] = e.streams;
        if (!stream) return;
        setRemoteStreams((prev) => {
          const next = { ...prev, [remoteId]: stream };
          remoteStreamsRef.current = next;
          return next;
        });
        failedPeersRef.current.delete(remoteId);
        setStatus("Connected directly — no server minutes");
        if (!joinedRef.current) {
          joinedRef.current = true;
          callbacksRef.current.onJoined?.();
        }
      };

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          sendSignal("ice", { from: userId, to: remoteId, candidate: e.candidate.toJSON() });
        }
      };

      const onFailed = () => {
        // The connection failed — record it; the fallback timer decides
        // whether to give up (5 s grace, in case ICE restarts).
        if (!failedPeersRef.current.has(remoteId)) {
          failedPeersRef.current.set(remoteId, Date.now());
        }
        setStatus("Direct connection failed — trying the fallback…");
      };
      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === "failed") onFailed();
        if (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") {
          failedPeersRef.current.delete(remoteId);
        }
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed") onFailed();
        if (pc.connectionState === "connected") {
          failedPeersRef.current.delete(remoteId);
          setStatus("Connected directly — no server minutes");
          if (!joinedRef.current) {
            joinedRef.current = true;
            callbacksRef.current.onJoined?.();
          }
        }
      };
      return pc;
    },
    [sendSignal, userId],
  );

  /** The initiator (smaller user id) offers to one remote peer. */
  const initiate = useCallback(
    async (remoteId: string) => {
      try {
        const pc = ensurePC(remoteId);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendSignal("offer", { from: userId, to: remoteId, sdp: offer });
      } catch (e) {
        callbacksRef.current.onError?.(
          e instanceof Error ? e.message : "Could not start the direct call.",
        );
      }
    },
    [ensurePC, sendSignal, userId],
  );

  // --- fallback timer ---------------------------------------------------
  // A present peer with no media after 30 s, or a failed connection that
  // does not recover within 5 s, means P2P is not going to work for this
  // pair — hand the classroom shell the fallback. If nobody else has
  // joined yet, the room simply waits (a late teacher is not a failure).
  useEffect(() => {
    const timer = setInterval(() => {
      if (fallbackFiredRef.current) return;
      const now = Date.now();
      const present = Array.from(presentPeersRef.current.entries());
      if (present.length === 0) return;
      const anyMedia = Object.keys(remoteStreamsRef.current).length > 0;
      if (anyMedia) return;
      const earliestSeen = Math.min(...present.map(([, p]) => p.seenAt));
      const failed = present.filter(([id]) => failedPeersRef.current.has(id));
      // Fast path only when EVERY present peer has failed (in a 1-to-1
      // class that is the one peer; with an admin observing, a single
      // failed observer must not kill a working class — the 30 s rule
      // below covers a failed student instead).
      const allFailed = failed.length === present.length && failed.length > 0;
      const failedLongEnough =
        allFailed &&
        failed.every(([id]) => now - (failedPeersRef.current.get(id) ?? 0) > FAILED_GRACE_MS);
      if (failedLongEnough || now - earliestSeen > NO_MEDIA_FALLBACK_MS) {
        fallbackFiredRef.current = true;
        setStatus("Direct connection did not work — switching to the cloud…");
        callbacksRef.current.onP2PFailed?.();
      }
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  // --- join: channel + local media --------------------------------------
  useEffect(() => {
    mountedRef.current = true;
    const supabase = createClientBrowser();
    const channel = supabase.channel(channelName, {
      config: { presence: { key: userId }, broadcast: { self: false } },
    });
    channelRef.current = channel;

    // Presence: who is in the room right now.
    channel.on("presence", { event: "sync" }, () => {
      const state = channel.presenceState() as Record<string, { user_id: string; name: string }[]>;
      const peers = new Map<string, { name: string; seenAt: number }>();
      for (const entries of Object.values(state)) {
        for (const entry of entries) {
          if (entry.user_id === userId) continue;
          const prev = presentPeersRef.current.get(entry.user_id);
          peers.set(entry.user_id, {
            name: entry.name ?? entry.user_id.slice(0, 8),
            seenAt: prev?.seenAt ?? Date.now(),
          });
        }
      }
      // Peers that left: close their connection.
      for (const id of Array.from(presentPeersRef.current.keys())) {
        if (!peers.has(id)) closePC(id);
      }
      // New peers: the shell re-sends the teacher's toggle values to
      // them (allow-self-unmute / allow-share), so a late joiner gets
      // the same rules as everyone already in the room.
      for (const id of peers.keys()) {
        if (!presentPeersRef.current.has(id)) callbacksRef.current.onPeerJoined?.(id);
      }
      presentPeersRef.current = peers;
      setRemoteNames((prev) => {
        const next = { ...prev };
        for (const [id, p] of peers) next[id] = p.name;
        return next;
      });
      if (peers.size > 0) {
        setStatus("The other person is here — connecting directly…");
        // Exactly one side offers: the peer with the smaller user id.
        // The other side waits for the offer. This avoids offer glare.
        for (const id of peers.keys()) {
          if (userId < id && !pcsRef.current.has(id)) void initiate(id);
        }
      } else {
        setStatus(
          peerName ? `Waiting for ${peerName} to join…` : "Waiting for the other person to join…",
        );
      }
    });

    // Signalling: offers, answers, ICE, mute/mic messages.
    channel.on("broadcast", { event: "offer" }, async ({ payload }: { payload: SignalPayload }) => {
      if (payload.to !== userId || !payload.sdp) return;
      try {
        const pc = ensurePC(payload.from);
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendSignal("answer", { from: userId, to: payload.from, sdp: answer });
      } catch (e) {
        callbacksRef.current.onError?.(
          e instanceof Error ? e.message : "Could not answer the direct call.",
        );
      }
    });
    channel.on("broadcast", { event: "answer" }, async ({ payload }: { payload: SignalPayload }) => {
      if (payload.to !== userId || !payload.sdp) return;
      try {
        const pc = pcsRef.current.get(payload.from);
        if (pc && pc.signalingState !== "stable") {
          await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        }
      } catch {
        // A late/duplicate answer — ignore.
      }
    });
    channel.on("broadcast", { event: "ice" }, async ({ payload }: { payload: SignalPayload }) => {
      if (payload.to !== userId || !payload.candidate) return;
      try {
        const pc = pcsRef.current.get(payload.from);
        if (pc) await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
      } catch {
        // A candidate that arrived before its offer — ignore.
      }
    });
    channel.on("broadcast", { event: "mute-me" }, ({ payload }: { payload: SignalPayload }) => {
      // Cooperative mute (no server to enforce it): the teacher asks,
      // this browser mutes its own microphone. See the header note.
      if (payload.to !== userId) return;
      setMicOn(false);
      localStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = false;
      });
    });
    channel.on("broadcast", { event: "mic-request" }, ({ payload }: { payload: SignalPayload }) => {
      if (payload.to !== userId) return;
      setMicRequest({ from: payload.fromName ?? "The teacher" });
    });
    // C2 — the teacher allows / stops this browser unmuting its own
    // mic. Cooperative (no server enforcement — see the header note).
    // Turning it off does not force-mute; it only blocks unmuting
    // (the teacher mutes with "mute-me" if needed).
    channel.on("broadcast", { event: "allow-self-unmute" }, ({ payload }: { payload: SignalPayload }) => {
      if (payload.to !== userId || typeof payload.value !== "boolean") return;
      allowSelfUnmuteRef.current = payload.value;
      setAllowSelfUnmute(payload.value);
    });
    // C3 — the teacher allows / stops this browser sharing its screen.
    channel.on("broadcast", { event: "allow-share" }, ({ payload }: { payload: SignalPayload }) => {
      if (payload.to !== userId || typeof payload.value !== "boolean") return;
      setShareGranted(payload.value);
    });
    channel.on("broadcast", { event: "bye" }, ({ payload }: { payload: SignalPayload }) => {
      closePC(payload.from);
    });

    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        void channel.track({ user_id: userId, name: userName });
      }
    });

    // Local camera + mic (observers publish nothing).
    let cancelled = false;
    if (!isObserver) {
      navigator.mediaDevices
        .getUserMedia({ video: true, audio: MIC_CAPTURE })
        .then((stream) => {
          if (cancelled) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          if (startMuted) {
            stream.getAudioTracks().forEach((t) => {
              t.enabled = false;
            });
          }
          rawStreamRef.current = stream;
          localStreamRef.current = stream;
          setLocalStream(stream);
          // The stream arrived after some PCs were created: add its
          // tracks to them and renegotiate where this side is the
          // initiator (the receiver just answers the new offer).
          for (const [remoteId, pc] of pcsRef.current) {
            let added = false;
            for (const track of stream.getTracks()) {
              if (!pc.getSenders().some((s) => s.track === track)) {
                pc.addTrack(track, stream);
                added = true;
              }
            }
            if (added && userId < remoteId && pc.signalingState === "stable") {
              void pc
                .createOffer()
                .then((offer) => pc.setLocalDescription(offer))
                .then(() => {
                  const sdp = pc.localDescription;
                  if (sdp) sendSignal("offer", { from: userId, to: remoteId, sdp });
                })
                .catch(() => {
                  // Renegotiation failed — the fallback timer handles it.
                });
            }
          }
        })
        .catch((e) => {
          // No camera/mic (denied or missing): the peer can still receive
          // the other side's media — only publishing is impossible.
          const message =
            e instanceof Error && e.name === "NotAllowedError"
              ? "Camera/microphone permission was denied — you can still see and hear the other person, but they cannot see or hear you."
              : "Could not open the camera/microphone — you can still see and hear the other person.";
          setError(message);
          callbacksRef.current.onError?.(message);
        });
    }

    // Hand the control handle to the classroom shell once.
    callbacksRef.current.onReady?.({
      kind: "p2p",
      muteRemoteAudio: async (targetId: string) => {
        sendSignal("mute-me", { from: userId, to: targetId });
      },
      lowerRemoteHand: () => Promise.resolve(),
      requestMic: async (targetId: string) => {
        sendSignal("mic-request", { from: userId, to: targetId, fromName: userName });
      },
      setAllowSelfUnmute: async (targetId: string, value: boolean) => {
        sendSignal("allow-self-unmute", { from: userId, to: targetId, value });
      },
      setAllowShare: async (targetId: string, value: boolean) => {
        sendSignal("allow-share", { from: userId, to: targetId, value });
      },
    });

    return () => {
      mountedRef.current = false;
      cancelled = true;
      try {
        void channel.send({ type: "broadcast", event: "bye", payload: { from: userId } });
      } catch {
        // Channel already gone.
      }
      for (const id of Array.from(pcsRef.current.keys())) closePC(id);
      bgProcessorRef.current?.stop();
      bgProcessorRef.current = null;
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
      // The raw camera track is not in the published stream while an
      // effect is on — stop it too so the camera light goes off.
      rawStreamRef.current?.getTracks().forEach((t) => t.stop());
      rawStreamRef.current = null;
      void supabase.removeChannel(channel);
      channelRef.current = null;
      callbacksRef.current.onLeft?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelName, userId]);

  // --- local controls ---------------------------------------------------

  const toggleMic = useCallback(() => {
    setMicOn((prev) => {
      // C2 — unmuting your own mic is blocked while the teacher has
      // turned self-unmute off. Muting yourself is always allowed.
      if (!prev && !allowSelfUnmuteRef.current) return prev;
      const next = !prev;
      localStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = next;
      });
      return next;
    });
    setMicRequest(null);
  }, []);

  // C4 — noise suppression on this browser's own microphone, live:
  // re-apply the browser constraint to the audio track (no re-join).
  const toggleNoiseSuppression = useCallback(() => {
    setNoiseSuppression((prev) => {
      const next = !prev;
      const track = localStreamRef.current?.getAudioTracks()[0];
      if (track) {
        void track.applyConstraints({ noiseSuppression: next }).catch(() => {
          // This browser will not change the constraint — the button
          // still reflects the request; the mic keeps working.
        });
      }
      return next;
    });
  }, []);

  const toggleCam = useCallback(() => {
    const next = !camOn;
    setCamOn(next);
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = next;
    });
    // Pause the effect processor while the camera is off (saves CPU);
    // it resumes with the last mask when the camera comes back on.
    bgProcessorRef.current?.setPaused(!next);
  }, [camOn]);

  const toggleShare = useCallback(async () => {
    if (!canShareEffective) return;
    // sharingRef (not the state) decides: the screen track's onended
    // handler closes over this callback, so a state closure would be
    // stale and would RESTART sharing instead of stopping it.
    if (sharingRef.current) {
      // Stop sharing: restore the camera track in every connection.
      const camTrack = localStreamRef.current?.getVideoTracks()[0];
      for (const pc of pcsRef.current.values()) {
        const sender = pc.getSenders().find((s) => s.track?.kind === "video");
        if (sender && camTrack) {
          try {
            await sender.replaceTrack(camTrack);
          } catch {
            // Connection gone — ignore.
          }
        }
      }
      // The background effect resumes on the restored camera track
      // (unless the camera itself is off).
      if (camOn) bgProcessorRef.current?.setPaused(false);
      sharingRef.current = false;
      setSharing(false);
      return;
    }
    try {
      const screen = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const screenTrack = screen.getVideoTracks()[0];
      if (!screenTrack) return;
      // The effect does not apply to the shared screen — pause it so
      // it stops burning CPU while sharing.
      bgProcessorRef.current?.setPaused(true);
      for (const pc of pcsRef.current.values()) {
        const sender = pc.getSenders().find((s) => s.track?.kind === "video");
        if (sender) {
          await sender.replaceTrack(screenTrack);
        } else if (localStreamRef.current) {
          pc.addTrack(screenTrack, localStreamRef.current);
        }
      }
      sharingRef.current = true;
      setSharing(true);
      screenTrack.onended = () => {
        void toggleShare();
      };
    } catch {
      // The user cancelled the share picker — nothing to do.
    }
  }, [canShareEffective, camOn]);

  const remoteIds = Object.keys(remoteStreams);

  return (
    <div className="flex h-full flex-col bg-emerald-950">
      <div className="flex flex-1 flex-wrap items-center justify-center gap-3 overflow-auto p-3">
        {/* Local tile */}
        {!isObserver && (
          <div className="relative aspect-video w-full max-w-md overflow-hidden rounded-xl bg-slate-900">
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className="h-full w-full object-cover"
            />
            <span className="absolute bottom-2 left-2 rounded bg-black/60 px-2 py-0.5 text-xs font-semibold text-white">
              You{sharing ? " (sharing screen)" : ""}
            </span>
            {!camOn && (
              <span className="absolute inset-0 flex items-center justify-center text-2xl font-bold text-white">
                {initials(userName)}
              </span>
            )}
          </div>
        )}
        {/* Remote tiles */}
        {remoteIds.map((id) => (
          <div
            key={id}
            className="relative aspect-video w-full max-w-md overflow-hidden rounded-xl bg-slate-900"
          >
            <video
              ref={(el) => {
                remoteVideoRefs.current[id] = el;
                if (el) el.srcObject = remoteStreams[id];
              }}
              autoPlay
              playsInline
              className="h-full w-full object-cover"
            />
            <span className="absolute bottom-2 left-2 rounded bg-black/60 px-2 py-0.5 text-xs font-semibold text-white">
              {remoteNames[id] ?? "Student"}
            </span>
          </div>
        ))}
        {remoteIds.length === 0 && (
          <p className="w-full text-center text-sm text-emerald-100/80">{status}</p>
        )}
      </div>

      {micRequest ? (
        <div className="mx-3 mb-2 flex items-center justify-between gap-2 rounded-xl bg-amber-100 px-3 py-2 text-sm text-amber-900">
          <span>{micRequest.from} is asking you to unmute.</span>
          <span className="flex gap-2">
            <button
              type="button"
              onClick={toggleMic}
              disabled={!allowSelfUnmute}
              title={
                allowSelfUnmute
                  ? "Unmute your microphone"
                  : "The teacher has turned off self-unmute — ask them to let you unmute"
              }
              className="rounded-lg bg-amber-600 px-3 py-1 text-xs font-bold text-white disabled:opacity-50"
            >
              Unmute
            </button>
            <button
              type="button"
              onClick={() => setMicRequest(null)}
              className="rounded-lg border border-amber-300 px-3 py-1 text-xs font-semibold"
            >
              Not now
            </button>
          </span>
        </div>
      ) : null}

      {error ? (
        <p className="mx-3 mb-2 rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>
      ) : null}

      {bgStatus ? (
        <p className="mx-3 mb-2 rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{bgStatus}</p>
      ) : null}

      <div className="flex items-center justify-center gap-2 border-t border-white/10 px-3 py-2">
        {!isObserver && (
          <>
            <button
              type="button"
              onClick={toggleMic}
              disabled={!micOn && !allowSelfUnmute}
              title={
                !micOn && !allowSelfUnmute
                  ? "The teacher has turned off self-unmute — ask them to let you unmute"
                  : micOn
                    ? "Mute your microphone"
                    : "Unmute your microphone"
              }
              className={`rounded-full px-4 py-2 text-sm font-semibold disabled:opacity-50 ${
                micOn ? "bg-white text-emerald-900" : "bg-red-500 text-white"
              }`}
            >
              {micOn ? "Mute" : "Unmute"}
            </button>
            <button
              type="button"
              onClick={toggleCam}
              className={`rounded-full px-4 py-2 text-sm font-semibold ${
                camOn ? "bg-white text-emerald-900" : "bg-red-500 text-white"
              }`}
            >
              {camOn ? "Camera off" : "Camera on"}
            </button>
            <button
              type="button"
              onClick={toggleNoiseSuppression}
              title="Reduce background noise on your own microphone (browser noise suppression — this setting only, no levels)"
              className={`rounded-full px-4 py-2 text-sm font-semibold ${
                noiseSuppression ? "bg-white text-emerald-900" : "bg-red-500 text-white"
              }`}
            >
              Noise {noiseSuppression ? "on" : "off"}
            </button>
            <label className="sr-only" htmlFor="p2p-background">
              Background effect
            </label>
            <select
              id="p2p-background"
              value={bgMode}
              disabled={!localStream}
              title="Background effect on your own camera — processed on your device, the other person sees the result. Processed video is capped at 640x360."
              onChange={(e) => void applyBackgroundMode(e.target.value as BackgroundMode)}
              className="rounded-full bg-white px-3 py-2 text-sm font-semibold text-emerald-900 disabled:opacity-50"
            >
              {BACKGROUND_MODES.map((m) => (
                <option key={m.id} value={m.id}>
                  Background: {m.label}
                </option>
              ))}
            </select>
            {canShareEffective && (
              <button
                type="button"
                onClick={toggleShare}
                className={`rounded-full px-4 py-2 text-sm font-semibold ${
                  sharing ? "bg-amber-400 text-emerald-950" : "bg-white text-emerald-900"
                }`}
              >
                {sharing ? "Stop sharing" : "Share screen"}
              </button>
            )}
          </>
        )}
        <span className="ml-2 text-xs text-emerald-100/70">
          Direct connection — no server minutes
        </span>
      </div>
    </div>
  );
}

// Re-exported so ClassroomRoom can show a name fallback for tiles.
export function p2pInitials(name: string): string {
  return initials(name);
}
