-- QuranHub Portal — 006 unlimited calling: P2P provider, Google Meet
-- fallback. P2P + Meet ONLY (owner order 20 Nov 07:39: keep only our own
-- unlimited P2P and unlimited Meet; REMOVE the rest).
-- Apply in the Supabase SQL editor AFTER 001/002/003/004/005.
-- Validated on local Postgres 16 (same method as 001/004/005: see
-- supabase/validate-migrations.sh).
--
-- classes.video_provider: pin a class to one provider (null = automatic
-- routing: P2P first, then Google Meet). "meet" = this class runs on
-- Google Meet (link in meet_link).
-- classes.meet_link / meet_event_id: the Google Meet link + Calendar
-- event id created at booking time (lib/meet.ts). One link per class,
-- reused every week — the portal's own features (Lesson, Whiteboard,
-- Notes, Chat, Polls) stay on the classroom page around the Meet window.
-- usage_minutes.provider: the provider check is DROPPED entirely —
-- provider is just a label now ('p2p' / 'meet' for new rows; old rows
-- keep their historical provider value as history). Both providers are
-- unlimited (no cap in code anywhere).

alter table public.classes
  add column if not exists video_provider text
    check (video_provider in ('p2p', 'meet')),
  add column if not exists meet_link text,
  add column if not exists meet_event_id text;

-- Unpin any class pinned to a removed provider (LiveKit Cloud, Agora,
-- Stream, Daily.co, 100ms, self-hosted SFU) back to automatic routing.
-- (In practice the booking form only ever wrote 'meet' or null, so this
-- is a safety net, not a migration of real data. It runs AFTER the
-- column exists so a fresh database applies cleanly.)
update public.classes set video_provider = null
  where video_provider is not null and video_provider not in ('p2p', 'meet');

create index if not exists idx_classes_video_provider on public.classes (video_provider);

-- usage_minutes.provider: drop the 004 check (it listed the removed
-- metered providers) and do NOT re-add it — provider is a label only.
alter table public.usage_minutes drop constraint if exists usage_minutes_provider_check;
