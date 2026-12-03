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
