-- QuranHub Portal — 002 demo seed data
-- Apply AFTER 001_schema.sql AND after creating the three Auth users
-- (Supabase Dashboard → Authentication → Add user; see SEED_USERS.md).
-- The seed looks the Auth user ids up BY EMAIL, so no placeholder ids are
-- needed and nothing has to be re-linked afterwards.
-- All demo people are fictional except the owner-admin (nazeerahmad.sbg@gmail.com)
-- and the named teacher Qari Ateeq Ur Rahman (a real QuranHub teacher).
-- Demo passwords are NEVER stored here — set them in the Auth dashboard.

do $$
declare
  v_admin   uuid := (select id from auth.users where email = 'nazeerahmad.sbg@gmail.com');
  v_teacher uuid := (select id from auth.users where email = 'ateeq.demo@quranhub.online');
  v_parent  uuid := (select id from auth.users where email = 'parent.demo@quranhub.online');
  -- Fixed demo ids for rows that are NOT Auth users (students, classes).
  s_rahman  uuid := '00000000-0000-0000-0000-000000000011';
  s_maryam  uuid := '00000000-0000-0000-0000-000000000012';
  c_qaida_a uuid := '00000000-0000-0000-0000-000000000021';
  c_read_a  uuid := '00000000-0000-0000-0000-000000000022';
  c_taj_a   uuid := '00000000-0000-0000-0000-000000000023';
  c_qaida_m uuid := '00000000-0000-0000-0000-000000000024';
  c_hifz_m  uuid := '00000000-0000-0000-0000-000000000025';
