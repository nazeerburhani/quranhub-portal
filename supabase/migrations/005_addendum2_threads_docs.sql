-- QuranHub Portal — 005 addendum 2 (part 2): class threads, class
-- documents, classes.added_by.
-- Apply in the Supabase SQL editor AFTER 001/002/003/004.
-- Validated on local Postgres 16 (with auth/storage stubs — same method
-- as 001/004: see the addendum-2 build report).
--
-- threads.class_id + type 'class': the class-thread persistence bug
-- (P0 #1). The in-lesson chat used thread id "class-<uuid>" — a plain
-- string, not a uuid — so every history load and every persist call
-- failed ("invalid input syntax for type uuid" / "Thread not found")
-- and class chat was live-only. Now a class has ONE real thread row
-- (type 'class', class_id = the class), found-or-created by
-- src/lib/class-threads.ts; the client keeps sending "class-<uuid>"
-- and the API resolves it to the real thread id.
-- classes.added_by: who created the class (admin or a teacher) — the
-- admin Classes page shows an "Added by" column (P0 #2).
-- class_documents: files shared as a document tab in the classroom
-- (P2 #15) — a teacher uploads a PDF/image, the class opens it in a
-- viewer with the Annotate overlay. Files live in the `attachments`
-- Storage bucket; this table holds the metadata only.

-- ------------------------------------------------------------------ threads
alter table public.threads
  add column if not exists class_id uuid references public.classes (id) on delete cascade on update cascade;

-- Extend the type check to include 'class' threads.
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'threads_type_check' and conrelid = 'public.threads'::regclass
  ) then
    alter table public.threads drop constraint threads_type_check;
  end if;
end $$;
alter table public.threads
  add constraint threads_type_check check (type in ('direct', 'staff', 'class'));

-- One thread per class at most.
create unique index if not exists idx_threads_class_unique
  on public.threads (class_id) where type = 'class';
create index if not exists idx_threads_class on public.threads (class_id);

-- ------------------------------------------------------------------ classes
alter table public.classes
  add column if not exists added_by uuid references public.profiles (id) on delete set null on update cascade;
create index if not exists idx_classes_added_by on public.classes (added_by);

-- ------------------------------------------------------------------ class_documents
create table if not exists public.class_documents (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade on update cascade,
  name text not null,
  storage_path text not null, -- path inside the `attachments` Storage bucket
  mime_type text,
  size_bytes int,
  uploaded_by uuid references public.profiles (id) on delete set null on update cascade,
  created_at timestamptz not null default now()
);

alter table public.class_documents enable row level security;
drop policy if exists "class_documents: read scoped" on public.class_documents;
create policy "class_documents: read scoped" on public.class_documents for select using (
  public.is_admin()
  or exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = auth.uid())
  or exists (select 1 from public.classes c join public.students s on s.id = c.student_id
             where c.id = class_id and s.parent_id = auth.uid())
);
drop policy if exists "class_documents: teacher of class or admin writes" on public.class_documents;
create policy "class_documents: teacher of class or admin writes" on public.class_documents
  for all using (
    public.is_admin()
    or exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = auth.uid())
  );

create index if not exists idx_class_documents_class on public.class_documents (class_id, created_at desc);

-- ------------------------------------------------------------------ change_requests
-- Parent change requests (P1 #13): a parent asks for a change to a class
-- (time, day, teacher, pause, other); the admin answers it with a status
-- and a note. No email is sent — the parent sees the answer on the
-- Requests page; the admin sees all requests on /admin/change-requests.
create table if not exists public.change_requests (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references public.profiles (id) on delete cascade on update cascade,
  student_id uuid references public.students (id) on delete set null on update cascade,
  class_id uuid references public.classes (id) on delete set null on update cascade,
  kind text not null check (kind in ('time', 'day', 'teacher', 'pause', 'other')),
  message text not null,
  status text not null default 'open' check (status in ('open', 'done', 'declined')),
  admin_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.change_requests enable row level security;
drop policy if exists "change_requests: parents read own" on public.change_requests;
create policy "change_requests: parents read own" on public.change_requests for select using (
  auth.uid() = parent_id or public.is_admin()
);
drop policy if exists "change_requests: parents create own" on public.change_requests;
create policy "change_requests: parents create own" on public.change_requests
  for insert with check (auth.uid() = parent_id);
drop policy if exists "change_requests: admin writes" on public.change_requests;
create policy "change_requests: admin writes" on public.change_requests for all using (
  public.is_admin()
);

create index if not exists idx_change_requests_parent on public.change_requests (parent_id, created_at desc);
create index if not exists idx_change_requests_status on public.change_requests (status, created_at desc);
