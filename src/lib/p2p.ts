// P2P WebRTC — the portal's OWN calling system (owner order 20 Nov 06:49:
// "our own calling, like Zoom or Daily.co, built into the portal, with the
// features I told you about").
//
// No vendor, no minutes, no card: the teacher's and the student's browsers
// connect DIRECTLY to each other (peer-to-peer). Media never passes
// through a vendor server, so there is nothing to meter and nothing to
// bill. Signalling (who is in the room, SDP offers/answers, ICE
// candidates) rides on the portal's own Supabase Realtime channel — the
// portal already pays nothing for it on the Supabase free tier.
//
// What P2P needs from the network: both browsers must reach each other.
// Most home networks connect directly (STUN only). When both sides sit
// behind strict NATs, a TURN relay is needed. The relay is Metered Open
// Relay (built in below, credentials minted server-side) — env TURN
// vars override it when our own relay exists (none yet — Render deploy
// is card-gated, verified live 20 Nov 2026; see PROVIDERS.md).
// Until a relay answers, the classroom falls back to Google Meet
// automatically when a direct connection fails (see P2PRoom.tsx).
//
// STATIC-EXPORT VERSION: the TURN credentials are minted IN THE BROWSER
// with WebCrypto (HMAC-SHA1) instead of node:crypto — so
// mintOpenRelayCredentials / openRelayIceServers / p2pIceServers are now
// ASYNC (they return Promises). Callers must await them. The Open Relay
// static-auth secret is public by design (see below); no private
// credential is embedded. Env TURN overrides (TURN_URLS /
// TURN_USERNAME / TURN_CREDENTIAL) do NOT exist in a static browser
// bundle — Open Relay is always the relay until an Edge Function mints
// env TURN credentials (not built yet).

/** Free public STUN — always in the ICE config, no account needed. */
export const P2P_STUN_URL = "stun:stun.l.google.com:19302";

/**
 * Metered Open Relay — the built-in TURN relay for P2P (20 Nov 2026).
 *
 * Verified live from Metered's own docs (https://www.metered.ca/tools/openrelay/,
 * fetched 20 Nov 2026): the Open Relay project publishes a STATIC AUTH
 * secret for its TURN server, and integrators mint time-limited
 * credentials from it — the same mechanism Nextcloud Talk uses, per the
 * docs ("To use the TURN Server with those services use the static auth
 * url which is `staticauth.openrelay.metered.ca`", secret
 * `openrelayprojectsecret`, entries for ports 80 and 443). The secret is
 * PUBLIC BY DESIGN (printed on their docs page for integrators to embed
 * in their servers); it is NOT a private account credential and it did
 * NOT come from .env — do not "rotate" it or treat it as leaked.
 *
 * Reachability verified 20 Nov 2026 from this sandbox:
 * `staticauth.openrelay.metered.ca` resolves and accepts TCP on 80/443.
 *
 * Honest limit (say it plainly): Open Relay gives **20 GB/month free
 * ≈ 22 relayed 30-min 1-to-1 classes/month**. It is a BRIDGE, not the
 * long-term answer — most pairs connect directly (STUN only, zero relay
 * quota spent); the relay only spends quota for strict-NAT pairs, and
 * when it is exhausted those pairs fall back to Google Meet by design. The
 * long-term relay would be our own coturn server, but NO card-free host
 * exists for it: Render deploy is card-gated (verified live 20 Nov
 * 2026 — the Deploy button opens an "Add Card" dialog; the user has no
 * card at all). Until a card-free host is found, the self-hosted SFU +
 * own TURN stay code-only — P2P + Open Relay + Meet still deliver the
 * unlimited calling the owner ordered.
 */
