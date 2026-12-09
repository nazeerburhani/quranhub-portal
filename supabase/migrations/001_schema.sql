-- QuranHub Portal — 001 schema + row-level security
-- Apply ONCE in the Supabase SQL editor (or `supabase db push`) on a FRESH
-- project, before 002_seed.sql.
-- Spec: ~/workspace/goals/quranhub-student-teacher-portal/files/quranhub-portal-spec.md
-- Roles: admin (owner, nazeerahmad.sbg@gmail.com) / teacher / parent.
-- Rule: RLS enforces the role matrix — the UI/API checks are defence in depth.
-- All foreign keys use ON UPDATE CASCADE so demo profiles can be re-linked to
-- real Supabase Auth user ids later (see supabase/seed-link.sql).
--
-- ORDER MATTERS: all tables are created first (part B), then the helpers and
-- policies (part C). Policies reference tables created later in the file, and
-- Postgres validates policy queries at CREATE time — defining a policy before
-- its tables exist fails. Helpers are plpgsql for the same reason (sql-language
-- functions resolve table names at CREATE time).

create extension if not exists "pgcrypto";

-- ------------------------------------------------------------------ part A: helpers
-- NOTE: plpgsql (not sql) on purpose — sql-language functions resolve table
-- names at CREATE time, and these helpers are defined before the tables they
-- read. plpgsql validates at first call, by which time the tables exist.
create or replace function public.is_admin() returns boolean
language plpgsql stable security definer as $$
begin
  return exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
end;
$$;

create or replace function public.is_teacher_of(p_student_id uuid) returns boolean
language plpgsql stable security definer as $$
begin
  return exists (
    select 1 from public.classes c
    where c.teacher_id = auth.uid() and c.student_id = p_student_id
  );
end;
$$;

create or replace function public.is_parent_of(p_student_id uuid) returns boolean
language plpgsql stable security definer as $$
begin
  return exists (
    select 1 from public.students s
    where s.id = p_student_id and s.parent_id = auth.uid()
  );
end;
$$;

create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ------------------------------------------------------------------ part B: tables
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade on update cascade,
  role text not null check (role in ('admin', 'teacher', 'parent')),
  full_name text not null,
  email text not null unique,
  phone text,
  avatar_url text,
  created_at timestamptz not null default now()
);

create table if not exists public.teachers (
  id uuid primary key references public.profiles (id) on delete cascade on update cascade,
  subjects text[] not null default '{}',
  bio text,
  ijazah boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references public.profiles (id) on delete cascade on update cascade,
  full_name text not null,
  age int,
  plan text,
  created_at timestamptz not null default now()
);

create table if not exists public.classes (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers (id) on delete cascade on update cascade,
  student_id uuid not null references public.students (id) on delete cascade on update cascade,
  title text not null,
  day_of_week int not null check (day_of_week between 0 and 6),
  start_time time not null,
  duration_min int not null default 30,
  timezone text not null default 'UTC',
  daily_room_name text,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'live', 'completed', 'missed', 'cancelled')),
  created_at timestamptz not null default now()
);

create table if not exists public.enrollments (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade on update cascade,
  class_id uuid not null references public.classes (id) on delete cascade on update cascade,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (student_id, class_id)
);

create table if not exists public.attendance (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade on update cascade,
  student_id uuid not null references public.students (id) on delete cascade on update cascade,
  date date not null,
  status text not null default 'present'
    check (status in ('present', 'absent', 'late', 'excused')),
  joined_at timestamptz,
  left_at timestamptz,
  minutes_attended int,
  marked_by uuid references public.profiles (id) on delete set null on update cascade,
  created_at timestamptz not null default now(),
  unique (class_id, student_id, date)
);

create table if not exists public.lesson_progress (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade on update cascade,
  subject text not null,
  current_lesson text,
  current_page int,
  memorisation text,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null on update cascade,
  unique (student_id, subject)
);

