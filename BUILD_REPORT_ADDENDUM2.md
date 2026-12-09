# Portal Addendum-2 build report — 19 Nov 2026 (evening)

Scope: the remaining Addendum-2 items from
`~/workspace/goals/quranhub-student-teacher-portal/files/portal-addendum2-zoom-analysis.md`
(P0 #1–#5, P1 #8/#10–#13, P2 #15–#16). NOT built: P2 #17 breakout rooms,
P2P WebRTC, Zoom Phone/Webinar/live streaming/AI summaries/remote mouse/
SSO/E2EE/meeting passcode/paid cloud recording/hard deletes/second admin.

## What was built

### P0 #1 — In-lesson chat file/image attach + class-thread fix
- `InLessonChat.tsx`: attach files/images (≤10 MB) to the `attachments`
  bucket; the Storage PATH is stored (not a signed URL) and re-signed on
  demand; export chat as .txt (P2 #16, teacher/admin only).
- `messages` API resolves the `class-<uuid>` thread id to a real thread row.
- Migration 005: `threads.class_id` + type `'class'` + one-thread-per-class
  unique index. The old bug: the client addressed class threads by the
  string `class-<uuid>`, which is not a UUID, so every history load and
  persist failed and class chat was live-only. `src/lib/class-threads.ts`
  find-or-creates the real thread (service client for the insert,
  permission enforced in code).

### P0 #2 — Teacher self-service
- `/teacher/students/new` + `POST /api/teacher/students`: teacher adds
  their own student (new parent account → temp password shown once).
- `/teacher/classes/new` + `POST /api/teacher/classes`: teacher schedules
  their own class; `teacher_id` forced server-side; the student must be
  one of theirs (classes or `added_by`).
- `students.added_by` (migration 004) + `classes.added_by` (005); admin
  Students/Classes pages show an "Added by" column; audit entries written.
- Shared validation in `src/lib/class-form.ts` (incl. one-off date →
  `day_of_week`); shared plan list in `src/lib/plans.ts` (P1 #12);
  shared `teacherStudentIds()` in `src/lib/teacher-students.ts`
  (archived students excluded); shared temp-password helper in
  `src/lib/passwords.ts`.

### P0 #3 — Admin as teacher (remainder)
- Sidebar: admin gets "My teaching: classes / students / reports" links.
  The admin's `teachers` row (migration 004) makes `isTeacher` class-based
  in `ClassroomRoom` — no second role, no second login.
- `LiveScreen`: admin now chooses "Join as participant" (camera/mic on,
  visible) vs "Observe silently" (`?observe=1`, camera/mic off). Same
  choice on the class detail page for the admin.

### P0 #4 — Admin Accounts section
- `/admin/accounts` + `GET /api/admin/accounts`: unified table — every Auth
  user with role, status (active/deactivated), class/child counts, last
  sign-in (Auth `last_sign_in_at`), created date.
- `POST /api/admin/parents`: standalone parent account (no children yet).
- `POST /api/admin/accounts/[id]/reset|deactivate|reactivate`: reset link
  via `generateLink`; deactivate = Auth ban (~10y) + teacher `active=false`;
  reactivate clears the ban. No hard deletes anywhere.

### P0 #5 — Password reset / forgot / change
- `/forgot-password`: says plainly that no reset email is sent (Supabase
  Auth SMTP is NOT configured — Zoho SMTP is not set up in the project
  and SMTP_PASS is not set in Vercel) and to ask the admin for a link.
- `/reset-password`: landing page for a recovery link (admin-generated or
  emailed once SMTP exists); sets the new password via `updateUser`.
- `/settings/password`: signed-in user changes their own password
  (`POST /api/auth/password`); linked from the mobile drawer.
- Login page links to `/forgot-password`.
- NOTE: emailed reset links will NOT work until the owner configures
  Supabase Auth SMTP. The admin-generated link path works today.

### P1 #8 — Edit / cancel / deactivate / archive
- `parseClassPatch()` + `PATCH /api/admin/classes/[id]` +
  `PATCH /api/teacher/classes/[id]` (own classes only): title, day/time/
  duration/timezone, one-off ↔ recurring switch, cancel (`status`
  "cancelled"). Cancelled classes cannot be joined (token route refuses).
- Admin Classes page: one-off toggle + date on create; inline
  `ClassEditPanel` (edit/cancel) per class.
- Teacher class detail page: same panel (own classes), poll results (below).
- `PATCH /api/admin/teachers/[id]`: edit subjects/bio, deactivate/
  reactivate (ban + `active=false`, so the class picker hides them).
  Admin Teachers page has Edit + Deactivate/Reactivate buttons.
- `PATCH /api/admin/students/[id]`: edit name/age/plan, archive/unarchive.
  Admin Students page has inline edit + Archive/Unarchive. Archived
  students are hidden from pickers but kept in history.

### P1 #10 — Poll-results storage
- `poll_results` (migration 004) + `POST/GET /api/polls`. Closing a poll
  in the classroom stores question + options + correct answer + counts.
  Teacher class detail page shows stored results with per-option counts
  and percentages, correct answer marked.

### P1 #11 — Whiteboard snapshots
- "Save snapshot" now ALSO stores the PNG as a class document
  (`class-docs/class-<id>/whiteboard-<stamp>.png` in the `attachments`
  bucket + `class_documents` row), so it survives the lesson and shows in
  the Documents tab. Local SVG + PNG downloads still happen; a failed
  upload does not lose the local files.
- The live board itself is still NOT restored after everyone leaves —
  that needs a board-snapshot store (not built).

### P1 #12 — Plan list correction
- `src/lib/plans.ts` is the single source: starter $32, regular $44,
  intensive $69, daily $94, family-plus $186, quran-math $125,
  quran-2-subjects $150 (live site prices). The old form list
  ("starter / regular / intensive / family") is gone from the admin
  Students page, the teacher add-student page, and the student PATCH
  validation. `PLAN_LABEL()` renders the label from a stored value.

### P1 #13 — Parent change-request
- `change_requests` (migration 005): parent, student, class, kind
  (time/day/teacher/pause/other), message, status (open/done/declined),
  admin note. RLS: parents see/create their own; admin all.
- `POST/GET /api/change-requests`, `PATCH /api/change-requests/[id]`
  (admin answers with status + note).
- Parent: `/parent/change-requests` (form + own requests with admin
  replies), linked in the parent nav. Admin: `/admin/change-requests`
  (open/done/declined filter, reply + Mark done / Decline), linked in
  the admin nav. No email is sent — both sides check the portal.

### P2 #15 — Document tab
- `DocumentsTab` in the classroom + `GET/POST/DELETE /api/class-documents`
  + `class_documents` (migration 005): upload PDF/image (≤10 MB) to
  `class-docs/<classId>/…`, in-class viewer with the Annotate overlay.
  Teacher/admin of the class only.

### P2 #16 — Chat export
- In-lesson chat "Export chat" (teacher/admin): downloads a .txt
  transcript of the class thread (timestamps, names, attachment names).

## Verification
- `npm run build` passes (new routes listed: /admin/accounts,
  /admin/change-requests, /parent/change-requests, /teacher/students/new,
  /teacher/classes/new, /settings/password, /forgot-password,
  /reset-password, /api/admin/accounts, /api/admin/parents,
  /api/change-requests, /api/polls, /api/class-documents,
  /api/teacher/*, /api/auth/password, /api/admin/classes/[id],
  /api/admin/teachers/[id], /api/admin/students/[id]).
- Migrations validated on local Postgres 16
  (`supabase/validate-migrations.sh`): chain 001→005 applies cleanly on a
  fresh DB (auth/storage stubbed); 004 + 005 re-apply cleanly (idempotent);
  001/003 are one-time files (policies not drop-first — both already
  applied live once). 24 public tables; seed intact (3 profiles, 2
  students, 5 classes).
- Two build fixes during this session: `teacherStudentIds` moved out of
  the route file into `src/lib/teacher-students.ts` (Next.js forbids
  non-route exports from route files); shared `src/lib/passwords.ts`
  (the parents route referenced a helper that did not exist); `PLAN_LABEL`
  added to `src/lib/plans.ts`.

## Still blocked / not done
- Migrations 004 + 005 NOT applied to live Supabase — apply in the SQL
  Editor after this build (004 first, then 005).
- NO Vercel deploy attempted — the deploy API is rate-limited (HTTP 429,
  reset Fri 2026-11-20 23:25 PKT). Live production is still the LiveKit
  deploy; none of the above is live yet.
- Stream getOrCreate live check NOT retried (needs the owner's approval).
- Live classroom test on LiveKit/Agora/Stream not done (needs the deploy).
- Supabase Auth SMTP still unverified; SMTP_PASS still not set in Vercel
  — report emails and emailed reset links will fail until the owner sets
  these up. The admin-generated reset-link path works without it.
- Whiteboard live board is not restored after a session (snapshot store
  not built — only the saved PNG persists).