export const OPENRELAY_TURN_HOST = "staticauth.openrelay.metered.ca";
export const OPENRELAY_TURN_URLS = [
  "turn:staticauth.openrelay.metered.ca:80",
  "turn:staticauth.openrelay.metered.ca:443",
  // Same documented 443 port with explicit TCP transport — for browsers
  // behind firewalls that block UDP. The docs state the server supports
  // both TCP and UDP on 80/443.
  "turn:staticauth.openrelay.metered.ca:443?transport=tcp",
];
export const OPENRELAY_STATIC_AUTH_SECRET = "openrelayprojectsecret";
/** TURN REST credentials live 24h (the standard Nextcloud-style TTL). */
export const OPENRELAY_CREDENTIAL_TTL_SECONDS = 24 * 60 * 60;

/**
 * Cloudflare Realtime TURN — DEAD (verified live 20 Nov 2026, user's own
 * phone browser): a free Cloudflare account CAN be created with no card
 * (GitHub sign-in worked), but Realtime TURN credentials CANNOT be
 * created without a payment method — the TURN page forces a card
 * checkout before activation. No card exists and the free-only rule
 * forbids one, so Cloudflare is NOT a TURN option for this project. Do
 * not re-add it without re-verifying live.
 */

/**
 * Mint time-limited Open Relay TURN credentials (TURN REST API:
 * username `<expiryUnix>:<scope>`, credential
 * base64(HMAC-SHA1(static secret, username))). Browser-safe: HMAC-SHA1
 * via WebCrypto (crypto.subtle), so this is async. The static-auth
 * secret is PUBLIC BY DESIGN (see above) — minting in the browser
 * exposes nothing private.
 */
export async function mintOpenRelayCredentials(scope: string): Promise<{
  username: string;
  credential: string;
}> {
  const expiry =
    Math.floor(Date.now() / 1000) + OPENRELAY_CREDENTIAL_TTL_SECONDS;
  const username = `${expiry}:${scope}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(OPENRELAY_STATIC_AUTH_SECRET),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(username));
  const bytes = new Uint8Array(sig);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  const credential = btoa(binary);
  return { username, credential };
}

/** One Open Relay ICE entry, credentials freshly minted for `scope`. */
export async function openRelayIceServers(scope: string): Promise<RTCIceServer> {
  const { username, credential } = await mintOpenRelayCredentials(scope);
  return { urls: OPENRELAY_TURN_URLS, username, credential };
}

/**
 * ICE servers for the browser: Google STUN always, plus TURN.
 * Metered Open Relay, credentials minted in the browser from the public
 * static-auth secret (see above). Env TURN overrides do not exist in a
 * static browser bundle — see the file header.
 */
export async function p2pIceServers(scope = "quranhub"): Promise<RTCIceServer[]> {
  const servers: RTCIceServer[] = [{ urls: P2P_STUN_URL }];
  servers.push(await openRelayIceServers(scope));
  return servers;
}

/** True when a TURN relay is configured (direct P2P still works without it). */
export function p2pTurnConfigured(): boolean {
  // Open Relay is always on in the static build (no env to disable it
  // from the browser).
  return true;
}

/**
 * P2P needs no server account and no keys, so it is ALWAYS "configured"
 * — it is the first candidate in the routing order (see lib/video-routing.ts).
 */
export function isP2PConfigured(): boolean {
  return true;
}

/** Supabase Realtime channel carrying one class's P2P signalling. */
export function p2pChannelName(classId: string): string {
  return `p2p-class-${classId}`;
}

/** Supabase Realtime channel carrying one Call Now call's P2P signalling. */
export function p2pCallChannel(roomName: string): string {
  return `p2p-call-${roomName}`;
}

/** Unique room name for one Call Now (1-to-1) call. The caller + target
 *  id prefixes are embedded so /api/rooms/call-token can verify that the
 *  requester is a party to the call. */
export function p2pCallRoomName(callerId: string, targetId: string): string {
  return `qh-call-${callerId.slice(0, 8)}-${targetId.slice(0, 8)}-${Date.now().toString(36)}`;
}