create table if not exists public.progress_reports (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade on update cascade,
  teacher_id uuid not null references public.teachers (id) on delete cascade on update cascade,
  month text not null, -- "2026-11"
  month_label text not null, -- "November 2026"
  progress_lines jsonb not null default '[]'::jsonb, -- [{label, from, to}]
  attended int not null default 0,
  total int not null default 0,
  note text,
  status text not null default 'draft' check (status in ('draft', 'sent')),
  sent_at timestamptz,
  sent_via text[] not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists public.lesson_notes (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade on update cascade,
  student_id uuid not null references public.students (id) on delete cascade on update cascade,
  teacher_id uuid not null references public.teachers (id) on delete cascade on update cascade,
  date date not null,
  summary text not null,
  homework text,
  teacher_note text,
  created_at timestamptz not null default now()
);

create table if not exists public.threads (
  id uuid primary key default gen_random_uuid(),
  type text not null default 'direct' check (type in ('direct', 'staff')),
  participant_ids uuid[] not null default '{}',
  title text,
  created_at timestamptz not null default now()
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.threads (id) on delete cascade on update cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade on update cascade,
  body text not null,
  attachment_url text,
  attachment_type text check (attachment_type in ('file', 'image', 'voice')),
  created_at timestamptz not null default now()
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade on update cascade,
  kind text not null check (kind in ('missed_class', 'report_ready', 'message', 'reminder', 'flag')),
  title text not null,
  body text not null,
  link text,
  read boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.recordings (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade on update cascade,
  student_id uuid not null references public.students (id) on delete cascade on update cascade,
  teacher_id uuid not null references public.teachers (id) on delete cascade on update cascade,
  recorded_at timestamptz not null default now(),
  storage_path text not null, -- Supabase Storage `recordings` bucket path
  duration_sec int,
  delete_after timestamptz not null -- recorded_at + 7 days
);

create table if not exists public.transcripts (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade on update cascade,
  student_id uuid not null references public.students (id) on delete cascade on update cascade,
  teacher_id uuid not null references public.teachers (id) on delete cascade on update cascade,
  recorded_at timestamptz not null default now(),
  text text not null default '',
  flagged boolean not null default false,
  flag_reason text,
  edited_by uuid references public.profiles (id) on delete set null on update cascade,
  delete_after timestamptz not null -- recorded_at + 1 month
);

create table if not exists public.usage_minutes (
  id uuid primary key default gen_random_uuid(),
  month text not null, -- "2026-11"
  class_id uuid references public.classes (id) on delete set null on update cascade,
  minutes int not null check (minutes > 0),
  kind text not null default 'class' check (kind in ('class', 'call')),
  created_at timestamptz not null default now()
);

create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles (id) on delete set null on update cascade,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------------------ part C: RLS + policies
alter table public.profiles enable row level security;
create policy "profiles: read own, admin all, linked teacher/parent"
  on public.profiles for select using (
    auth.uid() = id
    or public.is_admin()
    or exists (select 1 from public.students s join public.classes c on c.student_id = s.id
               where s.parent_id = public.profiles.id and c.teacher_id = auth.uid())
    or exists (select 1 from public.students s join public.classes c on c.student_id = s.id
               where s.parent_id = auth.uid() and c.teacher_id = public.profiles.id)
  );
create policy "profiles: update own or admin"
  on public.profiles for update using (auth.uid() = id or public.is_admin());
-- No INSERT policy for authenticated users: profiles are created by the admin
-- API with the service-role key (which bypasses RLS).

alter table public.teachers enable row level security;
create policy "teachers: read by any signed-in user" on public.teachers
  for select using (auth.role() = 'authenticated');
create policy "teachers: admin manages" on public.teachers
  for all using (public.is_admin());

alter table public.students enable row level security;
create policy "students: read scoped" on public.students for select using (
  public.is_admin()
  or parent_id = auth.uid()
  or public.is_teacher_of(id)
);
create policy "students: admin manages" on public.students
  for all using (public.is_admin());

alter table public.classes enable row level security;
create policy "classes: read scoped" on public.classes for select using (
  public.is_admin()
  or teacher_id = auth.uid()
  or public.is_parent_of(student_id)
);
create policy "classes: admin manages" on public.classes
  for all using (public.is_admin());
create policy "classes: teacher may update own status" on public.classes
  for update using (teacher_id = auth.uid());

alter table public.enrollments enable row level security;
create policy "enrollments: read scoped" on public.enrollments for select using (
  public.is_admin()
  or public.is_parent_of(student_id)
  or exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = auth.uid())
);
create policy "enrollments: admin manages" on public.enrollments
  for all using (public.is_admin());

alter table public.attendance enable row level security;
create policy "attendance: read scoped" on public.attendance for select using (
  public.is_admin()
  or public.is_parent_of(student_id)
  or exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = auth.uid())
);
create policy "attendance: teacher of class or admin writes" on public.attendance
  for all using (
    public.is_admin()
    or exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = auth.uid())
  );

alter table public.lesson_progress enable row level security;
create policy "lesson_progress: read scoped" on public.lesson_progress for select using (
  public.is_admin()
  or public.is_parent_of(student_id)
  or public.is_teacher_of(student_id)
);
create policy "lesson_progress: teacher of student or admin writes" on public.lesson_progress
  for all using (public.is_admin() or public.is_teacher_of(student_id));
drop trigger if exists trg_lesson_progress_updated on public.lesson_progress;
create trigger trg_lesson_progress_updated
  before update on public.lesson_progress
  for each row execute function public.set_updated_at();

alter table public.progress_reports enable row level security;
create policy "progress_reports: read scoped" on public.progress_reports for select using (
  public.is_admin()
  or teacher_id = auth.uid()
  or public.is_parent_of(student_id)
);
create policy "progress_reports: teacher or admin writes" on public.progress_reports
  for all using (public.is_admin() or teacher_id = auth.uid());

