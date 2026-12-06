-- Bharosa Hisaab: database schema, Stage 2 (customers and opening balances)
-- Run once in Supabase: SQL Editor -> New query -> paste this file -> Run.
-- Safe design rules:
--   * every row carries business_id; row-level security keeps each business's data separate
--   * owner and munshi can add; only the owner can edit or delete (soft delete)
--   * every add/edit/delete is written to audit_log, which nobody can change

create extension if not exists pgcrypto;

-- ---------- Tables ----------

create table public.businesses (
  id          uuid primary key default gen_random_uuid(),
  name_en     text not null,
  name_ur     text,
  address_en  text,
  address_ur  text,
  created_at  timestamptz not null default now()
);

create table public.members (
  business_id  uuid not null references public.businesses(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  role         text not null check (role in ('owner','munshi')),
  display_name text not null,
  created_at   timestamptz not null default now(),
  primary key (business_id, user_id)
);

create table public.customers (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  name_en     text,
  name_ur     text,
  phone       text,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  created_by  uuid not null default auth.uid(),
  constraint customers_has_name check (coalesce(nullif(trim(name_en),''), nullif(trim(name_ur),'')) is not null),
  unique (id, business_id)
);

create table public.items (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  name_en     text,
  name_ur     text,
  unit        text not null default 'peti' check (unit in ('peti','bori','dozen','kg','other')),
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  created_by  uuid not null default auth.uid(),
  constraint items_has_name check (coalesce(nullif(trim(name_en),''), nullif(trim(name_ur),'')) is not null)
);

-- Ledger: opening balances now; sales and payments are added in Stage 3.
-- Effect on a customer's balance: opening +amount; sale +(amount - cash_paid); payment -amount.
create table public.ledger_entries (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  customer_id uuid not null,
  entry_date  date not null default ((now() at time zone 'Asia/Karachi')::date),
  kind        text not null check (kind in ('opening','sale','payment')),
  amount      numeric(14,2) not null check (amount >= 0),
  cash_paid   numeric(14,2) not null default 0 check (cash_paid >= 0),
  method      text check (method in ('cash','bank','jazzcash','easypaisa')),
  note        text,
  deleted     boolean not null default false,
  created_at  timestamptz not null default now(),
  created_by  uuid not null default auth.uid(),
  foreign key (customer_id, business_id) references public.customers(id, business_id),
  constraint cash_not_above_total check (cash_paid <= amount),
  unique (id, business_id)
);
-- One live opening balance per customer
create unique index one_opening_per_customer on public.ledger_entries(customer_id)
  where kind = 'opening' and not deleted;
create index ledger_customer_idx on public.ledger_entries(customer_id, entry_date);

-- Mistakes flagged by the munshi for the owner to correct
create table public.flags (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  entry_id    uuid not null,
  note        text,
  created_at  timestamptz not null default now(),
  created_by  uuid not null default auth.uid(),
  resolved_at timestamptz,
  resolved_by uuid,
  foreign key (entry_id, business_id) references public.ledger_entries(id, business_id)
);

-- Change log: written only by triggers, never changed
create table public.audit_log (
  id          bigint generated always as identity primary key,
  business_id uuid,
  table_name  text not null,
  row_id      text,
  action      text not null,
  old_data    jsonb,
  new_data    jsonb,
  changed_by  uuid,
  changed_at  timestamptz not null default now()
);
create index audit_business_idx on public.audit_log(business_id, changed_at desc);

-- ---------- Helper functions ----------

create or replace function public.is_member(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members m where m.business_id = b and m.user_id = auth.uid());
$$;

create or replace function public.is_owner(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members m where m.business_id = b and m.user_id = auth.uid() and m.role = 'owner');
$$;

-- ---------- Change log triggers ----------

create or replace function public.write_audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  o jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  n jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
  r jsonb := coalesce(n, o);
begin
  insert into public.audit_log(business_id, table_name, row_id, action, old_data, new_data, changed_by)
  values ((r->>'business_id')::uuid, tg_table_name, coalesce(r->>'id', r->>'user_id'), tg_op, o, n, auth.uid());
  return coalesce(new, old);
end $$;

create trigger audit_customers after insert or update or delete on public.customers for each row execute function public.write_audit();
create trigger audit_items     after insert or update or delete on public.items     for each row execute function public.write_audit();
create trigger audit_ledger    after insert or update or delete on public.ledger_entries for each row execute function public.write_audit();
create trigger audit_flags     after insert or update or delete on public.flags     for each row execute function public.write_audit();
create trigger audit_members   after insert or update or delete on public.members   for each row execute function public.write_audit();

create or replace function public.block_change() returns trigger
language plpgsql as $$
begin
  raise exception 'The change log cannot be edited or deleted';
end $$;
create trigger audit_log_locked before update or delete on public.audit_log for each row execute function public.block_change();

-- Edits by the owner must keep the row in its business and keep who created it
create or replace function public.keep_identity() returns trigger
language plpgsql as $$
begin
  if new.business_id <> old.business_id or new.created_by <> old.created_by or new.created_at <> old.created_at then
    raise exception 'business, creator and creation time cannot be changed';
  end if;
  return new;
end $$;
create trigger keep_identity_customers before update on public.customers for each row execute function public.keep_identity();
create trigger keep_identity_items     before update on public.items     for each row execute function public.keep_identity();
create trigger keep_identity_ledger    before update on public.ledger_entries for each row execute function public.keep_identity();
create trigger keep_identity_flags     before update on public.flags     for each row execute function public.keep_identity();

-- ---------- Balances view (follows the caller's access rules) ----------

create view public.customer_balances with (security_invoker = on) as
select c.id as customer_id, c.business_id, c.name_en, c.name_ur, c.phone, c.active,
  coalesce(sum(case e.kind when 'opening' then e.amount
                           when 'sale'    then e.amount - e.cash_paid
                           when 'payment' then -e.amount end) filter (where not e.deleted), 0) as balance,
  coalesce(sum(e.amount) filter (where e.kind = 'opening' and not e.deleted), 0) as opening,
  max(e.entry_date) filter (where e.kind = 'opening' and not e.deleted) as opening_date
from public.customers c
left join public.ledger_entries e on e.customer_id = c.id
group by c.id;

-- ---------- Row-level security ----------

alter table public.businesses     enable row level security;
alter table public.members        enable row level security;
alter table public.customers      enable row level security;
alter table public.items          enable row level security;
alter table public.ledger_entries enable row level security;
alter table public.flags          enable row level security;
alter table public.audit_log      enable row level security;

-- Businesses and memberships: read by members; changed only by you in the SQL Editor
create policy businesses_read on public.businesses for select to authenticated using (public.is_member(id));
create policy members_read    on public.members    for select to authenticated using (public.is_member(business_id));

-- Customers and items: members read and add; owner edits; nobody hard-deletes from the app
create policy customers_read   on public.customers for select to authenticated using (public.is_member(business_id));
create policy customers_add    on public.customers for insert to authenticated with check (public.is_member(business_id) and created_by = auth.uid());
create policy customers_edit   on public.customers for update to authenticated using (public.is_owner(business_id)) with check (public.is_owner(business_id));

create policy items_read on public.items for select to authenticated using (public.is_member(business_id));
create policy items_add  on public.items for insert to authenticated with check (public.is_member(business_id) and created_by = auth.uid());
create policy items_edit on public.items for update to authenticated using (public.is_owner(business_id)) with check (public.is_owner(business_id));

-- Ledger: members read and add; only the owner edits or marks as deleted
create policy ledger_read on public.ledger_entries for select to authenticated using (public.is_member(business_id));
create policy ledger_add  on public.ledger_entries for insert to authenticated with check (public.is_member(business_id) and created_by = auth.uid() and deleted = false);
create policy ledger_edit on public.ledger_entries for update to authenticated using (public.is_owner(business_id)) with check (public.is_owner(business_id));

-- Flags: members read and raise; owner resolves
create policy flags_read    on public.flags for select to authenticated using (public.is_member(business_id));
create policy flags_add     on public.flags for insert to authenticated with check (public.is_member(business_id) and created_by = auth.uid() and resolved_at is null);
create policy flags_resolve on public.flags for update to authenticated using (public.is_owner(business_id)) with check (public.is_owner(business_id));

-- Change log: owner reads only
create policy audit_read on public.audit_log for select to authenticated using (public.is_owner(business_id));

-- Nothing for anonymous visitors
revoke all on all tables in schema public from anon;

-- Table access for signed-in users (newer Supabase projects do not grant it by default)
grant usage on schema public to authenticated;
grant select on public.businesses, public.members, public.audit_log, public.customer_balances to authenticated;
grant select, insert, update on public.customers, public.items, public.ledger_entries, public.flags to authenticated;
grant execute on function public.is_member(uuid), public.is_owner(uuid) to authenticated;
