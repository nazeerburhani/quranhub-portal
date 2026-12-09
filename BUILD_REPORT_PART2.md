# Build report — Part 2: admin capabilities + Zoom classroom gaps (20 Nov 2026)

Owner order, Fri 20 Nov 07:39: the admin cannot do many things in the live
portal — audit against Zoom's features and add what's missing. Part 1
(commit `c23e5f1`) stripped providers to P2P + Meet only. This is Part 2.

## Audit baseline

- Spec v7: `~/workspace/goals/quranhub-student-teacher-portal/files/quranhub-portal-spec.md`
- Zoom analysis: `.../files/portal-addendum2-zoom-analysis.md`
- Live portal is still the PRE-Addendum-2 build (deploy blocked by Vercel
  429 until Fri 20 Nov 23:25 PKT), so the audit distinguishes
  **built-in-repo, waiting for deploy** from **genuinely missing**.
- Two read-only audits ran first (admin capabilities; classroom/Zoom).
  Their verdicts were verified in code, not taken from the Addendum-2
  report alone.

## Gap list

### Built in the repo, waiting for deploy (NOT rebuilt)

Addendum 2 (`c71b5b2`) genuinely built almost everything it claimed:
Accounts page (last sign-in, standalone parent creation, admin-generated
reset links, deactivate/reactivate, archive student, cancel class);
teacher self-service (add students/classes, "Added by"); admin-as-teacher
(Join as participant vs Observe silently, "My teaching" nav); edit/cancel
class + one-off classes; plan list single source (`src/lib/plans.ts`);
parent change-requests; password flows; audit log; recordings/transcripts;
attendance; reports (v4 format); settings; Live screen. Classroom:
in-lesson chat attach (≤10 MB) + export; screen-share permission
(teacher-only); host mute 2 of 3 (mute-on-entry, ask-to-unmute); waiting
room + lock (DB-backed, migration 004); live captions; stored poll
results; document tab; file sharing via chat attach + documents;
recording + transcript (1 week / 1 month, admin-editable, auto-flag);
hand raise; reactions; lesson tab + Leading Mode (77 Qaida lessons);
student annotation toggle.

### Genuinely missing — built now (this commit)

**Admin (A1–A7):**
- **A1 — per-account detail drawer.** `GET /api/admin/accounts/[id]`
  (account + teacher row + classes + students/children + recent reports +
  attendance summary + audit entries). The Name cell on the Accounts page
  opens a right-side drawer.
- **A2 — resend invite.** `POST /api/admin/accounts/[id]/resend`
  (recovery-link generation, same as reset) + "Resend invite" button on
  every Accounts row.
- **A4 — class teacher/student reassignment.** `parseClassPatch` accepts
  `teacher_id`/`student_id`; the admin PATCH validates existence (teacher
  active, student not archived); the teacher PATCH rejects them with 403.
  `ClassEditPanel` renders Teacher/Student dropdowns when given the
  options (admin classes page passes them; teachers never get them).
- **A5 — teacher edits students they added.** `PATCH
  /api/teacher/students/[id]` — name/age/plan only, ownership enforced in
  code (student in the teacher's classes OR `added_by = self`); archive
  stays admin-only. Edit form on the teacher student detail page.
- **A6 — change-requests teacher visibility.** Teacher GET (requests for
  their own classes/students) + teacher PATCH (answer time/day/pause/other
  for their classes; "change the teacher" stays admin-only). RLS has no
  teacher policy on `change_requests` (migration 005), so the teacher
  branches use the service client with the scope enforced in code — the
  same pattern as the teacher students POST route. New page
  `/teacher/change-requests` + Sidebar link.
- **A7 — second-admin note.** Accounts page bottom note: a second admin is
  not offered in v1 — the owner is the only admin (spec §2); a second
  admin is a spec decision first, not a button here.
- **G8 — invite links, no plain-text temp passwords.** New
  `src/lib/invite-links.ts` (`generateInviteLink` via the PROVEN
  `generateLink({type:"recovery"})` call — the same call the existing
  "Reset password" action uses, so `/reset-password` handles it with no
  new code; `type:"invite"` was NOT used — its behaviour for users
  created with `email_confirm: true` is unverified). All 4 creation
  routes (admin teachers/parents/students, teacher students) return
  `invite_link` + `invite_note` instead of any temp password; the UIs
  show the link in a mono break-all card. The random temp password is
  still set at creation (proven to work) but never returned or shown —
  it is unknowable, so the invite link is the only way in. If the link
  is lost, the admin generates a fresh one (Accounts → Reset password /
  Resend invite). A link failure degrades to a note, never deletes the
  account.

**Classroom (C1–C6):**
- **C1 — whiteboard snapshot persistence.** The `whiteboard_snapshots`
  table existed in migration 004 with zero code references. Now:
  the teacher's client saves the latest board to the DB (debounced 2 s
  while drawing, once on leave); a newcomer first asks the live channel
  for the board, and if no live peer answers within ~2 s the saved
  snapshot loads from the DB — the board survives after everyone leaves.
  The teacher's store receives every live update (including a student's
  drawings), so the teacher's saved copy is the whole board.
