# QuranHub Portal — Supabase Edge Functions

Static-export migration (Option A), session 1. The portal runs on GitHub
Pages with no server, so the Auth Admin operations that used to live in
Next.js API routes now live here as Supabase Edge Functions (free tier,
500k invocations/month). The client calls them through
`src/lib/edge-functions.ts` (`invokeEdgeFunction`), which POSTs to
`${NEXT_PUBLIC_SUPABASE_URL}/functions/v1/<name>` with the signed-in
user's access token (Bearer) + the anon apikey header.

**Status: written, NOT deployed.** Deployment needs the owner's
Supabase login — see "Deploy (owner steps)" below.

## What each function does

All five are **admin-only**: each verifies the caller's Bearer token
with the anon client, then requires `profiles.role = "admin"` (checked
with the service client — a role claim in the request body is never
trusted). Failure returns `{ ok: false, error }` with 401/403. Every
response is `{ ok: boolean, data?: ..., error?: string }`, matching the
client invoker. CORS allows only the portal origins
(`https://portal.quranhub.online`, `https://nazeerburhani.github.io`,
`http://localhost:3000`) with OPTIONS handling. No email is ever sent
from any function (SMTP is not configured); invite/reset links are
returned for the admin to share directly.

| Function | Mirrors (Next.js route) | What it does |
|---|---|---|
| `admin-create-user` | `POST /api/admin/teachers`, `POST /api/admin/parents`, `POST /api/admin/students` | Creates an Auth user (random password nobody sees, `email_confirm: true`) + the matching `profiles` row, plus the `teachers` row for teachers, or a `students` row for a parent-with-child request. Mints a one-time invite link (`generateLink`, type `recovery`, redirect `<origin>/reset-password`). Cleans up the Auth user if a later insert fails (no orphan logins). Audit: `teacher_invited` / `parent_account_created` / `student_added`. |
| `admin-manage-user` | `POST /api/admin/accounts/[id]/[action]` (`deactivate` / `reactivate`) | Body `{ userId, action }`. `ban` = `updateUserById` `ban_duration: "87600h"` + `teachers.active = false`; `reactivate` = `ban_duration: "0"` + `teachers.active = true`. `delete` = `auth.admin.deleteUser` — **new, no route mirrors it** (see warning below). Audit: `account_deactivated` / `account_reactivated` / `account_deleted`. |
| `admin-list-users` | `GET /api/admin/accounts` | Lists Auth users joined with `profiles`, teacher status, child counts and class counts — the identical account object shape as the route, including teacher rows without an Auth user. Paginated: body `{ page?, perPage? }` (default page 1, perPage 100, max 1000 — the route always read 1000). Returns `{ users, page, perPage, hasMore }`. |
| `admin-get-user` | `GET /api/admin/accounts/[id]` | One account's detail: `account` summary, `teacher` info, `classes` (with student/teacher names resolved), `students` (children), recent `reports` (10), `attendance` summary, `audit` (20). Body `{ userId }` (also accepts `{ id }`). |
| `forgot-password-link` | `POST /api/admin/accounts/[id]/[action]` (`reset` / `resend`) | Mints a password-reset link (`generateLink`, type `recovery`) for `{ email }` or `{ userId }`, `kind: "reset"` (default) or `"invite"`. Always returns `{ emailed: false, action_link, email, note }` — the admin shares the link directly. Audit: `password_reset_link_generated` / `invite_resent`. **Admin-only** — the public forgot-password page must NOT call this (see below). |

Shared code lives in `_shared/auth.ts` (CORS, `{ok}` response helpers,
admin verification, audit writes, invite-link minting, random-password
generator). It is deployed automatically with the functions.

## Semantics that could NOT be mirrored exactly

1. **`delete` is new — no API route had it.** The portal deliberately
   had no hard deletes ("No hard deletes anywhere" — accounts route
   header). `admin-manage-user` `delete` is a HARD delete and it
   **cascades**: `profiles.id` references `auth.users` `ON DELETE
   CASCADE`, and `teachers` / `students` / `classes` / reports cascade
   from there. Deleting a parent deletes their children, classes,
   attendance and reports. Prefer `ban` unless the account must be
   gone entirely. Two deliberate guards, both new: the admin cannot
   delete their own account (the portal must never be left with no
   admin), and the audit entry is written *before* the delete.
2. **`forgot-password-link` is admin-only.** The public
   `/api/auth/forgot-password` route was public, but it returned only
   `{ emailed: boolean }` — it never returned a link to the browser
   (the link went out by email). A public function that *returns* reset
   links would let anyone mint one for any account. So this function
   covers the admin "Reset password / Resend invite" actions only.
   The public forgot-password page must call
   `supabase.auth.resetPasswordForEmail()` directly from the browser
   instead (Supabase Auth sends the email itself) — that is path 2 of
   the old route and needs no server.
