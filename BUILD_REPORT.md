# QuranHub Portal — Build Report (v1, 19 Nov 2026)

**Status: code complete, production build passing.** Not yet deployed — no
accounts exist yet (see "Needed next").

## What was built

`~/workspace/quranhub-portal` — Next.js 14 + TypeScript + Tailwind, Supabase,
Daily.co prebuilt video, tldraw whiteboard, @react-pdf/renderer. **Free tiers
only, $0.** No paid service, no card, no subscription anywhere.

### M1 — Foundation
- App shell: landing page, login (no public sign-up — admin creates accounts),
  auth middleware (portal routes redirect to `/login` when signed out),
  role-scoped sidebar/topbar, dashboard router (`/dashboard` → role home).
- Shared libs: types, Supabase clients (browser/server/service-role, split so
  the server-only `next/headers` import never reaches the client bundle),
  role enforcement (`requireRole`/`requireAdmin`/`canSeeStudent`/`canSeeClass`/
  `canCall`), Daily.co helpers, Zoho mailer, wa.me builder, usage meter,
  date/live/admissions/transcript helpers.
- Database: `supabase/migrations/001_schema.sql` — 15 tables + RLS policies
  enforcing the spec §2 role matrix + 3 private storage buckets
  (`recordings`, `report-pdfs`, `attachments`). `002_seed.sql` — demo data.
  See `supabase/SEED_USERS.md` for the account setup.

### M2 — Parent/student dashboards, admin Live, contacts + chat
- Parent home (one card per child: progress, attendance "X of Y", latest
  report), weekly timetable with Join buttons, reports list with PDF download.
- Admin Live screen: today's classes with live/upcoming/completed/missed
  status (timezone-aware), who is online/offline (Realtime presence),
  join-any-class-silently, missed-class alerts + "check now" button.
- Missed-class alert engine (`GET /api/alerts/missed`, cron-safe, deduped).
- Contacts directory (role-scoped: nobody sees strangers) + presence +
  Call Now (instant Daily.co room for permitted contacts only; offline target
  → missed-call note) + 1-to-1 chat (file/image/voice attachments via signed
  URLs) + teachers-only staff channel. Safeguarding note shown in chat.

### M3 — Teacher dashboard + report generator (v4 LOCKED)
- Teacher home/classes/students (own data only), attendance marking,
  per-subject progress editor, per-lesson notes (summary/homework/teacher note).
- Report generator: form (student, month, dynamic from→to lines, attendance
  prefilled from records, editable) → draft → **v4-layout PDF** (logo top,
  "Monthly Progress Report", from→to lines only, "X of Y classes", footer —
  no charts/graphs/percentages, ever) → send by email from info@ (Zoho SMTP,
  PDF attached) + one-tap wa.me link. Report preview in-app matches v4.

### M4 — Live classroom (full Zoom parity, free)
- Daily.co prebuilt video (teacher = host, student = participant, admin =
  silent observer with camera/mic off), waiting room (student waits, teacher
  admits), hand raise (ordered queue), reactions (👍 ❤️ 🎉 Yes/No), polls /
  quizzes with a correct answer, mute control, in-lesson chat.
- tldraw whiteboard with Realtime snapshot sync + live cursors + Leading Mode
  (student follows the teacher's tab) + Stamp (✓ ★ ✗) + Vanishing Pen (5s
  fade) + Spotlight (gold ring) + Save snapshot (SVG/PNG download).
  Student drawing is read-only unless the teacher allows it.
- Document/Lesson tab: Qaida Lesson 1–77 picker loading the website's
  interactive lesson in an iframe (+ "Open lesson" fallback link), with an
  Annotate overlay.
- Screen share: Daily.co built-in share + a visible notice — **share a TAB or
  WINDOW, never full screen**. (Honest limit: the browser picker cannot be
  forced tab-only programmatically; the notice + teacher training is the
  control.)

### M5 — Recording/transcript (free route) + usage meter
- Recorder: MediaRecorder (local camera+mic) → upload to Supabase Storage
  `recordings` bucket after class, 1-week auto-delete (`delete_after`).
- Transcript: free browser speech recognition (Chrome), saved 1 month,
  admin-editable, phone/WhatsApp-number mentions auto-flagged for the admin's
  weekly check. Honest fallback shown when the browser has no speech
  recognition — the recording is still saved for review.
- Usage meter: Daily.co minutes vs the 10,000 free minutes, 80% warning
  banner, classes-this-month count. Cleanup endpoint deletes expired
  recordings/transcripts (cron calls it later).

## Verification performed (19 Nov 2026)

- `npm run build` — **passes** (42 routes: 3 static, 39 dynamic). Classroom
  bundle 360 kB (tldraw + Daily.co — expected for the interactive page).
- Smoke test (`next start`, placeholder env): landing **200**, login **200**,
  `/dashboard` → **307 to /login**, `/api/usage` → **401**. Auth guard works.
