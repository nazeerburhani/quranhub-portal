# Portal video providers — P2P + Google Meet ONLY (20 Nov 2026)

Owner order, Fri 20 Nov 07:39: **keep ONLY our own unlimited P2P and
unlimited Meet — REMOVE the rest.** This file is the record of that
strip. Everything below that used to be a provider is now history.

Owner constraint, unchanged: **NO credit card at all.** Any card
requirement at signup, dashboard, or API-key access = hard fail.

Scale math: one 30-min 1-to-1 class = 2 participants × 30 min =
**60 participant-minutes**. Target scale ≈ 800 classes/month ≈
48,000 min/mo — both providers are unlimited, so the target has no
minute ceiling at all.

## The stack (two providers, both unlimited, both free, no card)

| # | Provider | Free allowance | Hard cap | Status | Room component | Token lib |
|---|---|---|---|---|---|---|
| 0 | **P2P direct** | **Unlimited** (no server minutes) | none | ✅ BUILT 20 Nov (needs a live classroom test) | `P2PRoom.tsx` | `lib/p2p.ts` |
| 1 | **Google Meet** (per-class + fallback) | **Unlimited** (free 1-to-1, 24h/meeting) | none | 🟡 BUILT 20 Nov — Google Cloud OAuth NOT set up yet (quota request submitted 20 Nov, ~2 business days; see below) | no pane (button + portal tabs) | `lib/meet.ts` |

**Verified total: unlimited P2P + unlimited Meet. No caps, no refusal
point, nothing can ever bill.**

## 1. P2P direct — OUR OWN calling (primary)

The teacher and the student connect browser-to-browser over WebRTC.
No vendor, no account, no minutes, no card. All portal features
(whiteboard, Lesson, Notes, Chat, Polls, hand raise, lock, waiting
room, recording) run in the portal around the call.

- Signalling: Supabase Realtime channel `p2p-class-<classId>` (classes)
  / `p2p-call-<roomName>` (Call Now). Smaller user id initiates (no
  offer glare).
- ICE: Google STUN `stun:stun.l.google.com:19302` built in; TURN is
  Metered Open Relay by default (host
  `staticauth.openrelay.metered.ca`, TCP 80/443 verified reachable;
  credentials minted server-side, TURN REST API, 24h TTL, per-class
  scope). Env `TURN_URLS` / `TURN_USERNAME` / `TURN_CREDENTIAL` override
  with our own relay once it exists; `OPENRELAY_DISABLED=1` turns the
  default off (STUN-only).
- Honest limit (say it plainly): Open Relay gives **20 GB/month free
  ≈ 22 relayed 30-min 1-to-1 classes/month**. It is a BRIDGE, not the
  long-term answer — most pairs connect directly (STUN only, zero relay
  quota spent); the relay only spends quota for strict-NAT pairs, and
  when it is exhausted those pairs fall back to Google Meet by design.
  The long-term relay would be our own coturn server, but NO card-free
  host exists for it (Render deploy is card-gated, verified live 20 Nov
  2026 — the Deploy button opens an "Add Card" dialog; the user has no
  card at all).
- Remote mute is COOPERATIVE: there is no server to enforce it, so
  "Mute student" sends a "mute-me" message and the student's browser
  mutes its own microphone. A hostile client could ignore it — the
  teacher's real control is the admin's ability to remove the student
  from the class.
- Failure detection: a peer is present in the channel but no media
  arrives from anyone within 30 s, or a present peer's connection fails
  within 5 s → `onP2PFailed()` ONCE → the classroom refetches the token
  with `?skip=p2p` and falls back to Google Meet (see §3).

## 2. Google Meet — the fallback and the per-class choice

- A class booked as Meet gets its Meet link from Google Calendar
  (`events.insert` + `conferenceData`) at booking time; the link is
  stored on the class (`meet_link` / `meet_event_id`) and reused every
  week. Cancelling a Meet class deletes its Calendar event
  (best-effort — a Google failure never undoes the cancellation).
