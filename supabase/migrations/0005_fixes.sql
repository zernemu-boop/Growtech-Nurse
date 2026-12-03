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
