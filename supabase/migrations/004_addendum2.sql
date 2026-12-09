-- QuranHub Portal — 004 addendum 2: teacher self-service, admin as
-- teacher, DB-backed admissions + lock, poll results, whiteboard
-- snapshots, per-provider usage, one-off classes, archive.
-- Apply in the Supabase SQL editor AFTER 001/002/003.
-- Validated on local Postgres 16 (with auth/storage stubs — see the
-- addendum-2 build report for the validation method).
--
-- students.added_by: which teacher (or admin) added the student —
-- teacher self-service (P0 #2): a teacher sees students from their own
-- classes OR ones they added themselves (see the updated read policy).
-- students.archived: soft-archive, never a hard delete (P1 #8).
-- classes.class_date + classes.recurring: one-off (non-recurring)
-- classes (P1 #8). day_of_week stays NOT NULL — for a one-off class the
-- server derives it from class_date.
-- usage_minutes.provider: per-provider minute tracking (LiveKit primary,
-- 100ms dormant, Daily last resort) — the admin Usage page splits by
-- provider. Existing rows were all Daily minutes, hence the default.
-- class_admissions / class_locks: DB-backed waiting-room admissions and
-- class lock (P1 #7) — replaces the in-memory Maps in lib/admissions.ts.
-- poll_results: stored poll/quiz results (P1 #10) — the teacher's
-- close-poll writes here; results are shown on the class detail page.
-- whiteboard_snapshots: latest tldraw snapshot per class (P1 #11) — a
-- newcomer loads it when the board is empty.
-- teachers row for the admin (P0 #3): the owner teaches his own classes
-- too, so he needs a teachers row like any teacher. Subjects are left
-- empty (not invented) — the admin can set them on the Teachers page.
-- settings seed: video_provider_primary = "livekit" (LiveKit is the
-- primary provider; 100ms is dead — it needs a credit card).

alter table public.students
  add column if not exists added_by uuid references public.profiles (id) on delete set null on update cascade,
  add column if not exists archived boolean not null default false;

alter table public.classes
  add column if not exists class_date date,
  add column if not exists recurring boolean not null default true;

alter table public.usage_minutes
  add column if not exists provider text not null default 'daily'
    check (provider in ('daily', 'hms', 'livekit', 'agora', 'stream'));

-- ------------------------------------------------------------------ new tables
create table if not exists public.class_admissions (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade,
  student_id uuid not null references public.students (id) on delete cascade,
  admitted_by uuid references public.profiles (id) on delete set null on update cascade,
  admitted_at timestamptz not null default now(),
  unique (class_id, student_id)
);

create table if not exists public.class_locks (
  class_id uuid primary key references public.classes (id) on delete cascade,
  locked boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.poll_results (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade,
  question text not null,
  options jsonb not null default '[]'::jsonb, -- ["A", "B", ...]
  correct_index int not null default 0,
  answers jsonb not null default '{}'::jsonb, -- {"0": 1, "1": 0, ...} counts
  total int not null default 0,
  created_by uuid references public.profiles (id) on delete set null on update cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.whiteboard_snapshots (
  class_id uuid primary key references public.classes (id) on delete cascade,
  snapshot jsonb not null,
  updated_by uuid references public.profiles (id) on delete set null on update cascade,
  updated_at timestamptz not null default now()
);

-- ------------------------------------------------------------------ RLS
alter table public.class_admissions enable row level security;
drop policy if exists "class_admissions: read scoped" on public.class_admissions;
create policy "class_admissions: read scoped" on public.class_admissions for select using (
  public.is_admin()
  or exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = auth.uid())
  or exists (select 1 from public.classes c join public.students s on s.id = c.student_id
             where c.id = class_id and s.parent_id = auth.uid())
);
drop policy if exists "class_admissions: teacher of class or admin writes" on public.class_admissions;
create policy "class_admissions: teacher of class or admin writes" on public.class_admissions
  for all using (
    public.is_admin()
    or exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = auth.uid())
  );

alter table public.class_locks enable row level security;
drop policy if exists "class_locks: read scoped" on public.class_locks;
create policy "class_locks: read scoped" on public.class_locks for select using (
  public.is_admin()
  or exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = auth.uid())
  or exists (select 1 from public.classes c join public.students s on s.id = c.student_id
             where c.id = class_id and s.parent_id = auth.uid())
);
drop policy if exists "class_locks: teacher of class or admin writes" on public.class_locks;
create policy "class_locks: teacher of class or admin writes" on public.class_locks
  for all using (
    public.is_admin()
    or exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = auth.uid())
  );

alter table public.poll_results enable row level security;
drop policy if exists "poll_results: read scoped" on public.poll_results;
create policy "poll_results: read scoped" on public.poll_results for select using (
  public.is_admin()
  or exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = auth.uid())
  or exists (select 1 from public.classes c join public.students s on s.id = c.student_id
             where c.id = class_id and s.parent_id = auth.uid())
);
drop policy if exists "poll_results: teacher of class or admin writes" on public.poll_results;
create policy "poll_results: teacher of class or admin writes" on public.poll_results
  for all using (
    public.is_admin()
    or exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = auth.uid())
  );

alter table public.whiteboard_snapshots enable row level security;
drop policy if exists "whiteboard_snapshots: read scoped" on public.whiteboard_snapshots;
create policy "whiteboard_snapshots: read scoped" on public.whiteboard_snapshots for select using (
  public.is_admin()
  or exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = auth.uid())
  or exists (select 1 from public.classes c join public.students s on s.id = c.student_id
             where c.id = class_id and s.parent_id = auth.uid())
);
drop policy if exists "whiteboard_snapshots: teacher of class or admin writes" on public.whiteboard_snapshots;
create policy "whiteboard_snapshots: teacher of class or admin writes" on public.whiteboard_snapshots
  for all using (
    public.is_admin()
    or exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = auth.uid())
  );

-- Teachers may add students themselves (P0 #2): the read policy gains
-- added_by, and teachers may insert rows they added.
drop policy if exists "students: read scoped" on public.students;
drop policy if exists "students: read scoped" on public.students;
create policy "students: read scoped" on public.students for select using (
  public.is_admin()
  or parent_id = auth.uid()
  or public.is_teacher_of(id)
  or added_by = auth.uid()
);
drop policy if exists "students: teacher may insert own added students" on public.students;
create policy "students: teacher may insert own added students" on public.students
  for insert with check (added_by = auth.uid());

-- Teachers may create their own classes (P0 #2): insert own rows only.
drop policy if exists "classes: teacher may insert own classes" on public.classes;
create policy "classes: teacher may insert own classes" on public.classes
  for insert with check (teacher_id = auth.uid());

-- ------------------------------------------------------------------ triggers + indexes
drop trigger if exists trg_class_locks_updated on public.class_locks;
create trigger trg_class_locks_updated
  before update on public.class_locks
  for each row execute function public.set_updated_at();
drop trigger if exists trg_whiteboard_snapshots_updated on public.whiteboard_snapshots;
create trigger trg_whiteboard_snapshots_updated
  before update on public.whiteboard_snapshots
  for each row execute function public.set_updated_at();

create index if not exists idx_class_admissions_class on public.class_admissions (class_id);
create index if not exists idx_poll_results_class on public.poll_results (class_id, created_at desc);
create index if not exists idx_usage_provider_month on public.usage_minutes (provider, month);
create index if not exists idx_students_added_by on public.students (added_by);
create index if not exists idx_students_archived on public.students (archived);
create index if not exists idx_classes_date on public.classes (class_date);

-- ------------------------------------------------------------------ data
-- Teachers row for the admin (P0 #3): the owner teaches his own classes.
-- Subjects are left empty on purpose — not invented; the admin sets them
-- on the Teachers page.
insert into public.teachers (id, subjects, bio, ijazah, active)
select id, '{}', null, false, true from public.profiles
where email = 'nazeerahmad.sbg@gmail.com' and role = 'admin'
on conflict (id) do nothing;

-- Primary video provider: LiveKit Cloud (100ms is dead — card-gated).
insert into public.settings (key, value) values
  ('video_provider_primary', '"livekit"'::jsonb)
on conflict (key) do nothing;