alter table public.lesson_notes enable row level security;
create policy "lesson_notes: read scoped" on public.lesson_notes for select using (
  public.is_admin()
  or teacher_id = auth.uid()
  or public.is_parent_of(student_id)
);
create policy "lesson_notes: teacher or admin writes" on public.lesson_notes
  for all using (public.is_admin() or teacher_id = auth.uid());

alter table public.threads enable row level security;
create policy "threads: participants or admin" on public.threads for select using (
  public.is_admin() or auth.uid() = any (participant_ids)
);
create policy "threads: create with self as participant" on public.threads
  for insert with check (auth.uid() = any (participant_ids));

alter table public.messages enable row level security;
create policy "messages: thread participants or admin" on public.messages for select using (
  public.is_admin()
  or exists (select 1 from public.threads t where t.id = thread_id and auth.uid() = any (t.participant_ids))
);
create policy "messages: send as self in own thread" on public.messages
  for insert with check (
    sender_id = auth.uid()
    and exists (select 1 from public.threads t where t.id = thread_id and auth.uid() = any (t.participant_ids))
  );

alter table public.notifications enable row level security;
create policy "notifications: own or admin" on public.notifications for select using (
  user_id = auth.uid() or public.is_admin()
);
create policy "notifications: insert own or admin" on public.notifications
  for insert with check (user_id = auth.uid() or public.is_admin());
create policy "notifications: mark own read" on public.notifications
  for update using (user_id = auth.uid() or public.is_admin());

alter table public.recordings enable row level security;
create policy "recordings: read scoped" on public.recordings for select using (
  public.is_admin()
  or teacher_id = auth.uid()
  or public.is_parent_of(student_id)
);
create policy "recordings: teacher or admin writes" on public.recordings
  for all using (public.is_admin() or teacher_id = auth.uid());

alter table public.transcripts enable row level security;
create policy "transcripts: read scoped" on public.transcripts for select using (
  public.is_admin()
  or teacher_id = auth.uid()
  or public.is_parent_of(student_id)
);
create policy "transcripts: teacher or admin inserts" on public.transcripts
  for insert with check (public.is_admin() or teacher_id = auth.uid());
create policy "transcripts: admin edits" on public.transcripts
  for update using (public.is_admin());

alter table public.usage_minutes enable row level security;
create policy "usage_minutes: admin reads" on public.usage_minutes
  for select using (public.is_admin());
create policy "usage_minutes: any signed-in user logs" on public.usage_minutes
  for insert with check (auth.role() = 'authenticated');

alter table public.audit_log enable row level security;
create policy "audit_log: admin reads" on public.audit_log
  for select using (public.is_admin());
create policy "audit_log: any signed-in user writes" on public.audit_log
  for insert with check (auth.role() = 'authenticated');

-- ------------------------------------------------------------------ part D: indexes + storage
create index if not exists idx_classes_teacher on public.classes (teacher_id);
create index if not exists idx_classes_student on public.classes (student_id);
create index if not exists idx_attendance_class_date on public.attendance (class_id, date);
create index if not exists idx_attendance_student on public.attendance (student_id);
create index if not exists idx_progress_student on public.lesson_progress (student_id);
create index if not exists idx_reports_student_month on public.progress_reports (student_id, month);
create index if not exists idx_notes_student on public.lesson_notes (student_id, date);
create index if not exists idx_messages_thread on public.messages (thread_id, created_at);
create index if not exists idx_notifications_user on public.notifications (user_id, read, created_at);
create index if not exists idx_usage_month on public.usage_minutes (month);

insert into storage.buckets (id, name, public)
values ('recordings', 'recordings', false),
       ('report-pdfs', 'report-pdfs', false),
       ('attachments', 'attachments', false)
on conflict (id) do nothing;

-- Storage policies: any signed-in user may read/write their own academy's files
-- (row-level rules live in the tables); only the admin deletes recordings.
create policy "storage: authenticated read recordings" on storage.objects
  for select using (bucket_id = 'recordings' and auth.role() = 'authenticated');
create policy "storage: authenticated write recordings" on storage.objects
  for insert with check (bucket_id = 'recordings' and auth.role() = 'authenticated');
create policy "storage: admin deletes recordings" on storage.objects
  for delete using (bucket_id = 'recordings' and public.is_admin());
create policy "storage: authenticated read report-pdfs" on storage.objects
  for select using (bucket_id = 'report-pdfs' and auth.role() = 'authenticated');
create policy "storage: authenticated write report-pdfs" on storage.objects
  for insert with check (bucket_id = 'report-pdfs' and auth.role() = 'authenticated');
create policy "storage: authenticated attachments" on storage.objects
  for select using (bucket_id = 'attachments' and auth.role() = 'authenticated');
create policy "storage: authenticated write attachments" on storage.objects
  for insert with check (bucket_id = 'attachments' and auth.role() = 'authenticated');
