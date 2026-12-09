// /call — in-portal Call Now screen (1-to-1).
// P2P ONLY (owner order 20 Nov 07:39: keep only our own unlimited P2P
// and unlimited Meet; REMOVE the rest). Calls are direct
// browser-to-browser over the portal's own P2P calling — no vendor, no
// minutes, no card, unlimited. There is no token at all — both sides
// mint their ICE config + signalling channel in the browser (lib/p2p.ts,
// static-export version). Leaving logs the call minutes (kind "call").
// Moved from /call/[room] — dynamic segments cannot be statically
// exported, so this page reads ?room= instead.
"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import P2PRoom from "@/components/classroom/P2PRoom";
import { PrimaryButton, SecondaryButton } from "@/components/ui";
import { createClientBrowser } from "@/lib/supabase-browser";
import { p2pCallChannel, p2pIceServers } from "@/lib/p2p";

function CallInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const roomName = decodeURIComponent(searchParams.get("room") ?? "");
  /** P2P only: ICE servers + signalling channel minted in the browser. */
  const [iceServers, setIceServers] = useState<RTCIceServer[] | null>(null);
  const [p2pChannel, setP2pChannel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [myId, setMyId] = useState<string | null>(null);
  const joinedAtRef = useRef(Date.now());
  const loggedRef = useRef(false);

  // P2P needs the real user id (it is the peer's presence identity).
  useEffect(() => {
    (async () => {
      const supabase = createClientBrowser();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user) setMyId(user.id);
    })();
  }, []);

  // Mint the ICE config + signalling channel for this call room. The
  // caller and the callee (from the missed-call notification link) both
  // run this — there is no token to pass between them.
  // (Was POST /api/rooms/call-token: the room id embeds the caller +
  // target id prefixes, and the request was allowed only when the
  // requester's id prefix appears in the name — reproduced here.)
  useEffect(() => {
    (async () => {
      try {
        if (!roomName) throw new Error("No call room was given.");
        if (!roomName.startsWith("qh-call-")) {
          throw new Error("roomName must be a call room (qh-call-…)");
        }
        const supabase = createClientBrowser();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user) throw new Error("Not signed in — please sign in again.");
        if (!roomName.includes(user.id.slice(0, 8))) {
          throw new Error("You are not a party to this call");
        }
        const servers = await p2pIceServers(roomName);
        setIceServers(servers);
        setP2pChannel(p2pCallChannel(roomName));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not join the call.");
      } finally {
        setLoading(false);
      }
    })();
  }, [roomName]);

  // Log the call minutes directly (was POST /api/usage → logMinutes).
  // RLS "usage_minutes: any signed-in user logs" allows the insert.
  const logMinutes = useCallback(async () => {
    if (loggedRef.current) return;
    loggedRef.current = true;
    const minutes = Math.max(1, Math.round((Date.now() - joinedAtRef.current) / 60000));
    try {
      const supabase = createClientBrowser();
      const now = new Date();
      const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
      await supabase.from("usage_minutes").insert({
        month,
        class_id: null,
        minutes,
        kind: "call",
        provider: "p2p",
      });
    } catch {
      // Usage logging is best-effort.
    }
  }, []);

  const leave = useCallback(async () => {
    await logMinutes();
    router.push("/contacts");
  }, [logMinutes, router]);

  if (loading) {
    return (
      <div className="py-16 text-center">
        <p className="text-lg font-semibold text-slate-700">Joining your call…</p>
      </div>
    );
  }

  const ready = iceServers !== null;
  if (error || !ready) {
    return (
      <div className="py-16 text-center">
        <p className="text-lg font-semibold text-red-700">Could not join the call</p>
        <p className="mt-1 text-sm text-slate-500">{error ?? "No call details were issued."}</p>
        <div className="mt-4">
          <SecondaryButton onClick={() => router.push("/contacts")}>Back to contacts</SecondaryButton>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-bold text-slate-900">Call</h1>
        <PrimaryButton onClick={() => void leave()}>End call</PrimaryButton>
      </div>
      <div className="relative h-[480px] overflow-hidden rounded-2xl">
        {iceServers && myId ? (
          <P2PRoom
            iceServers={iceServers}
            channel={p2pChannel ?? `p2p-call-${roomName}`}
            userId={myId}
            userName="You"
            canShare
            onJoined={() => {
              joinedAtRef.current = Date.now();
            }}
            onError={(message) => setError(message)}
          />
        ) : (
          <p className="flex h-full items-center justify-center bg-slate-900 text-sm text-slate-300">
            {myId ? "The direct call details are missing." : "Loading your call…"}
          </p>
        )}
      </div>
    </div>
  );
}

export default function CallPage() {
  return (
    <Suspense
      fallback={
        <div className="py-16 text-center">
          <p className="text-lg font-semibold text-slate-700">Joining your call…</p>
        </div>
      }
    >
      <CallInner />
    </Suspense>
  );
}
