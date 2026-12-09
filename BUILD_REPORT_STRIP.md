# Build report — Strip to P2P + Meet ONLY (20 Nov 2026)

**Date:** 20 Nov 2026 (morning PKT) · **Coordinator:** 40b2703b
**Base:** master `402b4b4` (Open Relay TURN) · **Build:** `npm run build` green, `npx tsc --noEmit` clean
**Deploy:** NOT attempted — Vercel 429 until Fri 20 Nov 23:25 PKT (hard stop).
**Migration 006:** updated, re-validated locally on PostgreSQL 16 — NOT applied live (the parent applies it via the Supabase SQL Editor before deploying).

## Owner order behind this build

20 Nov 07:39 (in Devanagari): keep ONLY our unlimited P2P and
unlimited Meet; REMOVE the rest. The portal app has many things
missing — the admin cannot do many things; check the portal and add
Zoom's features. (The audit + missing-features build is Part 2 of the
same coordinator task; this report covers Part 1 only.)

## What was removed, per provider

| Provider | Code deleted | Env vars deleted | Caps deleted |
|---|---|---|---|
| LiveKit Cloud | `lib/livekit.ts`, `LiveKitRoom.tsx`, token/call/call-token branches, classroom branch | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | 5,000 min/mo free limit, 4,500 hard cap |
| Agora RTC | `lib/agora.ts`, `AgoraRoom.tsx`, token/call/call-token branches, classroom branch | `AGORA_APP_ID`, `AGORA_APP_CERTIFICATE` | 10,000 min/mo free limit, 9,500 hard cap |
| Stream Video | `lib/stream.ts`, `StreamRoom.tsx`, token/call/call-token branches, classroom branch | `STREAM_API_KEY`, `STREAM_API_SECRET`, `STREAM_APP_ID` | $100 credit (~66,000 min), 10,000 conservative cap |
| Daily.co | `lib/daily.ts`, `DailyRoom.tsx`, token/call branches, classroom branch, `daily_room_name` type field | `DAILY_API_KEY`, `DAILY_DOMAIN` | 10,000 min/mo (meter only) |
| 100ms | `lib/hms.ts`, `HMSRoom.tsx`, token/call branches, classroom branch, `jsonwebtoken` dep | `HMS_APP_ACCESS_KEY`, `HMS_APP_SECRET`, `HMS_TEMPLATE_ID`, `HMS_ROLE_HOST`, `HMS_ROLE_GUEST` | 10,000 min/mo free limit, 9,500 hard cap |
| Self-hosted LiveKit SFU (Render) | `lib/selfhosted.ts`, token/call/call-token branches, classroom branch | `RENDER_LIVEKIT_URL`, `RENDER_LIVEKIT_API_KEY`, `RENDER_LIVEKIT_API_SECRET` | 13,320 min/mo bandwidth, 10,000 hard cap |

Also removed:

- `video_provider_primary` portal setting — `lib/settings-constants.ts`
  (interface + defaults), `lib/settings.ts`, `api/settings` route
  (GET + POST validation), admin settings page (provider select UI).
- Server-mute route `api/rooms/[id]/mute` (only used by LiveKitRoom —
  P2P mute is cooperative, client-side).
- All hard-cap machinery in `lib/usage.ts`: `assertUnderHardCap`,
  `providerFreeMinutes`, `providerHardCapMinutes`,
  `VIDEO_PROVIDER_LIMITS`, `WARN_PERCENT`, `DAILY_FREE_MINUTES` etc.
  `VideoProvider` is now `"p2p" | "meet"` only.
- Usage UI: `UsageMeter.tsx` rewritten (unlimited display — totals +
  per-provider split, no progress bar, no warn badge, no caps); admin
  Usage page rewritten (same).
- `SWAP_100MS_PREP.md`, `SWAP_LIVEKIT_PREP.md` deleted.
- 12 npm dependencies removed from `package.json` + lockfile
  regenerated (`npm install --package-lock-only`, 0 matches for the
  removed deps): `@100mslive/react-sdk`, `@daily-co/daily-js`,
  `@livekit/components-react`, `@livekit/track-processors`,
  `@stream-io/node-sdk`, `@stream-io/video-react-sdk`,
  `agora-access-token`, `agora-rtc-sdk-ng`, `livekit-client`,
  `livekit-server-sdk`, `jsonwebtoken`, `@types/jsonwebtoken`
  (dev).
- Stale comments updated in `lib/p2p.ts`, `lib/class-form.ts`,
  `P2PRoom.tsx`, `api/admin/classes/[id]` route.

NOT removed (dormant, gitignored, never read by any code now): the
old providers' keys still in the local `.env.local`. The vendor
accounts still exist in their dashboards (no card on file anywhere)
and the keys are recoverable there, so they were left in place rather
than destroyed — delete them from `.env.local` if desired. The Vercel
production env vars for the removed providers should be deleted when
the deploy happens (they are unread by the new code either way).

## What stayed (unchanged except where the strip required it)

