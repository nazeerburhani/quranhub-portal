# QuranHub Portal — Build Report Addendum (2026-11-19)

Follow-up build after the owner signed in as admin on his phone and reported
many spec features missing. A code audit found the #1 cause plus genuine gaps;
this addendum builds the missing pieces. Base: HEAD 20e740e (live deployment
dpl_2piUkw2nPPJk6Qyfs1weL5oQg6de at the time). **Not deployed by this build —
the parent deploys.**

## The #1 cause (found by audit, fixed in A)

On a phone the portal showed only two or three things because the Sidebar is
`hidden md:flex` and the Topbar had only a Sign out button — there was NO way
to reach any section on a small screen. All the features were already built;
they were unreachable on mobile. Item A fixes that.

## What was built

### A. Mobile navigation — commit ba0a0ac
- `src/components/Topbar.tsx` — hamburger button (☰, `md:hidden`) opening a
  slide-over drawer with the exact same role-scoped links as the Sidebar
  (exported `NAV` map from `src/components/Sidebar.tsx`), plus name, role and
  WhatsApp line. Closes on link tap, backdrop tap, or ✕. Sidebar unchanged
  on desktop.
- `src/app/(portal)/layout.tsx` — passes `role` to Topbar.
- Verified: the drawer strings ("Open menu", "Audit log", all nav labels)
  are present in the built `(portal)/layout` client chunk.

### B. Notes — commit 0e3a81a
1. Parent dashboard (`src/app/(portal)/parent/page.tsx`) — "Lesson notes"
   section (id `lesson-notes`): per child, date, summary, homework,
   teacher's note, teacher name. Uses the existing `/api/progress/notes`
   endpoint's data via a direct `lesson_notes` query, role-scoped by RLS so a
   parent only sees their own children's notes (latest 8).
2. Classroom "Notes" tab — new `src/components/classroom/ClassNotes.tsx`
   (teacher writes, student reads) + new API `src/app/api/class-notes/route.ts`
   (GET ?classId= / POST, role-scoped via `canSeeClass`, teacher-only writes).
   Notes live in the new `class_notes` table (migration 003) — `lesson_notes`
   did NOT fit: it is a per-student after-class report (summary/homework/
   teacher_note + date), while a class note is one free-text note per class
   written during the lesson. Tab added to `ClassroomRoom` (lesson /
   whiteboard / notes / chat / polls).

### C. Qaida sharing — commit 35458a5
1. `src/components/classroom/LessonTab.tsx` — "Share lesson" button: posts
   `📖 Noorani Qaida — Lesson N: https://quranhub.online/qaida/lesson-N`
   into the in-lesson chat (same `classroom-<id>-chat` broadcast channel the
   Chat tab listens on, deduped by message id, + persisted to the class
   thread via POST /api/messages) AND copies the link to the clipboard
   ("✓ Link copied + shared" feedback).
2. Parent dashboard — "Qaida lessons" section with all 77 lesson links via
   the shared `src/components/QaidaLessonGrid.tsx`. All 77 URLs verified live
   (HTTP 200) on 2026-11-19 before listing; link only verified URLs.

### D. Book library — commit 35458a5
- New page `src/app/(portal)/library/page.tsx` (all roles) + "Library" (📚)
  nav link for admin, teacher and parent (Sidebar NAV map).
- Real content only: the 77 Noorani Qaida lessons (all verified 200) plus
  10 quranhub.online guides, each verified live (HTTP 200) on 2026-11-19
  (cost, masjid-vs-online, memorisation time, Qaida time, Tajweed for
  beginners, female teacher for kids, choosing an academy, days per week,
  one-to-one vs group, affordable classes for kids). Guide titles are the URL
  slugs turned into readable titles (mechanical derivation, stated in the
  page comment) — no book title or author is invented anywhere.

### E. Session history — commit 705d55d
- Shared `src/components/PastClasses.tsx` — rows built ONLY from the
  attendance + classes + lesson_notes tables: date, class, student,
  attended/late/missed/excused badge, that date's note summary + homework
  inline, and a "Notes" link to that lesson's notes.
- Parent classes page (`src/app/(portal)/parent/classes/page.tsx`) — "Past
  classes" section (link → `/parent#lesson-notes`).
- Teacher classes page (`src/app/(portal)/teacher/classes/page.tsx`) — "Past
  classes" section (link → the student's notes page).
- New admin page `src/app/(portal)/admin/attendance/page.tsx` + "Attendance"
  (✅) nav link — per-student "X of Y" this month + per-class rows this
  month, from real attendance rows only.

### F. Audit log UI — commit 0f48b72
- `audit_log` already existed in migration 001 (id, actor_id, action,
  details jsonb, created_at) — **nothing wrote to it**. New
  `src/lib/audit.ts` `writeAudit()` (best-effort: a failed audit insert never
  breaks the action it records).
- Writes added: invite teacher (`teacher_invited`), add student
  (`student_added`), create class (`class_created`), send report
  (`report_sent`).
- New admin page `src/app/(portal)/admin/audit/page.tsx` + "Audit log" (📋)
  nav link — newest first (100), actor name, action, details JSON.

### G. Security settings — commit 7657aa7 (+ build fix 94f55a5)
- Migration 003 adds the `settings` table (key/value, RLS: any signed-in
  user reads, admin manages) with defaults: `waiting_room_required=true`,
  `student_annotation_default=false`, `recording_consent_note` (honest
  default text about 1-week recording kept for admin-only review).