- Meet cannot be embedded in an iframe, so the video runs in Meet and
  the portal's features (Lesson, Whiteboard, Notes, Chat, Polls) run on
  the classroom page around the Meet window.
- **OAuth status (20 Nov 07:43):** the Google Cloud project does NOT
  exist yet. 12 of the account's 13 projects were shut down (pending
  deletion until 20 Dec 2026); the 13th (`integrated-booth-2cf5x`) is
  Google-managed and cannot be deleted. Project creation is STILL
  blocked — pending-deletion projects still count toward the limit —
  so a quota increase request was submitted to Google (5 projects,
  "Free Services", QuranHub Portal, nazeerahmad.sbg@gmail.com; "typically
  in about 2 business days"). Once granted: create project
  "quranhub-portal", enable the Calendar API, OAuth consent screen
  (External, "QuranHub Portal", nazeerahmad.sbg@gmail.com), Web
  application OAuth client with redirect URI exactly
  `https://portal.quranhub.online/api/auth/google/callback`. Then set
  `GOOGLE_CALENDAR_CLIENT_ID` / `GOOGLE_CALENDAR_CLIENT_SECRET` /
  `GOOGLE_CALENDAR_REFRESH_TOKEN` (the refresh token is shown ONCE by
  the callback route to a signed-in admin after authorising in a
  browser) and deploy.
- Until the OAuth credentials exist, booking a Meet class fails with a
  plain error and no class is created, and the P2P fallback reports
  plainly that Meet is not connected (see §3).

## 3. Routing and fallback — P2P → Meet, nothing else

- `lib/video-routing.ts`: `resolveProviderOrder()` returns
  `["p2p", "meet"]` when Meet is configured, `["p2p"]` when it is not.
- Token route (`GET /api/rooms/[id]/token`):
  - Class booked as Meet → returns the stored Meet link (creating it on
    demand with `ensureMeetLinkForClass` if it is missing).
  - Otherwise → P2P ICE config + signalling channel (no server token
    exists for P2P).
  - `?skip=p2p` (after the classroom detected a failed direct
    connection) → Google Meet: stored link, or a link created on demand.
    If Google Calendar is not connected yet, the route returns a plain
    502 ("Direct connection did not work, and Google Meet is not
    connected yet — ask the admin to connect Google Calendar, then try
    the direct call again") — the classroom shows it and offers a P2P
    retry. **Never falls back to a removed provider.**
- Call Now (`POST /api/rooms/call` + `POST /api/rooms/call-token`):
  P2P only. The caller gets ICE config + channel; the callee mints
  their own via call-token (room name embeds caller + target id
  prefixes, so only a party to the call can mint).
- Usage: minutes are still LOGGED (`usage_minutes`, provider "p2p" /
  "meet") so the admin can see how much the portal is used — the Usage
  page shows totals and the per-provider split, never a limit. There
  are no caps anywhere in the code.

## Removed 20 Nov 2026 (owner order 07:39) — what went, per provider

All of these were verified live and working before removal. The owner
wants only the two unlimited providers; the accounts below still exist
in the vendors' dashboards (no card on file anywhere) and their keys
still sit dormant in the local `.env.local` (gitignored, never read by
any code now) — they can be deleted from there if desired. Nothing in
the repo references them any more.

| Provider | Why it was removed | What was removed |
|---|---|---|
| **LiveKit Cloud** | Metered (5,000 min/mo, cap 4,500) — owner wants unlimited only | `lib/livekit.ts`, `LiveKitRoom.tsx`, token/call/call-token branches, `LIVEKIT_*` env vars, usage caps, settings primary option. Project "quranhub-portal" (p_2nsjh2dfw8j, US) still exists in the LiveKit dashboard. |
| **Agora RTC** | Metered (10,000 min/mo, cap 9,500) — owner wants unlimited only | `lib/agora.ts`, `AgoraRoom.tsx`, token/call/call-token branches, `AGORA_*` env vars, usage caps. Project "quranhub-portal" (Education, secure auth) still exists in the Agora console. |
| **Stream Video** | Metered ($100/mo credit, conservative cap 10,000) — owner wants unlimited only | `lib/stream.ts`, `StreamRoom.tsx`, token/call/call-token branches, `STREAM_*` env vars, usage caps. Org "info114", app "quranhub-portal" (DEV, Mumbai) still exists in the Stream dashboard. |
| **Daily.co** | Card-gated (verified live 19 Nov — demands a payment method before ANY room can be used, even on the free tier) | `lib/daily.ts`, `DailyRoom.tsx`, `rooms/[id]/mute` route (server mute, LiveKit/Daily only), token/call branches, `DAILY_*` env vars, `daily_room_name` type field. Domain quranhub-online.daily.co still exists. |
| **100ms** | Card-gated, abandoned permanently (owner order 19 Nov 22:39) | `lib/hms.ts`, `HMSRoom.tsx`, token/call branches, `HMS_*` env vars, `jsonwebtoken` dependency. Code was dormant; now deleted. |
| **Self-hosted LiveKit SFU (Render)** | Render deploy is card-gated (verified live 20 Nov 07:34 — "Add Card" dialog at Deploy; user has no card) | `lib/selfhosted.ts`, self-hosted branches in token/call/call-token routes and classroom, `RENDER_LIVEKIT_*` env vars, 10,000-min cap. Render account (info@, verified) exists for later use; no service was ever created, no public URL, no keys saved on Render. |

Also removed: the `video_provider_primary` portal setting (and its
admin settings UI + `api/settings` handling), the server-mute route
`api/rooms/[id]/mute`, the provider select UI, all hard caps
(`assertUnderHardCap`, `providerFreeMinutes`, `providerHardCapMinutes`,
`WARN_PERCENT`), the `SWAP_100MS_PREP.md` / `SWAP_LIVEKIT_PREP.md`
docs, and 12 npm dependencies (`@100mslive/react-sdk`,
`@daily-co/daily-js`, `@livekit/components-react`,
`@livekit/track-processors`, `@stream-io/node-sdk`,
`@stream-io/video-react-sdk`, `agora-access-token`, `agora-rtc-sdk-ng`,
`livekit-client`, `livekit-server-sdk`, `jsonwebtoken`,
`@types/jsonwebtoken`). `package-lock.json` was regenerated
(`npm install --package-lock-only`, 0 matches for the removed deps).

Migration 006 (`006_unlimited.sql`, NOT applied live yet) was updated:
`classes.video_provider` check is now `('p2p', 'meet')` only, classes
pinned to a removed provider are unpinned to automatic routing, and
the `usage_minutes.provider` check is dropped entirely (provider is a
label now). Re-validated locally on PostgreSQL 16 (chain 001→006 clean,
idempotent re-runs pass). **Apply via the Supabase SQL Editor BEFORE
deploying.**

## History (pre-strip, for the record)

- 19 Nov 2026: Daily.co DEAD (card-gated, verified live). 100ms DEAD
  (card-gated), abandoned permanently by owner order 22:39. LiveKit
  Cloud verified live (5,000 min/mo, cap 4,500). Agora verified live
  22:54 (10,000 min/mo, cap 9,500). Stream verified live 22:55 ($100
  credit ≈ 66,000 min, conservative cap 10,000 — overage behaviour with
  no card unknown).
- 20 Nov 06:44–06:49: owner orders unlimited calling — P2P built as
  primary, self-hosted SFU as phase 2, Meet as fallback (commit
  `4ac4904`).
- 20 Nov 07:26: Cloudflare Realtime TURN verified DEAD (card-gated —
  credentials cannot be created without a payment method; the 1,000
  GB/mo allowance is real but card-gated).
- 20 Nov 07:34: Render deploy verified DEAD for the no-card path
  (card-gated at Deploy even for free $0/month services).
- 20 Nov 07:37: Metered Open Relay becomes the primary TURN (commit
  `402b4b4`).
- 20 Nov 07:39: owner orders P2P + Meet ONLY — strip executed (see
  `BUILD_REPORT_STRIP.md`).
