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
