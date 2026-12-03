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