- `lib/p2p.ts` — STUN + Open Relay TURN wiring untouched; added
  `p2pCallRoomName()` (same `qh-call-<caller8>-<target8>-<ts36>` format
  the old `livekitCallRoomName` used, now owned by p2p.ts).
- `lib/meet.ts` — Google Meet adapter untouched, including the redirect
  URI `https://portal.quranhub.online/api/auth/google/callback`.
- `P2PRoom.tsx` — untouched except stale LiveKit comments.
- `lib/class-form.ts` — booking form still only writes `video_provider`
  `"meet"` or null.
- `lib/roles.ts`, admissions, lock, waiting room, tabs, Recorder,
  whiteboard, polls, chat, documents — untouched.

## P2P → Meet fallback design (the only fallback left)

1. **Classroom (class):** token route returns P2P ICE + channel.
   P2PRoom detects failure (peer present, no media in 30 s, or
   connection fails in 5 s) → `onP2PFailed()` once → classroom
   refetches with `?skip=p2p` → token route returns Google Meet:
   stored link, or a link created on demand via
   `ensureMeetLinkForClass`. Notice shown: "Direct connection did not
   work — switching to Google Meet…".
2. **Meet not connected yet:** the token route returns a plain 502 —
   "Direct connection did not work, and Google Meet is not connected
   yet (…​) — ask the admin to connect Google Calendar, then try the
   direct call again." The classroom shows it with a "Try again" button
   (re-fetches without `?skip=p2p` → P2P again). It never crashes and
   never tries a removed provider. This is the LIVE state until the
   Google Cloud quota request is granted (~2 business days from 20 Nov)
   and the OAuth client + refresh token exist.
3. **Meet class (booked as Meet):** token route returns the stored
   Meet link (creating it on demand if missing). The classroom shows
   the "Join on Google Meet" button; portal tabs keep running.
4. **Call Now:** P2P only end-to-end (call route + call-token route +
   call page + ContactsList). No Meet in Call Now — a call is a direct
   P2P connection; if it cannot connect, P2PRoom reports the error.
5. **Cancel a Meet class:** the admin class PATCH now also deletes the
   Google Calendar event (best-effort — a Google failure never undoes
   the cancellation). New in this strip: the old route left the event
   orphaned in the calendar.

## Migration 006 — updated, NOT applied live

`supabase/migrations/006_unlimited.sql`:

- `classes.video_provider` check is now `('p2p', 'meet')` only.
- Classes pinned to a removed provider are unpinned to automatic
  routing (the UPDATE runs AFTER the column is added, so a fresh
  database applies cleanly — this ordering bug was caught by local
  validation and fixed in the same pass).
- The `usage_minutes.provider` check is dropped entirely and NOT
  re-added — provider is a label now ('p2p' / 'meet' for new rows;
  old rows keep their historical provider value as history).
- Header comment updated (P2P + Meet only).
- `supabase/validate-migrations.sh` header updated (001→006).
- Validated: `bash supabase/validate-migrations.sh` → chain 001→006
  clean, idempotent re-runs (004/005/006) pass, "ALL MIGRATIONS OK".
  (PostgreSQL 16.15 local; the service had to be started first —
  `sudo service postgresql start`.)

**Apply via the Supabase SQL Editor BEFORE deploying** (after the
Vercel 429 reset, Fri 20 Nov 23:25 PKT).

## Verification

- `npx tsc --noEmit` — clean (the first run failed only on a stale
  `.next/types` entry for the deleted mute route; `.next` was cleared
  and the re-run is clean).
- `npm run build` — green. `/classroom/[id]` first load 307 kB / 468 kB
  total (the removed SDKs are gone from the bundle); `/call/[room]`
  1.4 kB / 162 kB.
- Repo-wide grep for removed provider names in `src/` — only the
  intentional history comments in `video-routing.ts`, `usage.ts`,
  `token/route.ts`, `ClassroomRoom.tsx` remain (they say what was
  removed and why).
- `.env.example` now lists only Supabase, P2P/TURN, Meet, Zoho SMTP,
  admin email, app URL.
- `README.md` stack table + setup line updated (P2P + Meet, no Daily.co).

## What still needs the deploy to go live

- Vercel 429 reset Fri 20 Nov 23:25 PKT, then: apply updated
  migration 006 via SQL Editor → deploy via
  `vercel_deploy_dir.py --dir ~/workspace/quranhub-portal --project
  prj_AdDo346rziA6yb2vFNvKuMdZmSpT --name quranhub-portal` → live
  classroom test (P2P, then Meet once OAuth exists) → M6 launch.
- Google Cloud OAuth (separate track): quota request pending (~2
  business days); once granted, create the project + Calendar API +
  consent screen + OAuth client, set the three
  `GOOGLE_CALENDAR_*` vars in Vercel, deploy, then run the
  refresh-token flow (callback route, admin only, token shown once).
  Until then Meet is honestly unavailable and the fallback says so.
- Delete the removed providers' vars from the Vercel production env
  (optional — unread by the new code).
