# Build Report — Part 3: emailed forgot-password + virtual background/blur

Owner order Fri 20 Nov 08:55: "SMTP krlo, baqi bhi needed features add krlo."
Master at 769f9bb. This commit finishes the two items Part 2 left
unbuilt. `npx tsc --noEmit` clean, `npm run build` green. No Vercel
deploy attempted (429 until Fri 20 Nov 23:25 PKT). No migrations
applied live. No secrets printed or committed.

## 1. Emailed forgot-password + invite/reset emails

The portal now SENDS reset and invite emails when SMTP is configured,
and falls back to the old link-sharing flow when it is not — the page
and the admin UI never claim an email was sent when it was not.

- New route `POST /api/auth/forgot-password` (public, no sign-in).
  Two paths, in order: (1) portal mailer (Zoho SMTP via
  lib/mailer.ts) + `generateLink` recovery link — the path the portal
  controls, works as soon as SMTP is configured; (2) Supabase Auth
  `resetPasswordForEmail` with redirect to `/reset-password` — works
  when Supabase Auth SMTP is configured in the dashboard. Response is
  only `{ emailed: boolean }` — it never reveals which path ran or
  whether the email belongs to an account.
- `src/app/forgot-password/page.tsx` is now a real form (was a static
  "ask the admin" page): email → submit → "check your inbox (if an
  account exists…)" when emailed, or the admin-on-WhatsApp fallback
  when nothing could be sent. The WhatsApp line stays visible.
- `src/lib/invite-links.ts`: new `sendAccountEmail()` (invite/reset
  email via the portal mailer, `emailed` only when the mail went out)
  and `mintAndEmailInvite()` (mint the link, email it when SMTP is
  configured, return the link for manual sharing otherwise; never
  returns a link AND emailed:true, so a live one-time link is not left
  on the admin's screen after it was emailed).
- Admin reset/resend (`/api/admin/accounts/[id]/[action]`): when SMTP
  is configured the link is EMAILED and the response says
  `emailed: true` (audit `password_reset_email_sent` /
  `invite_email_sent`); otherwise the link is returned for manual
  sharing exactly as before (audit `password_reset_link_generated` /
  `invite_resent`). The Accounts page copy branches on `emailed` —
  "Reset email sent to …" vs "Share this link … (SMTP is not set up)".
- Account creation (`/api/admin/teachers`, `/api/admin/parents`,
  `/api/admin/students`, `/api/teacher/students`): new accounts get
  their invite EMAILED when SMTP is configured (`invite_link: null`,
  `invite_note: "Invite email sent to …"`); otherwise the invite link
  card shows as before. All four consumer pages already handled the
  null-link + note contract — no page changes needed there.
- `GET /api/auth/password-status`: now reports
  `portal_mailer_configured` (from the env) and
  `supabase_smtp_configured: null` — Supabase's SMTP cannot be read
  through any API, so the portal reports it as unknown, never guessed.

Verified locally (production `next start`, 20 Nov): forgot-password
page 200; `POST /api/auth/forgot-password` with a fake address
returns `{ok:true, data:{emailed:true, via:"supabase"}}` — Supabase
does not enumerate unknown users, so that response means "accepted",
not "delivered"; the page's wording ("if an account exists…") matches
that. Password-status returns 401 unauthenticated, as designed.
No live email was sent from this build — live delivery still needs
the SMTP config to finish (browser task 51b88507: Supabase Auth SMTP
+ Vercel SMTP_PASS) and a post-deploy live test (real reset email to
the owner + Gmail check).

## 2. Virtual background / blur in the P2P classroom

- New `src/lib/background-effects.ts`: `BackgroundEffectProcessor`
  — on-device segmentation with the classic
  `@mediapipe/selfie_segmentation` (0.1.1675465747, Apache-2.0),
  `modelSelection: 1` (landscape), composite on a 640x360 canvas,
  output via `canvas.captureStream(30)`. Modes: Off / Blur /
  Studio (emerald gradient). Segmentation throttled to ~12 fps, last
  mask reused between segments. `P2PRoom.tsx`: a "Background: …"
  select in the control bar; choosing a mode replaces the published
  video track in every peer connection (replaceTrack) and the local
  tile shows the processed stream; Off restores the raw camera track.
  Camera-off and screen-share pause the processor (saves CPU); the
  effect resumes when sharing stops. Any failure (model won't load,
  browser without WebAssembly) falls back to the raw camera with a
  status line — the call never breaks over background effects.
- The model + wasm live in the npm package and are copied into
  `public/mediapipe/selfie_segmentation/` by
  `scripts/copy-mediapipe.mjs` (postinstall, so Vercel regenerates
  them; gitignored, ~12 MB, not committed). The browser loads them
  from the portal's own domain — no CDN or external model URL.
- WHY THE CLASSIC PACKAGE (free-claim check, per the verify skill):
  the tasks-vision ImageSegmenter model URL was checked live 20 Nov
  2026 and 404s on every variant (selfie_segmenter and
  selfie_segmenter_landscape, float16/latest and /1), so it was NOT
  built on. The classic package was verified live instead: npm
  package exists, license Apache-2.0, model + wasm binaries ship
  inside the tarball (checked by listing it), the SIMD wasm validates
  as a real WebAssembly module, and the runtime files serve 200 from
  the production build.

Verified live in a real headless Chromium (Playwright cache,
SwiftShader WebGL), 20 Nov: the segmenter initialized, `send()` a
640x360 test frame produced `onResults` with a mask
(`ImageBitmap 640x360`, 4.8% of pixels classified as person on a
crude drawn figure). Note: the mask arrives as an ImageBitmap, not a
canvas — the processor only uses `drawImage`, which accepts both.
jsdom alone could NOT run it (no WebGL — the loader calls `alert`
when no GL context exists), so the headless-browser run is the real
proof, not jsdom.

Honest limits: processed video is capped at 640x360 (a little softer
than the raw camera); the effect is local-only (your camera, not the
other person's) and does not apply to screen sharing; segmentation
quality on a real person still needs the live two-browser P2P class
test after deploy.

## Files changed

- Email: `src/lib/invite-links.ts`, `src/app/api/auth/forgot-password/route.ts` (new),
  `src/app/forgot-password/page.tsx`, `src/app/api/auth/password/route.ts`,
  `src/app/api/admin/accounts/[id]/[action]/route.ts`,
  `src/app/api/admin/teachers/route.ts`, `src/app/api/admin/parents/route.ts`,
  `src/app/api/admin/students/route.ts`, `src/app/api/teacher/students/route.ts`,
  `src/app/(portal)/admin/accounts/page.tsx`
- Background: `src/lib/background-effects.ts` (new),
  `src/components/classroom/P2PRoom.tsx`, `package.json`,
  `package-lock.json`, `.gitignore`, `scripts/copy-mediapipe.mjs` (new)

## Still needs live verification (not done here)

1. SMTP config finishing (browser task 51b88507) — then a real reset
   email to the owner + Gmail check, and a real invite email on
   account creation.
2. Deploy (Vercel 429 until Fri 20 Nov 23:25 PKT; migration 006 first).
3. Live-browser test: two-browser P2P class with Blur and Studio on,
   camera off/on, screen share on/off, and the effect surviving a
   late peer join.
