# Build report — Unlimited calling: P2P + self-hosted SFU + Google Meet

**Date:** 20 Nov 2026 (06:45–08:00 PKT) · **Coordinator:** 909ad07b
**Base:** master `c71b5b2` (Addendum-2) · **Build:** `npm run build` green
**Deploy:** NOT attempted — Vercel 429 until Fri 20 Nov 23:25 PKT (hard stop).
**Migration 006:** written, validated locally on Postgres 16 — NOT applied
live (the parent applies it via the Supabase SQL Editor after this build).

## Owner orders behind this build

- 20 Nov 06:44–06:45: "connect Google Meet API or find another free one,
  add our features into it; unlimited calling minutes free API; find it."
- 20 Nov 06:49 (clarification): "make OUR OWN calling thing like Zoom or
  Daily.co and add it to the portal with the features I told you about."
  → P2P is the primary "own calling" system; the self-hosted SFU is phase 2.

## What was built

### 1. P2P WebRTC — provider "p2p", FIRST in the routing order
- `src/lib/p2p.ts` — ICE config (Google STUN `stun:stun.l.google.com:19302`
  built in; TURN from env vars only `TURN_URLS` / `TURN_USERNAME` /
  `TURN_CREDENTIAL` — never hardcoded), signalling channel naming.
- `src/components/classroom/P2PRoom.tsx` — full-mesh WebRTC room over a
  Supabase Realtime signalling channel (presence + broadcast offers/
  answers/ICE). Smaller user id initiates (no offer glare). Local
  camera/mic, screen share via `getDisplayMedia` (replaces the camera
  track; restores it on stop), mic/cam toggles, mic-request prompt,
  cooperative mute (a "mute-me" message — see the honest limit below).
- `src/app/api/rooms/[id]/token/route.ts` — P2P branch returns
  `{ iceServers, channel }` (no server token exists). `?skip=p2p` drops
  P2P from the candidates — the classroom uses it for the automatic
  fallback: if no media arrives from a present peer within 30 s, or a
  connection fails and does not recover within 5 s, `onP2PFailed()` fires
  once and the room reopens on LiveKit. A late teacher is NOT a failure
  (the room waits while nobody else has joined).
- Call Now: `POST /api/rooms/call` (P2P branch), `POST
  /api/rooms/call-token` (returns ICE + channel, no token),
  `/call/[room]` (P2P render), `ContactsList.tsx` (p2p navigation).
- **Honest limit:** remote mute on P2P is cooperative — there is no
  server to enforce it. On LiveKit/Agora/Stream the mute is
  server-enforced. All classroom features work on P2P because they are
  portal-side (whiteboard, Lesson, Notes, Chat, Polls, hand raise, lock,
  waiting room, attendance, recording, screen share).
- TURN is Metered Open Relay by default (credentials minted server-side
  from the public static-auth secret; 20 GB/month free ≈ 22 relayed
  classes/month — a bridge): strict-NAT pairs use it, and fall back to
  LiveKit when its quota is spent. Cloudflare Realtime TURN is DEAD
  (verified live 20 Nov 2026 — card-gated at checkout); see the addendum
  at the end of this report.

### 2. Self-hosted LiveKit OSS on Render — provider "selfhosted", second
- `src/lib/selfhosted.ts` — LiveKit server SDK against the portal's OWN
  LiveKit server (`RENDER_LIVEKIT_URL` / `RENDER_LIVEKIT_API_KEY` /
  `RENDER_LIVEKIT_API_SECRET` — env only, account does NOT exist yet).
  Token minting (same grants as LiveKit Cloud), server-side host mute,
  `isSelfhostedWarm()` (8 s timeout — a sleeping free instance falls
  through to LiveKit Cloud instead of making the class wait 30–60 s).
- Same `LiveKitRoom` component with `provider="selfhosted"` (the mute
  route now takes `provider` in the body and mutes on the matching server).
- Hard cap **10,000 min/month** (Render 100 GB bandwidth ≈ 13,320 min).
- **Fit evaluation (published figures, NOT live-tested):** RAM fits
  (idle ~15–50 MB, one 1-to-1 room ~50–200 MB, Render free 512 MB);
  CPU is the tight part (~0.1–0.2 cores/room vs 0.1 CPU free) — ONE
  concurrent 1-to-1 class fits, two will stutter; bandwidth caps at
  ~222 classes/month; cold start 30–60 s (handled by the warm-up check);
  Render exposes only HTTP(S) ports, so media must use ICE-TCP/TURN
  over 443 — UDP media is NOT available on Render. If the live test
  shows media failing, this provider is dropped and P2P + LiveKit Cloud
  carry the load. **Verdict: build it, keep it second, never force it.**

