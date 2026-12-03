-- =============================================================================
-- Growtech Nurseries — complete schema, ready for the Supabase SQL editor.
--
-- This is supabase/migrations/*.sql concatenated in order, nothing more:
--   0001_schema.sql  tables, constraints, indexes
--   0002_functions_triggers.sql  triggers, audit trail, RLS helpers
--   0003_rls.sql  row level security policies
--   0004_admin_summary.sql  the admin dashboard's summary function
--   0005_fixes.sql  role-guard fix, username normalisation, immutable usernames
--
-- Paste the whole file into Supabase → SQL Editor → New query → Run, on a fresh
-- project, once. It is not idempotent for policies: re-running it errors on the
-- second pass, which is your signal that the schema is already there.
--
-- Regenerate after changing any migration:
--   python3 scripts/build_all_sql.py
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 0001_schema.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- Growtech Nurseries — 0001 core schema
-- Target: Supabase / Postgres 15+
-- Legacy mapping: users.username -> profiles.username (auth.users owns identity),
--                 records.name     -> records.customer_name,
--                 dateTaken        -> date_taken, traysTaken -> trays_taken,
--                 dateReturned     -> date_returned, traysDamaged -> trays_damaged,
--                 createdBy        -> created_by + created_by_username.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- profiles: public mirror of auth.users, holds the nursery username + role.
-- -----------------------------------------------------------------------------
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  username    text not null unique,
  role        text not null default 'staff' check (role in ('admin', 'staff')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  -- usernames are stored lower-case so the unique constraint is case-insensitive
  constraint profiles_username_lowercase check (username = lower(username)),
  constraint profiles_username_format    check (username ~ '^[a-z0-9._-]{3,32}$')
);

comment on table public.profiles is
  'Nursery users. One row per auth.users row, created by the on_auth_user_created trigger.';

-- -----------------------------------------------------------------------------
-- records: one tray loan/return per row.
-- -----------------------------------------------------------------------------
create table if not exists public.records (
  id                  bigint generated always as identity primary key,
  customer_name       text        not null check (length(btrim(customer_name)) > 0),
  phone               text        not null check (length(btrim(phone)) > 0),
  variety             text        not null check (length(btrim(variety)) > 0),
  location            text,
  date_taken          date        not null default current_date,
  trays_taken         integer     not null check (trays_taken > 0),
  date_returned       date,
  trays_damaged       integer     not null default 0 check (trays_damaged >= 0),
  created_by          uuid        references public.profiles (id) on delete set null,
  created_by_username text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  -- damaged trays can never exceed the trays that were taken
  constraint records_damaged_within_taken check (trays_damaged <= trays_taken),
  -- a return cannot happen before the trays left the nursery
  constraint records_return_after_taken   check (date_returned is null or date_returned >= date_taken)
);

comment on table public.records is
  'Seedling tray loans. Pending return = date_returned is null.';

create index if not exists records_created_at_idx      on public.records (created_at desc);
create index if not exists records_pending_idx         on public.records (date_taken) where date_returned is null;
create index if not exists records_created_by_idx      on public.records (created_by);
create index if not exists records_customer_name_idx   on public.records (lower(customer_name));

-- -----------------------------------------------------------------------------
-- audit_log: append-only history written by trigger on records.
-- record_id is deliberately NOT a foreign key: the history must survive deletes.
-- -----------------------------------------------------------------------------
create table if not exists public.audit_log (
  id                  bigint generated always as identity primary key,
  record_id           bigint      not null,
  action              text        not null check (action in ('insert', 'update', 'delete')),
  changed_by          uuid,
  changed_by_username text,
  old_data            jsonb,
  new_data            jsonb,
  changed_at          timestamptz not null default now()
);

comment on table public.audit_log is
  'Append-only audit trail. Written only by public.records_audit_trigger().';

create index if not exists audit_log_record_id_idx  on public.audit_log (record_id);
create index if not exists audit_log_changed_at_idx on public.audit_log (changed_at desc);

commit;

-- ---------------------------------------------------------------------------
-- 0002_functions_triggers.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- Growtech Nurseries — 0002 functions & triggers
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- is_admin(): SECURITY DEFINER so RLS policies can read profiles without
-- recursing into records/profiles policies. STABLE + fixed search_path.
-- -----------------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role = 'admin'
  );
$$;

revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated, service_role;

comment on function public.is_admin() is
  'True when the caller has a profiles row with role = admin.';

-- -----------------------------------------------------------------------------
-- updated_at maintenance
-- -----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists records_set_updated_at on public.records;
create trigger records_set_updated_at
  before update on public.records
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- auth.users -> profiles
-- Always creates a 'staff' profile. Role escalation is intentionally NOT read
-- from raw_user_meta_data: a self-service signup could otherwise claim admin.
-- The admin-users Edge Function promotes a freshly created user afterwards.
-- -----------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_base     text;
  v_username text;
  v_suffix   int := 0;
begin
  v_base := coalesce(
              nullif(btrim(new.raw_user_meta_data ->> 'username'), ''),
              split_part(coalesce(new.email, ''), '@', 1)
            );
  v_base := lower(regexp_replace(v_base, '[^a-z0-9._-]', '', 'g'));
  if length(v_base) < 3 then
    v_base := 'user' || substring(replace(new.id::text, '-', '') from 1 for 6);
  end if;

  v_username := left(v_base, 32);
  while exists (select 1 from public.profiles where username = v_username) loop
    v_suffix   := v_suffix + 1;
    v_username := left(v_base, 30) || v_suffix::text;
  end loop;

  insert into public.profiles (id, username, role)
  values (new.id, v_username, 'staff')
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- -----------------------------------------------------------------------------
-- profiles: nobody but service_role may change a role (belt & braces with the
-- column-level grant in 0003_rls.sql).
-- -----------------------------------------------------------------------------
create or replace function public.guard_profile_role()
returns trigger
language plpgsql
as $$
begin
  if new.role is distinct from old.role
     and coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
  then
    raise exception 'Only an administrator can change a user role'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_guard_role on public.profiles;
create trigger profiles_guard_role
  before update on public.profiles
  for each row execute function public.guard_profile_role();

-- -----------------------------------------------------------------------------
-- records fill-in: stamp the author from the JWT, never trust the client.
-- -----------------------------------------------------------------------------
create or replace function public.fill_record_author()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_username text;
begin
  if auth.uid() is not null then
    new.created_by := auth.uid();
    select p.username into v_username from public.profiles p where p.id = auth.uid();
    new.created_by_username := coalesce(v_username, new.created_by_username);
  end if;
  return new;
end;
$$;

drop trigger if exists records_fill_author on public.records;
create trigger records_fill_author
  before insert on public.records
  for each row execute function public.fill_record_author();

-- -----------------------------------------------------------------------------
-- records -> audit_log: real append-only history (insert / update / delete).
-- -----------------------------------------------------------------------------
create or replace function public.records_audit_trigger()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid       uuid := auth.uid();
  v_username  text;
  v_actor     text;
  v_record_id bigint;
  v_old       jsonb;
  v_new       jsonb;
begin
  -- OLD is unassigned in an INSERT trigger and NEW in a DELETE trigger, so
  -- every reference is guarded by TG_OP (a plain COALESCE(new.id, old.id)
  -- would raise "record is not assigned yet").
  if tg_op = 'DELETE' then
    v_record_id := old.id;
    v_old := to_jsonb(old);
  elsif tg_op = 'UPDATE' then
    v_record_id := new.id;
    v_old := to_jsonb(old);
    v_new := to_jsonb(new);
  else
    v_record_id := new.id;
    v_new := to_jsonb(new);
  end if;

  if v_uid is not null then
    select p.username into v_username from public.profiles p where p.id = v_uid;
  end if;

  -- fall back to the database role for service-role / migration writes
  v_actor := coalesce(
               v_username,
               nullif(current_setting('request.jwt.claim.role', true), ''),
               current_user
             );

  insert into public.audit_log (
    record_id, action, changed_by, changed_by_username, old_data, new_data
  )
  values (
    v_record_id,
    lower(tg_op),
    v_uid,
    v_actor,
    v_old,
    v_new
  );

  return null;  -- AFTER trigger
end;
$$;

drop trigger if exists records_audit on public.records;
create trigger records_audit
  after insert or update or delete on public.records
  for each row execute function public.records_audit_trigger();

-- -----------------------------------------------------------------------------
-- Lockout protection: refuse to delete or demote the final admin.
-- -----------------------------------------------------------------------------
-- Two separate functions: a BEFORE DELETE trigger must not touch NEW.
create or replace function public.protect_last_admin_on_delete()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if old.role = 'admin'
     and (select count(*) from public.profiles where role = 'admin') <= 1
  then
    raise exception 'Cannot remove the last administrator'
      using errcode = '42501';
  end if;
  return old;
end;
$$;

create or replace function public.protect_last_admin_on_update()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if old.role = 'admin'
     and new.role <> 'admin'
     and (select count(*) from public.profiles where role = 'admin') <= 1
  then
    raise exception 'Cannot remove the last administrator'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_protect_last_admin_delete on public.profiles;
create trigger profiles_protect_last_admin_delete
  before delete on public.profiles
  for each row execute function public.protect_last_admin_on_delete();

drop trigger if exists profiles_protect_last_admin_update on public.profiles;
create trigger profiles_protect_last_admin_update
  before update on public.profiles
  for each row execute function public.protect_last_admin_on_update();

commit;

-- ---------------------------------------------------------------------------
-- 0003_rls.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- Growtech Nurseries — 0003 Row Level Security
--
-- Rules being enforced here:
--   records   : any signed-in user may SELECT + INSERT.
--               ONLY admins may UPDATE or DELETE (fixes the legacy API flaw
--               where staff could edit/delete through /api/records).
--   profiles  : a user reads their own row; admins read every row.
--               A user may not change their own role — enforced twice, by the
--               column grant below and by guard_profile_role() in 0002.
--   audit_log : admins only, read only. Rows are written by a trigger.
-- =============================================================================

begin;

alter table public.profiles  enable row level security;
alter table public.records   enable row level security;
alter table public.audit_log enable row level security;

-- Nobody gets in without a JWT. (anon keeps no table privileges at all.)
revoke all on public.profiles  from anon, authenticated;
revoke all on public.records   from anon, authenticated;
revoke all on public.audit_log from anon, authenticated;

-- -----------------------------------------------------------------------------
-- profiles
-- -----------------------------------------------------------------------------
grant select on public.profiles to authenticated;
-- Only the username column is writable by end users; `role` is not in this
-- grant, so PATCH /rest/v1/profiles {role:'admin'} fails at the privilege layer.
grant update (username) on public.profiles to authenticated;

drop policy if exists profiles_select_self_or_admin on public.profiles;
create policy profiles_select_self_or_admin
  on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());

drop policy if exists profiles_update_own_username on public.profiles;
create policy profiles_update_own_username
  on public.profiles for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- -----------------------------------------------------------------------------
-- records
-- -----------------------------------------------------------------------------
grant select, insert, update, delete on public.records to authenticated;

drop policy if exists records_select_authenticated on public.records;
create policy records_select_authenticated
  on public.records for select to authenticated
  using (true);

drop policy if exists records_insert_authenticated on public.records;
create policy records_insert_authenticated
  on public.records for insert to authenticated
  with check (created_by = auth.uid());

drop policy if exists records_update_admin on public.records;
create policy records_update_admin
  on public.records for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists records_delete_admin on public.records;
create policy records_delete_admin
  on public.records for delete to authenticated
  using (public.is_admin());

-- -----------------------------------------------------------------------------
-- audit_log — read-only for admins; no INSERT/UPDATE/DELETE policy exists, so
-- only the SECURITY DEFINER trigger (table owner) can append.
-- -----------------------------------------------------------------------------
grant select on public.audit_log to authenticated;

drop policy if exists audit_log_admin_select on public.audit_log;
create policy audit_log_admin_select
  on public.audit_log for select to authenticated
  using (public.is_admin());

commit;

-- ---------------------------------------------------------------------------
-- 0004_admin_summary.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- Growtech Nurseries — 0004 admin summary RPC
--
-- One row of counters for the admin dashboard. SECURITY DEFINER so the counts
-- are computed in a single round trip, with an explicit admin-only guard.
--
-- Unit convention (the legacy dashboard mixed trays and records in one row):
--   *_records counters count ROWS
--   trays_*   counters count TRAYS
-- The UI labels each card with its unit.
-- =============================================================================

begin;

create or replace function public.admin_summary(overdue_after_days integer default 14)
returns table (
  user_count        integer,
  admin_count       integer,
  staff_count       integer,
  record_count      integer,
  pending_returns   integer,   -- records with date_returned is null
  returned_records  integer,   -- records with date_returned not null
  overdue_returns   integer,   -- pending records older than overdue_after_days
  trays_out         integer,   -- trays still out: sum(trays_taken - trays_damaged) of pending rows
  trays_damaged     integer,   -- sum(trays_damaged) across all rows
  trays_taken_total integer    -- sum(trays_taken) across all rows
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_admin() then
    raise exception 'admin_summary is restricted to administrators'
      using errcode = '42501';
  end if;

  return query
  select
    (select count(*)::integer from public.profiles),
    (select count(*)::integer from public.profiles where role = 'admin'),
    (select count(*)::integer from public.profiles where role = 'staff'),
    (select count(*)::integer from public.records),
    (select count(*)::integer from public.records where date_returned is null),
    (select count(*)::integer from public.records where date_returned is not null),
    (select count(*)::integer from public.records
      where date_returned is null
        and date_taken < current_date - make_interval(days => overdue_after_days)),
    (select coalesce(sum(trays_taken - trays_damaged), 0)::integer from public.records
      where date_returned is null),
    (select coalesce(sum(trays_damaged), 0)::integer from public.records),
    (select coalesce(sum(trays_taken), 0)::integer from public.records);
end;
$$;

revoke all on function public.admin_summary(integer) from public, anon;
grant execute on function public.admin_summary(integer) to authenticated, service_role;

comment on function public.admin_summary(integer) is
  'Admin-only dashboard counters. Trays vs records are reported separately.';

commit;

-- ---------------------------------------------------------------------------
-- 0005_fixes.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- Growtech Nurseries — 0005 fixes
--
-- Safe to run on a project that already has 0001-0004 applied (every statement
-- is CREATE OR REPLACE / IF EXISTS), and it is part of all-in-one.sql for new
-- projects.
--
--   1. guard_profile_role(): stop depending on the legacy GUC
--      request.jwt.claim.role. Newer PostgREST/Supabase builds only set the
--      JSON request.jwt.claims, so the old check could not see "service_role"
--      and blocked the admin-users function (and scripts/create_accounts.py)
--      from promoting anyone. It now also trusts the database role itself,
--      which is what PostgREST switches to for the service_role key and what
--      the SQL editor runs as.
--   2. handle_new_user(): lower-case BEFORE stripping characters. The old order
--      deleted capital letters instead of lower-casing them ("John" -> "ohn").
--   3. profiles.username: end users could rename themselves, but login maps
--      username -> <username>@<domain>, so a rename locked them out. Usernames
--      are now immutable for end users; only service_role can change one.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. role guard
-- -----------------------------------------------------------------------------
create or replace function public.guard_profile_role()
returns trigger
language plpgsql
as $$
declare
  v_claims jsonb := coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
  v_jwt_role text := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    v_claims ->> 'role',
    ''
  );
begin
  if new.role is distinct from old.role
     and v_jwt_role <> 'service_role'
     and current_user not in ('service_role', 'postgres', 'supabase_admin')
  then
    raise exception 'Only an administrator can change a user role'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. username normalisation
-- -----------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_base     text;
  v_username text;
  v_suffix   int := 0;
begin
  v_base := coalesce(
              nullif(btrim(new.raw_user_meta_data ->> 'username'), ''),
              split_part(coalesce(new.email, ''), '@', 1)
            );
  v_base := regexp_replace(lower(v_base), '[^a-z0-9._-]', '', 'g');
  if length(v_base) < 3 then
    v_base := 'user' || substring(replace(new.id::text, '-', '') from 1 for 6);
  end if;

  v_username := left(v_base, 32);
  while exists (select 1 from public.profiles where username = v_username) loop
    v_suffix   := v_suffix + 1;
    v_username := left(v_base, 30) || v_suffix::text;
  end loop;

  insert into public.profiles (id, username, role)
  values (new.id, v_username, 'staff')
  on conflict (id) do nothing;

  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. usernames are immutable for end users
-- -----------------------------------------------------------------------------
drop policy if exists profiles_update_own_username on public.profiles;
revoke update (username) on public.profiles from authenticated;

commit;
