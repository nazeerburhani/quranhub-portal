// Video routing — P2P + Google Meet ONLY (owner order 20 Nov 07:39:
// keep only our own unlimited P2P and unlimited Meet; REMOVE the rest).
//
// The portal's calling is now exactly two providers, both unlimited and
// both free with no card:
//   1. P2P direct (p2p) — OUR OWN calling: teacher and student connect
//      browser-to-browser, no vendor, no minutes, no card. Always tried
//      first. If the direct connection fails, the classroom falls back
//      to Google Meet automatically (see P2PRoom.tsx + the token route).
//   2. Google Meet (meet) — the fallback and the per-class choice. A
//      class booked as Meet stores its Meet link at booking time; a P2P
//      failure falls back to Meet by creating the link on demand (see
//      lib/meet.ts ensureMeetLinkForClass). Meet is unlimited for free
//      1-to-1 calls (24h/meeting). Meet cannot be embedded — the video
//      runs in Meet, the portal's features run on the classroom page.
//
// REMOVED 20 Nov 2026 (owner order): LiveKit Cloud, Agora, Stream,
// Daily.co, 100ms and the self-hosted LiveKit SFU on Render — their code,
// token/call routes, room components, env vars, caps and docs are all
// gone. Never fall back to a removed provider. The old metered providers
// were verified live and working, but the owner wants only the two
// unlimited ones; see PROVIDERS.md for the removal record.
import { isMeetConfigured } from "./meet";
import type { VideoProvider } from "./usage";

/** P2P needs no account and no keys — it is always available. Meet is
 *  available once the Google Calendar OAuth credentials are set (see
 *  lib/meet.ts); until then it is skipped and P2P stands alone. */
export function isConfigured(provider: VideoProvider): boolean {
  if (provider === "p2p") return true;
  if (provider === "meet") return isMeetConfigured();
  return false;
}

/**
 * Ordered providers to try for a new room/token: P2P first, then Google
 * Meet as the fallback. When Meet is not connected yet this returns
 * ["p2p"] only — a P2P failure then reports plainly that Meet is not
 * connected instead of silently trying a removed provider.
 */
export async function resolveProviderOrder(): Promise<VideoProvider[]> {
  return isMeetConfigured() ? ["p2p", "meet"] : ["p2p"];
}
