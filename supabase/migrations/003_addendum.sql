-- QuranHub Portal — 003 addendum: class notes + settings.
-- Apply in the Supabase SQL editor AFTER 001_schema.sql / 002_seed.sql.
-- (001 already created audit_log; nothing wrote to it until this addendum.)
--
-- class_notes: shared notes the teacher writes DURING a class (visible to
-- the student in class and afterwards). Unlike lesson_notes (per-student
-- after-class reports with summary/homework/teacher_note), a class note is
-- one free-text note per class — lesson_notes cannot hold it because it
-- requires a per-student after-class shape.
--
-- settings: admin-managed key/value portal settings. Defaults are inserted
-- here AND duplicated in lib/settings.ts, so the classroom keeps working
-- (with safe defaults) until this migration is applied.

create table if not exists public.class_notes (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade,
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.class_notes enable row level security;
create policy "class_notes: read scoped" on public.class_notes for select using (
  public.is_admin()
  or teacher_id = auth.uid()
  or exists (
    select 1 from public.classes c
    join public.students s on s.id = c.student_id
    where c.id = class_id and s.parent_id = auth.uid()
  )
);
create policy "class_notes: teacher of class or admin writes" on public.class_notes
  for all using (
    public.is_admin()
    or exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = auth.uid())
  );
drop trigger if exists trg_class_notes_updated on public.class_notes;
create trigger trg_class_notes_updated
  before update on public.class_notes
  for each row execute function public.set_updated_at();
create index if not exists idx_class_notes_class on public.class_notes (class_id, created_at desc);

create table if not exists public.settings (
  key text primary key,
  value jsonb not null default 'null'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.settings enable row level security;
create policy "settings: any signed-in user reads" on public.settings
  for select using (auth.role() = 'authenticated');
create policy "settings: admin manages" on public.settings
  for all using (public.is_admin());
drop trigger if exists trg_settings_updated on public.settings;
create trigger trg_settings_updated
  before update on public.settings
  for each row execute function public.set_updated_at();

-- Defaults (also in lib/settings.ts — the code uses those when this table
-- is missing or a key is absent).
insert into public.settings (key, value) values
  ('waiting_room_required', 'true'::jsonb),
  ('student_annotation_default', 'false'::jsonb),
  ('recording_consent_note', '"This class may be recorded for quality and safeguarding. Recordings are kept for 1 week and reviewed by the admin only."')
on conflict (key) do nothing;