- New API `src/app/api/settings/route.ts` (admin only; GET returns settings +
  `setup_pending` when the table is missing; POST upserts only the three
  known keys with type checks) and new admin page
  `src/app/(portal)/admin/settings/page.tsx` + "Settings" (⚙️) nav link.
- Every setting is really read by code:
  - waiting room: `src/app/api/rooms/[id]/admit/route.ts` (GET returns
    admitted when off) and `src/app/api/rooms/[id]/token/route.ts` (skips
    the admission check when off).
  - annotation default: classroom page reads settings and seeds
    `ClassroomRoom`'s "Student can draw" toggle; the teacher can still
    toggle it per class.
  - consent note: shown in every classroom under the controls row.
- `lib/settings.ts` reads fail-soft to the documented defaults when the
  table is missing; constants live in `lib/settings-constants.ts` (client
  safe — the Settings page is a Client Component and the server client
  cannot enter the browser bundle; that split fixed a build failure).

### H. Family hours — in commit 0e3a81a
- Parent dashboard "This month" section: classes attended + minutes, computed
  ONLY from real data — attendance rows this month (present/late) joined to
  each class's real `duration_min` column (the classes table HAS a duration
  column, standard 30 minutes; the 30-minute fallback in code is defensive
  only and the column is NOT NULL with default 30). No invented hours.

### I. Class lock — commit 6523ee4
- `src/lib/admissions.ts` — `lockedClasses` set + `isLocked`/`setLocked`
  (in-memory, same as admissions, with an honest comment: resets on
  redeploy / per-server-instance; NOT a Daily.co room lock — the video room
  stays open, it only means no new admissions; a student admitted before
  the lock keeps their token and can still join).
- New API `src/app/api/rooms/[id]/lock/route.ts` — GET { locked } + POST
  { locked } (teacher of the class or admin).
- `src/app/api/rooms/[id]/admit/route.ts` — POST refuses new admissions
  while locked (403); GET reports `locked` in the poll response.
- `src/components/classroom/WaitingRoom.tsx` — waiting student sees "This
  class is locked — the teacher is not admitting new students right now."
- `src/components/classroom/ClassroomRoom.tsx` — teacher "Lock class" /
  "Unlock class" toggle in the controls row + "Locked — no new admissions"
  badge in the top bar.

## What was verified

- `npm run build` — **passes** (42 routes; new routes present:
  /admin/attendance, /admin/audit, /admin/settings, /library,
  /api/class-notes, /api/rooms/[id]/lock, /api/settings). One build failure
  on the way (server-only Supabase import pulled into the client Settings
  page) fixed by splitting the constants out — commit 94f55a5.
- Migration 003 validated on local Postgres 16 (after 001): both apply
  cleanly; the 3 default settings rows are seeded; all 4 RLS policies exist;
  the settings upsert (`on conflict (key) do update`) works.
- Live API tests against the local production build with real demo sessions
  (parent.demo + ateeq.demo, signed in via Supabase Auth):
  - GET /api/progress/notes as parent → 200 with real lesson-note data
    (session handling works).
  - GET /api/class-notes as parent → 503 "Class notes are not set up yet —
    the admin needs to apply migration 003." (designed graceful degradation;
    the table does not exist in live Supabase until 003 is applied).
  - POST /api/class-notes as teacher → 503 with the same message (teacher
    passed the scope check, then hit the missing table).
  - GET /api/settings as parent → 403 (admin only — correct).
  - GET /api/rooms/<id>/lock as teacher → 200 `{"locked": false}`.
  - Unauthenticated: /api/class-notes, /api/settings, /api/rooms/<id>/lock
    → 401; /library, /admin/audit, /admin/settings, /admin/attendance →
    307 to /login.
- All 77 Qaida lesson URLs + 10 guide URLs verified live (HTTP 200) on
  2026-11-19 (curl).
- Mobile drawer strings verified present in the built client chunk.

## What was deliberately NOT built (J)

- Invoices — no payment data exists anywhere in the portal; a fake invoice
  would be invented data.
- Remote mouse/keyboard control — out of scope per spec §11 (substitute is
  annotation + Leading Mode, already built).
- SSO / E2EE — out of scope per spec §11.
- Zoom Phone, Webinar — out of scope per spec §11; the portal is Daily.co,
  not Zoom.
- AI summaries — out of scope per spec §11 (substitute is the
  teacher-written v4 report, already built).

## Parent still needs to do (deployment steps)

1. **Apply `supabase/migrations/003_addendum.sql` in the Supabase SQL
   editor** (same way 001/002 were applied). Until then: class notes (B2),
   the Settings page save (G), and the settings table reads degrade
   gracefully — settings fall back to the built-in defaults (waiting room
   on, annotation off, default consent note), the class-notes API answers
   503 with a plain message, and the Settings page shows a "not set up
   yet" banner. Everything else in this addendum works without 003
   (audit_log exists since 001; library, past classes, attendance report
   and lock use existing tables).
2. Deploy (this build did not deploy).

## Commits (master)

- bb43474 — Migration 003 (class_notes + settings), settings/audit libs,
  class-lock state
- ba0a0ac — A: mobile navigation
- 0e3a81a — B: parent lesson notes + H: this-month family stats; classroom
  Notes tab
- 35458a5 — C: share-lesson button; D: Library page
- 705d55d — E: session history + admin attendance report
- 0f48b72 — F: audit writes + Audit Log page
- 7657aa7 — G: admin Settings page + API + classroom wiring
- 6523ee4 — I: class lock
- 94f55a5 — Fix: settings constants split (build fix)