3. **No email is sent from any function.** The old routes emailed
   invite/reset links when Zoho SMTP was configured (`sendAccountEmail`
   / `mintAndEmailInvite`). SMTP is not configured in the static
   portal, so every function returns `invite_emailed: false` /
   `emailed: false` and the link, with the "share this link" note —
   exactly the old routes' graceful fallback branch.
4. **`admin-create-user` parent profile insert includes `email`.**
   The old `/api/admin/parents` route used `upsert` *without* the
   email column, but `profiles.email` is `NOT NULL` (migration 001),
   so that upsert would fail on insert. The function inserts the
   email explicitly, like the teachers/students routes do.
5. **The teacher invite flow (`POST /api/teacher/students`) is NOT
   covered.** That route lets a *teacher* add a student (creating the
   parent account). These five functions are admin-only by design;
   the teacher flow needs a separate function with a teacher-role
   check (e.g. `teacher-create-student`) in a later session if the
   owner wants it in the static portal.
6. **Pagination is new in `admin-list-users`.** The old route always
   read the first 1000 users with no pagination; the function defaults
   to 100/page and accepts up to 1000.

## Required secrets (Edge Function secrets — NEVER hardcode any key)

Set these with `supabase secrets set` (owner step below). No secret
appears in any file in this directory.

| Secret | Value (where the owner gets it) |
|---|---|
| `SUPABASE_URL` | Supabase Dashboard → Project Settings → API → Project URL |
| `SUPABASE_ANON_KEY` | Same page → Project API keys → `anon` `public` key |
| `SUPABASE_SERVICE_ROLE_KEY` | Same page → Project API keys → `service_role` `secret` key — **never share it, never put it in the browser bundle or any file** |
| `APP_URL` (optional) | `https://portal.quranhub.online` — the origin invite/reset links redirect to (`<origin>/reset-password`). Defaults to that URL when unset. |

Note: Supabase also auto-injects `SUPABASE_URL`, `SUPABASE_ANON_KEY`
and `SUPABASE_SERVICE_ROLE_KEY` into Edge Functions; setting them
explicitly with `supabase secrets set` is belt-and-braces so the
functions work identically in every environment.

## Deploy (owner steps)

Needs the owner's Supabase login (dashboard or CLI). No deploy has
been made and no secret has been set by this session.

```bash
# 1. Install the Supabase CLI (once) and sign in — owner only.
npm install -g supabase
supabase login

# 2. From the portal repo root (~/workspace/quranhub-portal):
supabase link --project-ref <project-ref>
#    <project-ref> is the string in the Supabase project URL, e.g.
#    https://supabase.com/dashboard/project/<project-ref>

# 3. Set the secrets (paste the real values from the dashboard):
supabase secrets set SUPABASE_URL=https://<project-ref>.supabase.co
supabase secrets set SUPABASE_ANON_KEY=<anon-key>
supabase secrets set SUPABASE_SERVICE_ROLE_KEY=<service-role-key>
supabase secrets set APP_URL=https://portal.quranhub.online

# 4. Deploy all five functions:
supabase functions deploy admin-create-user admin-manage-user admin-list-users admin-get-user forgot-password-link

# 5. Verify (each should answer 401 without a token, not 404):
curl -i https://<project-ref>.supabase.co/functions/v1/admin-list-users \
  -X POST -H "Content-Type: application/json" -d '{}'
#    Expect: HTTP 401 with {"ok":false,"error":"Not signed in"}
```

## Verification done in this session

- `deno check` was attempted (Deno 2.9.8 installed at `~/.deno/bin`
  for the check) but did not complete — the sandbox runtime restarted
  twice while the checks were running, before any result was produced.
  It was NOT re-attempted after the wrap-up instruction.
- Instead, all five functions + the shared module were re-read in full
  after writing and checked for syntax/import errors: all imports
  resolve (relative `../_shared/auth.ts`, `deno.land/std@0.224.0`,
  `esm.sh/@supabase/supabase-js@2`), every imported name is used, and
  no file is truncated.
- **Before first deploy, run `deno check` (or `supabase functions
  deploy --dry-run` equivalent) from a stable shell to get a clean
  type-check result.** The 42 `node tsc` errors under
  `supabase/functions/` are expected — these are Deno files and must be
  excluded from the Next.js tsconfig; they are not real errors.
- No file outside `supabase/functions/` was touched.

## Files

```
supabase/functions/
  _shared/auth.ts              # CORS, {ok} helpers, requireAdmin, audit, invite links
  admin-create-user/index.ts
  admin-manage-user/index.ts
  admin-list-users/index.ts
  admin-get-user/index.ts
  forgot-password-link/index.ts
  config.toml                  # verify_jwt = true for all five
  README.md                    # this file
```