begin
  if v_admin is null or v_teacher is null or v_parent is null then
    raise exception 'Create the three Auth users first (Dashboard → Authentication → Add user). See supabase/SEED_USERS.md.';
  end if;

  -- ---------------------------------------------------------- people
  insert into public.profiles (id, role, full_name, email, phone) values
    (v_admin,   'admin',   'Nazeer Ahmad',         'nazeerahmad.sbg@gmail.com', '+92 341 9781283'),
    (v_teacher, 'teacher', 'Qari Ateeq Ur Rahman', 'ateeq.demo@quranhub.online', null),
    (v_parent,  'parent',  'Fatima Ahmed',         'parent.demo@quranhub.online', '+44 7700 900000')
  on conflict (id) do nothing;

  insert into public.teachers (id, subjects, bio, ijazah, active) values
    (v_teacher,
     array['Noorani Qaida', 'Tajweed', 'Hifz'],
     'M.A. Arabic & Islamiyat, Dars-e-Nizami (Tanzeem-ul-Madaris). 10+ years teaching.',
     true, true)
  on conflict (id) do nothing;

  -- ---------------------------------------------------------- children (parent account, two children)
  insert into public.students (id, parent_id, full_name, age, plan) values
    (s_rahman, v_parent, 'A. Rahman',    9, 'starter'),
    (s_maryam, v_parent, 'Maryam Ahmed', 7, 'starter')
  on conflict (id) do nothing;

  -- ---------------------------------------------------------- classes (weekly, UTC)
  insert into public.classes (id, teacher_id, student_id, title, day_of_week, start_time, duration_min, timezone, status) values
    (c_qaida_a, v_teacher, s_rahman, 'Noorani Qaida',  1, '17:00', 30, 'UTC', 'scheduled'),
    (c_read_a,  v_teacher, s_rahman, 'Quran Reading',  3, '17:00', 30, 'UTC', 'scheduled'),
    (c_taj_a,   v_teacher, s_rahman, 'Tajweed',        5, '17:00', 30, 'UTC', 'scheduled'),
    (c_qaida_m, v_teacher, s_maryam, 'Noorani Qaida',  2, '17:30', 30, 'UTC', 'scheduled'),
    (c_hifz_m,  v_teacher, s_maryam, 'Hifz',          4, '17:30', 30, 'UTC', 'scheduled')
  on conflict (id) do nothing;

  insert into public.enrollments (student_id, class_id, active)
  select student_id, id, true from public.classes
  where id in (c_qaida_a, c_read_a, c_taj_a, c_qaida_m, c_hifz_m)
  on conflict (student_id, class_id) do nothing;

  -- ---------------------------------------------------------- attendance — November 2026
  -- A. Rahman: 8 of 8 (Mon/Wed/Fri). Maryam: 4 of 5 (absent Thu 5 Nov).
  insert into public.attendance (class_id, student_id, date, status, minutes_attended, marked_by) values
    (c_qaida_a, s_rahman, '2026-11-02', 'present', 30, v_teacher),
    (c_qaida_a, s_rahman, '2026-11-09', 'present', 30, v_teacher),
    (c_qaida_a, s_rahman, '2026-11-16', 'present', 30, v_teacher),
    (c_read_a,  s_rahman, '2026-11-04', 'present', 30, v_teacher),
    (c_read_a,  s_rahman, '2026-11-11', 'present', 30, v_teacher),
    (c_read_a,  s_rahman, '2026-11-18', 'present', 30, v_teacher),
    (c_taj_a,   s_rahman, '2026-11-06', 'present', 30, v_teacher),
    (c_taj_a,   s_rahman, '2026-11-13', 'present', 30, v_teacher),
    (c_qaida_m, s_maryam, '2026-11-03', 'present', 30, v_teacher),
    (c_qaida_m, s_maryam, '2026-11-10', 'present', 30, v_teacher),
    (c_qaida_m, s_maryam, '2026-11-17', 'present', 30, v_teacher),
    (c_hifz_m,  s_maryam, '2026-11-05', 'absent',   0, v_teacher),
    (c_hifz_m,  s_maryam, '2026-11-12', 'present', 30, v_teacher)
  on conflict (class_id, student_id, date) do nothing;

  -- ---------------------------------------------------------- lesson progress
  insert into public.lesson_progress (student_id, subject, current_lesson, current_page, memorisation, updated_by) values
    (s_rahman, 'Noorani Qaida',  'Lesson 3', null, null,                      v_teacher),
    (s_rahman, 'Quran Reading',  null,       45,   null,                      v_teacher),
    (s_rahman, 'Memorisation',   null,       null, 'Surah Al-Ikhlas, 4 lines', v_teacher),
    (s_maryam, 'Noorani Qaida',  'Lesson 2', null, null,                      v_teacher),
    (s_maryam, 'Memorisation',   null,       null, 'Surah An-Nas, 3 lines',   v_teacher)
  on conflict (student_id, subject) do nothing;

  -- ---------------------------------------------------------- lesson notes
  insert into public.lesson_notes (class_id, student_id, teacher_id, date, summary, homework, teacher_note) values
    (c_qaida_a, s_rahman, v_teacher, '2026-11-16',
     'Revised Noorani Qaida Lesson 3 — Madd rules and practice reading.',
     'Practise Lesson 3 for 10 minutes every day.',
     'Reading is getting fluent. Keep the daily 10 minutes.'),
    (c_read_a, s_rahman, v_teacher, '2026-11-18',
     'Quran Reading — reached page 45, revised pages 40–45.',
     'Read pages 42–45 aloud twice.',
     null);

  -- ---------------------------------------------------------- monthly report (draft, v4 format)
  insert into public.progress_reports (student_id, teacher_id, month, month_label, progress_lines, attended, total, note, status) values
    (s_rahman, v_teacher, '2026-11', 'November 2026',
     '[{"label":"Noorani Qaida","from":"Lesson 1","to":"Lesson 3"},
       {"label":"Quran Reading","from":"page 35","to":"page 45"},
       {"label":"Memorisation","from":"Surah Al-Ikhlas","to":"4 lines"}]'::jsonb,
     8, 8,
     'A short monthly update for parents — more detail any time on WhatsApp.',
     'draft');

  -- ---------------------------------------------------------- missed-class notification (demo)
  insert into public.notifications (user_id, kind, title, body, link) values
    (v_admin, 'missed_class',
     'Class missed — Maryam Ahmed',
     'Maryam Ahmed was absent from Hifz on Thu 5 Nov 2026. No attendance was marked as present.',
     '/live');

  -- ---------------------------------------------------------- usage (demo: 240 of 10,000 free minutes)
  insert into public.usage_minutes (month, class_id, minutes, kind) values
    ('2026-11', c_qaida_a, 60, 'class'),
    ('2026-11', c_read_a,  60, 'class'),
    ('2026-11', c_taj_a,   60, 'class'),
    ('2026-11', c_qaida_m, 60, 'class');

  insert into public.audit_log (actor_id, action, details) values
    (v_admin, 'seed_demo_data',
     '{"note": "Demo data: 1 admin, 1 teacher, 1 parent with 2 children, 5 classes, attendance, progress, 1 draft report."}'::jsonb);
end $$;
