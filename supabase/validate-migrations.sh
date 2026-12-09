#!/bin/bash
# Validate the portal migration chain 001 -> 006 on local Postgres 16.
# Supabase-only objects are stubbed: schema `auth` with a minimal
# `auth.users` table + `auth.uid()`. Storage buckets are NOT created
# locally (the migrations only reference Storage via the app, not SQL).
set -euo pipefail
DB=portal_validate
MIG=~/workspace/quranhub-portal/supabase/migrations
# postgres (the OS user) cannot read /home/hatch — stage world-readable copies.
STAGE=/tmp/portal-migrations-validate
rm -rf "$STAGE"; mkdir -p "$STAGE"
cp "$MIG"/00*.sql "$STAGE/"
chmod 755 "$STAGE"; chmod 644 "$STAGE"/*.sql
MIG="$STAGE"
PSQL="sudo -n -u postgres psql"

$PSQL -c "drop database if exists $DB;" -c "create database $DB;" >/dev/null
run() { $PSQL -d "$DB" -v ON_ERROR_STOP=1 -f "$1"; }

# --- auth + storage stubs (Supabase provides these in production) ---
$PSQL -d "$DB" -v ON_ERROR_STOP=1 <<'SQL'
create schema auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text
);
create or replace function auth.uid() returns uuid
language sql stable as $$ select null::uuid $$;
create or replace function auth.role() returns text
language sql stable as $$ select 'authenticated'::text $$;
create schema storage;
create table storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text,
  name text,
  owner uuid
);
SQL

# Seed the three Auth users 002 expects.
$PSQL -d "$DB" -c "insert into auth.users (id, email) values
  ('1b4cb757-605f-48f2-a19f-0c5aa0492599', 'nazeerahmad.sbg@gmail.com'),
  ('9f30d83f-7f17-4f80-930f-67c51da2b6d2', 'ateeq.demo@quranhub.online'),
  ('6acf9046-c9e0-422e-b1b8-c03c4aa3d352', 'parent.demo@quranhub.online');"

for f in 001_schema.sql 002_seed.sql 003_addendum.sql 004_addendum2.sql 005_addendum2_threads_docs.sql 006_unlimited.sql; do
  echo "=== $f ==="
  run "$MIG/$f" > /tmp/mig-$f.log 2>&1 && echo "OK $f" || { echo "FAIL $f"; tail -20 /tmp/mig-$f.log; exit 1; }
done

echo "=== idempotency: re-run 004, 005, 006 (001/003 are one-time files — their policies are not drop-first; both were already applied live once) ==="
for f in 004_addendum2.sql 005_addendum2_threads_docs.sql 006_unlimited.sql; do
  run "$MIG/$f" > /tmp/mig2-$f.log 2>&1 && echo "OK re-run $f" || { echo "FAIL re-run $f"; tail -20 /tmp/mig2-$f.log; exit 1; }
done

echo "=== object checks ==="
$PSQL -d "$DB" -t -c "
select 'tables: ' || count(*) from information_schema.tables where table_schema='public';
select 'change_requests cols: ' || count(*) from information_schema.columns where table_name='change_requests';
select 'poll_results: ' || count(*) from public.poll_results;
select 'class_documents: ' || count(*) from public.class_documents;
select 'threads.class_id exists: ' || count(*) from information_schema.columns where table_name='threads' and column_name='class_id';
select 'students.added_by exists: ' || count(*) from information_schema.columns where table_name='students' and column_name='added_by';
select 'classes.added_by exists: ' || count(*) from information_schema.columns where table_name='classes' and column_name='added_by';
select 'students.archived exists: ' || count(*) from information_schema.columns where table_name='students' and column_name='archived';
select 'classes.class_date exists: ' || count(*) from information_schema.columns where table_name='classes' and column_name='class_date';
select 'classes.recurring exists: ' || count(*) from information_schema.columns where table_name='classes' and column_name='recurring';
select 'classes.video_provider exists: ' || count(*) from information_schema.columns where table_name='classes' and column_name='video_provider';
select 'classes.meet_link exists: ' || count(*) from information_schema.columns where table_name='classes' and column_name='meet_link';
select 'classes.meet_event_id exists: ' || count(*) from information_schema.columns where table_name='classes' and column_name='meet_event_id';
select 'profiles: ' || count(*) || ' students: ' || (select count(*) from public.students) || ' classes: ' || (select count(*) from public.classes) from public.profiles;
"
echo "ALL MIGRATIONS OK"