- SQL validation (local Postgres 16 with stubbed `auth`/`storage` schemas):
  `001_schema.sql` **OK**, `002_seed.sql` **OK** — profiles 3, teachers 1,
  students 2, classes 5, enrollments 5, attendance 13, progress 5, reports 1,
  notes 2, notifications 1, usage 240 min, buckets 3; attendance Maryam 4/5,
  A. Rahman 8/8, exactly as designed.
- Two real bugs found and fixed during integration: (1) helper exports from
  page/route files (Next.js forbids them) — helpers moved to `src/lib/dates.ts`,
  `src/lib/live.ts`, `src/lib/admissions.ts`; (2) `next/headers` imported
  into the client bundle — Supabase clients split into server/browser files.
  Also fixed: message tables were named `chat_threads`/`chat_messages` in one
  slice vs `threads`/`messages` in the schema; Daily.co mute uses
  `{ setAudio: false }`; chat attachments use signed URLs (bucket is private);
  middleware/`getSessionUser` now treat a Supabase outage as "signed out"
  instead of 500-ing the public pages.

## What is NOT built / deferred (honest list)

- **No accounts, no deploy, no DNS.** Supabase project, Daily.co domain,
  Vercel project and `portal.quranhub.online` DNS are all still to do (needs
  the user's own accounts — see below).
- **Live end-to-end test not done.** No Supabase/Daily.co project exists yet,
  so login, video calls, Realtime presence/chat, report email sending and PDF
  download against a live backend are **code-complete but untested live**.
  RLS policies were created without error; live enforcement still to verify
  with real users.
- **Paid cloud recording / paid transcription: NOT built** (per the free-only
  rule). Free route only (browser recording + browser transcript).
- **AI meeting summary: NOT built** (spec §11). The teacher-written v4 report
  is the substitute.
- **Remote mouse/keyboard control: NOT built** (not possible in a browser).
  Substitute: annotation + Leading Mode.
- **SSO / E2EE / Zoom Phone / Webinar: NOT built** (spec §11, out of scope).
- **Breakout rooms: NOT built** (1-to-1 only in v1; spec says "later if group
  classes exist").
- **In-portal payments, auto-enrolment from the trial form, mobile app:
  NOT built** (spec §11).
- **Admin observer is not truly invisible** — Daily.co prebuilt cannot hide a
  participant from the participant list; the observer joins with camera/mic
  off as "Admin (observing)".
- **Waiting-room admissions are in-memory** (per-server Map, resets on
  redeploy). DB-backed admissions belong with the attendance flow (later).
- **WhatsApp PDF link requires the parent to be signed in** to download the
  PDF. A signed/public PDF link is a possible follow-up if parents find
  sign-in awkward.
- **Classroom is width-constrained** by the portal shell (`max-w-6xl`). A
  full-width classroom layout is a small follow-up.
- **No cron jobs yet** — the missed-class check (`GET /api/alerts/missed`)
  and recording cleanup (`POST /api/recordings/cleanup`) are on-demand
  endpoints; schedule them after deploy.
- tldraw live collaboration uses snapshot sync over Supabase Realtime
  (throttled, with loop guards) — works for 1-to-1, not load-tested for more.

## Needed next (from the parent / user)

1. **Supabase project** (free tier, no card): create at supabase.com → copy
   URL + anon key + service-role key into `.env.local` (see `.env.example`).
2. **Daily.co account** (free tier, no card): create at daily.co → copy API
   key + domain (`*.daily.co`) into `.env.local`.
3. **Zoho SMTP password** for info@quranhub.online (for report emails).
4. **Create the 3 demo Auth users** (Dashboard → Authentication → Add user),
   then run `001_schema.sql` + `002_seed.sql` in the SQL editor — see
   `supabase/SEED_USERS.md`.
5. **Vercel project** (free tier) from `~/workspace/quranhub-portal` +
   `portal.quranhub.online` DNS (CNAME to Vercel).
6. **First live test** with the owner: sign in as admin → invite a real
   teacher → create a class → teacher + parent join a test classroom →
   write + send one real report.
7. After deploy: schedule the two cron endpoints (missed-class check,
   recording cleanup) and re-verify RLS with real users.

## Routes (42)

Pages: `/`, `/login`, `/dashboard`, `/admin` (+ teachers/students/classes/
reports/recordings/usage), `/live`, `/teacher` (+ classes, classes/[id],
students, students/[id], reports, reports/new), `/parent` (+ classes, reports),
`/contacts`, `/classroom/[id]`.
API: `/api/admin/*` (teachers/students/classes), `/api/alerts` (+ missed),
`/api/attendance`, `/api/contacts`, `/api/live`, `/api/messages` (+ threads),
`/api/presence`, `/api/progress` (+ notes), `/api/recordings` (+ cleanup),
`/api/reports` (+ [id], [id]/pdf), `/api/rooms/[id]` (+ admit, token),
`/api/rooms/call`, `/api/transcripts` (+ [id]), `/api/usage`.