### 3. Google Meet fallback — provider "meet", per-class choice
- `src/lib/meet.ts` — Google Calendar API (`events.insert` +
  `conferenceData`) creates a Meet link at booking time; one link per
  class, reused weekly; no guests added (no unwanted invitations).
  `nextClassOccurrence()` computes the next concrete occurrence in the
  class timezone (Intl-based, no date library). `deleteMeetEvent()`
  cleans up orphaned events when a class insert fails.
- `src/app/api/auth/google/callback/route.ts` — the OAuth redirect
  target. Exchanges the code, shows the refresh token ONCE to a
  signed-in admin (never logged/stored). **Redirect URI (must be
  registered exactly in Google Cloud):**
  `https://portal.quranhub.online/api/auth/google/callback`
- Classroom: a "Join on Google Meet" button (Meet opens in a new tab —
  it CANNOT be embedded) PLUS the portal's own tabs (Lesson/Whiteboard/
  Notes/Chat/Polls) on the same page. Meet's own UI cannot be extended —
  the portal's features live in the portal around the Meet window.
- Class forms (teacher + admin) have a Video select: "Portal calling"
  (auto) or "Google Meet". The Meet link is created BEFORE the class
  insert — if Google cannot create it, no class is created. The PATCH
  routes create the link the same way when a class is switched to Meet.

### Routing order (after this build)
`p2p → selfhosted → settings primary (default livekit) → agora → stream → daily`
(Meet is per-class only, never in the global order.) A class's pinned
`video_provider` is tried before the order. Caps unchanged for the
metered providers; P2P and Meet are unlimited (free = 0, no hard cap);
self-hosted hard cap 10,000. The Usage meter now shows the first
METERED provider (P2P would otherwise hide the LiveKit/Agora/Stream
usage); the split lists all 8 providers.

### Migration 006 (`supabase/migrations/006_unlimited.sql`)
- `classes.video_provider` (check: p2p/selfhosted/livekit/agora/stream/
  hms/daily/meet), `classes.meet_link`, `classes.meet_event_id`,
  index on `video_provider`.