- **C2 — allow-self-unmute toggle.** Teacher button "Student can unmute
  self on/off" (P2P classes only). Sends `allow-self-unmute` over the
  P2P signal channel; the student's Mic button cannot unmute while it is
  off (muting yourself always works; the mic-request prompt's Unmute
  button is disabled too). Cooperative — no server enforcement.
- **C3 — teacher-grant student screen share.** Teacher button "Student
  can share on/off" (P2P classes only). Sends `allow-share`; the
  student's Share button appears while granted. Effective permission is
  `canShare || shareGranted`.
- **C4 — noise-suppression setting.** The existing `noiseSuppression:
  true` capture constraint is now a live toggle in the P2P control bar
  ("Noise on/off", `track.applyConstraints`). Local mic only, no
  Auto/Low/Medium/High levels (the browser constraint is boolean).
- **C5 — transparent Annotate overlay.** The Lesson/Documents Annotate
  overlay no longer hides the lesson/document behind `bg-white/95`:
  the wrapper is transparent and a scoped style makes tldraw's canvas
  (`.tl-background`) transparent in the overlay only (`transparent` prop
  on Whiteboard; the main Whiteboard tab keeps its white canvas). The
  button titles say the ink sits on top of the lesson/document. Honest
  limit stated in code: true ink-over-a-live-screen-share is impossible
  in browser WebRTC without capturing the share into a canvas — this
  overlay is the substitute, not Zoom parity.
- **C6 — stale comments.** Admit route header (admissions are DB-backed
  since migration 004, in-memory is only the fallback); Recorder
  `start()` comment (was "Daily.co", now P2P).

**Re-send on join:** the teacher's toggle values are re-sent to any
(re)joining peer via P2PRoom's new `onPeerJoined` hook, so a late
joiner gets the same rules.

### Genuinely missing — NOT built (reported, with the reason)

- **Virtual background / blur (P2 cosmetic).** Needs a MediaPipe
  SelfieSegmentation + canvas-compositing pipeline (a second local video
  track replacing the camera track) with no live-browser test possible
  before deploy; a CSS-blur fake would be dishonest (the transmitted
  video would be unaffected). Build sketch: segment each frame, composite
  the person over a blurred copy of the frame (or a chosen backdrop) onto
  a canvas, `canvas.captureStream()` as the camera track, toggle in the
  P2P control bar.
- **Emailed forgot-password.** Blocked on Supabase Auth SMTP (Zoho)
  configuration — the owner's step, not a code gap. The forgot-password
  page honestly says to ask the admin on WhatsApp; `resetPasswordForEmail`
  is called nowhere. Admin-generated reset links already work.
- **Out of scope (verified absent, not built, per the brief):**
  breakout rooms, AI summaries, remote mouse, SSO/E2EE, hard deletes,
  live streaming/RTMP, Zoom Phone, Webinar.

## Notes / caveats

- The admin's `teachers` row (migration 004) has empty subjects (not
  invented) — he must set them on the Teachers page after deploy, or the
  row is useless in the class picker.
- `POST /api/polls` and `POST /api/class-documents` have no fallback and
  will 500 until migrations 004/005 are applied live; admissions/lock
  degrade gracefully to the in-memory fallback.
- The old providers' keys still sit dormant in the local `.env.local`
  (gitignored, never read by any code now). The Vercel production env
  vars for the removed providers should be deleted at deploy (optional).
- SMTP_PASS is still NOT set in Vercel (user step) — report emails and
  emailed reset links fail until he adds it.

## Verification

- `npx tsc --noEmit` — clean.
- `npm run build` — green. `/classroom/[id]` 308 kB / 469 kB;
  `/call/[room]` 1.4 kB / 163 kB. New routes present:
  `/teacher/change-requests`, `/api/teacher/students/[id]`.
- No deploy attempted (Vercel 429 until Fri 20 Nov 23:25 PKT).
- No migrations applied live; migration 006 (updated in Part 1) still
  needs applying via the Supabase SQL Editor after 004/005, before the
  deploy.

## What still needs the deploy to go live (after Fri 20 Nov 23:25 PKT)

Apply migrations 004/005/006 via the Supabase SQL Editor, deploy via
`vercel_deploy_dir.py --dir ~/workspace/quranhub-portal --project
prj_AdDo346rziA6yb2vFNvKuMdZmSpT --name quranhub-portal`, then live
classroom test (P2P, then Meet once Google OAuth exists), then M6
launch. Google Cloud OAuth is a separate track (quota request pending
~2 business days from 20 Nov); until then Meet is honestly unavailable
and the fallback says so.
