# QuranHub Student & Teacher Portal

Separate project from the QuranHub website (quranhub.online). The portal is where
students, parents, teachers and the owner-admin live: progress, attendance, live
classroom, and the monthly progress report (approved v4 format).

**Live at (planned):** `portal.quranhub.online` — separate Vercel project.

## Stack — free tiers only, $0

| Piece | Service | Free tier |
|---|---|---|
| Web app | Next.js 14 + TypeScript + Tailwind (Vercel free) | $0 |
| Auth + Postgres + Realtime + Storage | Supabase free tier | $0 |
| Live video | Our own P2P direct calling (unlimited) + Google Meet fallback (unlimited) | $0 |
| Whiteboard + annotation | tldraw (open source) | $0 |
| Report PDF | @react-pdf/renderer | $0 |
| Report email | Zoho Mail SMTP (info@quranhub.online) | $0 |

No paid service, no card, no subscription anywhere in v1. Paid cloud recording
and paid transcription are **not** built — the free route is used instead (browser
recording → Supabase Storage, 1-week auto-delete; free browser transcript, 1 month,
admin-editable).

## Roles (enforced by Supabase row-level security, not just UI)

- **Admin** — the owner, `nazeerahmad.sbg@gmail.com`. Everything: add/remove
  teachers and students, assign classes, see all progress, Live screen, all settings.
- **Teacher** — only their OWN classes and students. Attendance, progress updates,
  per-lesson notes, monthly report form.
- **Parent** — one account, children as profiles inside it. Sees only their own
  children's classes, progress and reports.
- **Student** — same view as their parent (children have no email of their own).

## Setup

```bash
cp .env.example .env.local   # fill in your own Supabase + Google Calendar keys
npm install
npm run dev                  # http://localhost:3000
```

Apply the database schema (Supabase SQL editor, in order):

1. Create the three demo Auth users first (Dashboard → Authentication → Add
   user) — see `supabase/SEED_USERS.md` for the emails.
2. `supabase/migrations/001_schema.sql` — tables + RLS policies
3. `supabase/migrations/002_seed.sql` — demo data (admin + 1 teacher + 1 parent
   with 2 children + classes + attendance + progress + 1 report). The seed
   looks the Auth user ids up by email; it errors clearly if a user is missing.

## Structure

```
src/
  app/            # App Router pages: (auth) login, (portal) dashboards, classroom
  app/api/        # REST API-first: every feature goes through /api/...
  components/     # Sidebar, cards, timetable, chat, whiteboard, report form/PDF
  lib/            # supabase clients, roles, daily.co, mailer, report PDF, usage
supabase/
  migrations/     # 001 schema+RLS, 002 seed data
```

## Spec

Source of truth: `~/workspace/goals/quranhub-student-teacher-portal/files/quranhub-portal-spec.md`
(spec v7 — roles, role matrix, admin Live screen, missed-class alerts, classroom
with full Zoom annotation parity, contacts + Call Now, v4 report generator, free-only rule).