- `usage_minutes.provider` check extended with p2p/selfhosted/meet
  (004's check is dropped and re-added).
- Validated locally on Postgres 16.2 (chain 001→006 clean, idempotent
  re-run of 004/005/006) — via `/tmp/validate_migrations_006.py`
  (pgserver-bundled Postgres 16.2, same SQL and order as
  `supabase/validate-migrations.sh`, which needs a `postgres` OS user +
  system Postgres that this sandbox does not have; the bundle lacked
  pgcrypto, so a stub control file was used — `gen_random_uuid()` is
  core in PG13+, only 001's `CREATE EXTENSION` line needed it).
- **Apply order: 006 BEFORE deploying** — otherwise logging P2P/Meet/
  self-hosted minutes would fail the old provider check.

## Verification done
- `npx tsc --noEmit` — clean.
- `npm run build` — passes (new route `/api/auth/google/callback` built).
- Migration chain validated locally (see above).

## NOT verified yet (needs a live run after the deploy reset)
- A real two-browser P2P class (direct connection + the LiveKit
  fallback path), a Meet class (link creation + join button), a
  self-hosted class (Render not deployed yet), TURN relaying via Open
  Relay (minted credentials — needs a live two-browser test with a
  relayed candidate in `chrome://webrtc-internals`).

## Still needs credentials (nothing was signed up for here)
- **Cloudflare Realtime TURN** — ❌ DEAD (verified live 20 Nov 2026,
  user's own phone browser): a free account CAN be created with no card
  (GitHub sign-in worked), but TURN credentials are card-gated at
  checkout. Replaced by Metered Open Relay (wired — see addendum below).
  Do not re-add without re-verifying live.
- **Render account + LiveKit OSS deploy** — ❌ DEAD for the no-card
  path (verified live 20 Nov 07:34): account created + verified
  (info@), service configured, but Deploy demanded a card — nothing
  deployed, no public URL, no usable keys. Self-hosted SFU stays
  code-only until a card-free host is found; the Render account
  (info@, verified) exists for later use.
- **Google Cloud OAuth (Calendar)** — separate browser setup: project +
  Calendar API + OAuth client with the redirect URI above + refresh
  token → `GOOGLE_CALENDAR_*` in Vercel. Full steps in `PROVIDERS.md`.
- **SMTP_PASS** (pre-existing blocker) and **M6 first live test** —
  unchanged from before this build.

## Files changed (28 modified + 6 new)
New: `src/lib/p2p.ts`, `src/lib/selfhosted.ts`, `src/lib/meet.ts`,
`src/components/classroom/P2PRoom.tsx`,
`src/app/api/auth/google/callback/route.ts`,
`supabase/migrations/006_unlimited.sql`.
Modified: token/call/call-token/mute routes, both class create + both
class PATCH routes, `class-form.ts`, `types.ts`, `settings-constants.ts`,
`usage.ts`, `video-routing.ts`, `ClassroomRoom.tsx`, `LiveKitRoom.tsx`,
`/call/[room]` page, `ContactsList.tsx`, both class forms, admin
Settings/Usage pages, `UsageMeter.tsx`, `.env.example`, `PROVIDERS.md`,
`supabase/validate-migrations.sh`, this report.

---

## Addendum — Cloudflare TURN dead, Open Relay wired (20 Nov 2026)

**Cloudflare verdict (verified live, user's own phone browser, device task
aa9544a0):** a free Cloudflare account CAN be created with no card (GitHub
sign-in as nazeerburhani worked; the Turnstile checkbox was shown but
"Continue with GitHub" proceeded without a puzzle), BUT Realtime TURN
credentials CANNOT be created without a payment method — the TURN page
redirects to a subscribe/checkout page demanding card details before
activation ("Due today $0/month", 1,000 GB/month included, then
$0.05/GB). No card was entered, no subscription activated, no TURN key
created. The 1,000 GB free allowance is real but card-gated. **Cloudflare
TURN is DEAD for this project** (no card exists, free-only rule). Owner
order 07:26: use another free service instead of Cloudflare.

**What replaced it — Metered Open Relay, wired as the default TURN:**

- Endpoints/credentials verified from Metered's own live docs
  (https://www.metered.ca/tools/openrelay/, fetched 20 Nov 2026) — NOT
  recalled values: static-auth host `staticauth.openrelay.metered.ca`,
  public secret `openrelayprojectsecret` (published on the docs page for
  integrators; public by design), entries for ports 80 and 443. The
  legacy `openrelayproject` username/password is NOT on the current docs
  page and was NOT used.
- `src/lib/p2p.ts` now mints time-limited credentials server-side
  (TURN REST API: `<expiryUnix>:<scope>` / base64(HMAC-SHA1(secret,
  username)), 24h TTL) in the token/call/call-token routes, which pass a
  per-class/per-call scope. Reachability verified from this sandbox:
  the host resolves and accepts TCP on 80 and 443.
- Env `TURN_URLS` / `TURN_USERNAME` / `TURN_CREDENTIAL` still override
  the default (our own relay, once it exists); `OPENRELAY_DISABLED=1`
  turns the default off (STUN-only).
- Honest limit: **20 GB/month free ≈ 22 relayed 30-min 1-to-1
  classes/month — a bridge, not the long-term answer.** Most pairs
  connect directly and spend no quota; strict-NAT pairs use the relay,
  and fall back to LiveKit when its quota is spent.

**Render — ALSO card-gated, own TURN + self-hosted SFU stay code-only
(verified live 20 Nov 07:34, browser task 8baffdea):** the Render
account was created + email-verified free for info@, and the LiveKit
service was fully configured on the free tier (Docker
`livekit/livekit-server`, Oregon, Free 0.1 CPU / 512 MB, `LIVEKIT_KEYS`
set in the form) — but clicking "Deploy web service" opened an "Add
Card" dialog ("Verify your payment method to continue. Add a card to
deploy this service. We won't charge it — we're just verifying your
account."). No card was added, no service created, no public URL, and
the generated `LIVEKIT_KEYS` were entered in the form only (NOT saved
on Render — do not copy them from any report into memory or files).
The 19 Nov research claim that Render was card-free is disproven live.
**The coturn-on-Render spec was STOPPED by parent order at 07:34 and
the file deleted unwritten-in-effect** — Render cannot deploy anything
without a card, so there is nothing to spec against it. (A secondary
finding from Render's own docs, checked earlier the same morning: a
web service serves HTTP on ONE port with TLS terminated at the edge,
so a public TURN server could not have worked there even with a card —
moot now.) Self-hosted SFU + own TURN stay code-only until a card-free
host is found; the Render account (info@, verified) exists for later
use. What still delivers the unlimited calling the owner ordered: P2P
(own calling, no server) + Open Relay bridge + Meet + LiveKit/Agora/
Stream metered fallbacks.

**Files changed by this follow-up:** `src/lib/p2p.ts`,
`src/app/api/rooms/[id]/token/route.ts`, `src/app/api/rooms/call/route.ts`,
`src/app/api/rooms/call-token/route.ts`,
`src/components/classroom/P2PRoom.tsx`, `.env.example`, `PROVIDERS.md`,
this report. (`docs/render-coturn-spec.md` was written during this
follow-up and then DELETED on the 07:34 parent order — Render is
card-gated, so no spec is written against it.) Migration 006 and the
Google Meet adapter untouched. No deploy attempted (Vercel 429 until
Fri 20 Nov 23:25 PKT).
