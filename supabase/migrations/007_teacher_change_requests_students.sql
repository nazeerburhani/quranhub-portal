-- 007: teacher RLS for change_requests + students UPDATE
--
-- Session 1 (Option A static export) converted the teacher change-requests page
-- and the teacher student-detail page to direct browser Supabase queries, but
-- the old API routes ran with the service-role key and bypassed RLS, so no
-- teacher policies existed for these two cases. Until this migration is
-- applied in the Supabase dashboard (SQL editor), Supabase denies them and
-- the teacher sees "Could not load requests" / "Could not save details".
--
-- Scope mirrors the old routes exactly (see src/app/(portal)/teacher/
-- change-requests/page.tsx and teacher/students/detail/page.tsx):
--   * a teacher's students = students with a class taught by them, or
--     students they added themselves (students.added_by), excluding archived
--     (the app filters archived client-side; RLS only gates access).
--   * teachers answer change requests for their own classes/students, but
--     NEVER "change the teacher" requests (kind = 'teacher') — those stay
--     admin-only, as the old route enforced.
--
-- DO NOT APPLY via CLI here: applying needs the owner's Supabase login.
-- Apply in Supabase Dashboard -> SQL Editor, then verify with a teacher login.

-- ---------------------------------------------------------------- change_requests
drop policy if exists "change_requests: teacher reads own classes/students"
  on public.change_requests;
create policy "change_requests: teacher reads own classes/students"
  on public.change_requests for select using (
    exists (
      select 1 from public.classes c
      where c.id = change_requests.class_id
        and c.teacher_id = auth.uid()
    )
    or (
      change_requests.student_id is not null
      and (
        public.is_teacher_of(change_requests.student_id)
        or exists (
          select 1 from public.students s
          where s.id = change_requests.student_id
            and s.added_by = auth.uid()
        )
      )
    )
  );

drop policy if exists "change_requests: teacher answers own (not teacher-change)"
  on public.change_requests;
create policy "change_requests: teacher answers own (not teacher-change)"
  on public.change_requests for update using (
    change_requests.kind <> 'teacher'
    and (
      exists (
        select 1 from public.classes c
        where c.id = change_requests.class_id
          and c.teacher_id = auth.uid()
      )
      or (
        change_requests.student_id is not null
        and (
          public.is_teacher_of(change_requests.student_id)
          or exists (
            select 1 from public.students s
            where s.id = change_requests.student_id
              and s.added_by = auth.uid()
          )
        )
      )
    )
  );

-- ---------------------------------------------------------------- students
drop policy if exists "students: teacher may update own students"
  on public.students;
create policy "students: teacher may update own students"
  on public.students for update using (
    public.is_teacher_of(id)
    or added_by = auth.uid()
  );

-- Sanity checks (run after applying; all three must return 0 rows denied
-- for a teacher acting on their own student/request):
--   select * from public.change_requests where ... ;  -- as the teacher role
--   update public.students set full_name = full_name where id = '<own student>';
