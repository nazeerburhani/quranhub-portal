# Demo accounts (seed data)

The seed migration (`supabase/migrations/002_seed.sql`) creates **demo rows**
and looks the Auth user ids up **by email**, so no placeholder ids and no
re-linking step are needed.

## 1. Create the Auth users (Supabase Dashboard → Authentication → Add user)

| Who | Email | Role | Password |
|---|---|---|---|
| Owner / admin | `nazeerahmad.sbg@gmail.com` | admin | **Set it yourself** — the owner chooses it, never written down here |
| Teacher (demo) | `ateeq.demo@quranhub.online` | teacher | Choose a temporary password, share it with the teacher privately |
| Parent (demo) | `parent.demo@quranhub.online` | parent | Choose a temporary password, share it with the parent privately |

Tick **"Auto Confirm User"** when creating each one (or confirm the email).

> The teacher demo account uses `ateeq.demo@quranhub.online` (not a real
> mailbox). For the real teacher, invite with their real email from
> **Admin → Teachers → Invite** inside the portal instead.

## 2. Apply the migrations (Supabase SQL editor, in order)

1. `supabase/migrations/001_schema.sql`
2. `supabase/migrations/002_seed.sql`

The seed raises a clear error if any of the three Auth users is missing —
create them first (step 1), then re-run the seed.

## 3. Sign in

- Admin: `nazeerahmad.sbg@gmail.com` → `/admin` (Live screen, teachers,
  students, classes, reports, recordings, usage)
- Teacher: `ateeq.demo@quranhub.online` → `/teacher` (own classes/students,
  attendance, report form)
- Parent: `parent.demo@quranhub.online` → `/parent` (two children: A. Rahman
  and Maryam Ahmed, with classes, progress and the November 2026 draft report)

## Demo data included

- 5 weekly classes (Qaida / Quran Reading / Tajweed / Hifz)
- Attendance: A. Rahman 8 of 8, Maryam 4 of 5 (absent Thu 5 Nov)
- Progress: A. Rahman — Qaida Lesson 3, Quran page 45, Al-Ikhlas 4 lines
- 1 draft monthly report (November 2026, v4 format)
- 2 lesson notes, 1 missed-class notification, 240/10,000 Daily.co minutes
