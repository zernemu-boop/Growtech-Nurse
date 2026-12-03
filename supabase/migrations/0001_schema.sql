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
