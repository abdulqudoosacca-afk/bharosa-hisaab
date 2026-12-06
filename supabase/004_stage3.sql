-- Bharosa Hisaab: Stage 3 (lots, bills, payments, overdue, voice note)
-- Run once in Supabase: SQL Editor -> New query -> paste this file -> Run.
-- Decisions built in (Stage 3 plan, confirmed 6 Dec 2026):
--   * bill numbers automatic per business: 1, 2, 3...
--   * only the owner may date a bill, payment or lot before today (opening balances keep their register date)
--   * a payment may be set against chosen bills; anything not chosen clears the oldest unpaid credit first
--   * overdue = credit from before today still unpaid (1-day credit)
--   * statement language set per customer; unit chosen on each bill line

-- ---------- helpers ----------
create or replace function public.today_pk() returns date
language sql stable as $$ select (now() at time zone 'Asia/Karachi')::date $$;

-- ---------- customers: statement language ----------
alter table public.customers add column if not exists lang text not null default 'ur' check (lang in ('ur','en'));

-- ---------- suppliers and farmers ----------
create table public.sources (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  name_en     text,
  name_ur     text,
  kind        text not null check (kind in ('supplier','farmer')),
  city        text,
  phone       text,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  created_by  uuid not null default auth.uid(),
  constraint sources_has_name check (coalesce(nullif(trim(name_en),''), nullif(trim(name_ur),'')) is not null),
  unique (id, business_id)
);

alter table public.items add constraint items_id_business unique (id, business_id);

-- ---------- lots (goods arriving) ----------
create table public.lots (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  lot_no      integer,
  source_id   uuid not null,
  item_id     uuid not null,
  qty         numeric(12,2) check (qty is null or qty > 0),
  unit        text not null check (unit in ('peti','bori','dozen','kg','other')),
  arrived_on  date not null default public.today_pk(),
  note        text,
  deleted     boolean not null default false,
  created_at  timestamptz not null default now(),
  created_by  uuid not null default auth.uid(),
  foreign key (source_id, business_id) references public.sources(id, business_id),
  foreign key (item_id, business_id)   references public.items(id, business_id),
  unique (id, business_id),
  unique (business_id, lot_no)
);

-- ---------- bills on the ledger ----------
alter table public.ledger_entries add column if not exists bill_no integer;
alter table public.ledger_entries alter column customer_id drop not null;
alter table public.ledger_entries add constraint walkin_is_cash
  check (customer_id is not null or (kind = 'sale' and cash_paid = amount));
create unique index if not exists bill_no_unique on public.ledger_entries(business_id, bill_no) where bill_no is not null;

create table public.bill_lines (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  bill_id     uuid not null,
  lot_id      uuid not null,
  qty         numeric(12,2) check (qty is null or qty > 0),
  unit        text not null check (unit in ('peti','bori','dozen','kg','other')),
  amount      numeric(14,2) not null check (amount > 0),
  created_at  timestamptz not null default now(),
  created_by  uuid not null default auth.uid(),
  foreign key (bill_id, business_id) references public.ledger_entries(id, business_id),
  foreign key (lot_id, business_id)  references public.lots(id, business_id)
);
create index bill_lines_bill_idx on public.bill_lines(bill_id);
create index bill_lines_lot_idx  on public.bill_lines(lot_id);

-- ---------- payments set against chosen bills ----------
create table public.payment_allocations (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  payment_id  uuid not null,
  bill_id     uuid not null,
  amount      numeric(14,2) not null check (amount > 0),
  created_at  timestamptz not null default now(),
  created_by  uuid not null default auth.uid(),
  foreign key (payment_id, business_id) references public.ledger_entries(id, business_id),
  foreign key (bill_id, business_id)    references public.ledger_entries(id, business_id)
);
create index alloc_bill_idx on public.payment_allocations(bill_id);

-- ---------- owner's reminder voice note ----------
create table public.voice_notes (
  business_id uuid primary key references public.businesses(id),
  path        text not null,
  mime        text not null,
  seconds     integer,
  recorded_at timestamptz not null default now(),
  recorded_by uuid not null default auth.uid()
);

-- ---------- numbering and date rules ----------
create or replace function public.ledger_rules() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.entry_date > public.today_pk() then
    raise exception 'A date in the future is not allowed';
  end if;
  if tg_op = 'INSERT' then
    if new.kind <> 'opening' and new.entry_date < public.today_pk() and not public.is_owner(new.business_id) then
      raise exception 'Only the owner can enter a date before today';
    end if;
    if new.kind = 'sale' then
      perform pg_advisory_xact_lock(hashtext('bill' || new.business_id::text));
      select coalesce(max(bill_no), 0) + 1 into new.bill_no from public.ledger_entries where business_id = new.business_id;
    end if;
  else
    if new.kind <> old.kind or new.bill_no is distinct from old.bill_no or new.customer_id is distinct from old.customer_id then
      raise exception 'Type, bill number and customer of an entry cannot be changed; delete it and enter it again';
    end if;
  end if;
  return new;
end $$;
create trigger ledger_rules before insert or update on public.ledger_entries for each row execute function public.ledger_rules();

create or replace function public.lot_rules() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.arrived_on > public.today_pk() then
    raise exception 'A date in the future is not allowed';
  end if;
  if tg_op = 'INSERT' then
    if new.arrived_on < public.today_pk() and not public.is_owner(new.business_id) then
      raise exception 'Only the owner can enter a date before today';
    end if;
    perform pg_advisory_xact_lock(hashtext('lot' || new.business_id::text));
    select coalesce(max(lot_no), 0) + 1 into new.lot_no from public.lots where business_id = new.business_id;
  elsif new.lot_no is distinct from old.lot_no then
    raise exception 'Lot number cannot be changed';
  end if;
  return new;
end $$;
create trigger lot_rules before insert or update on public.lots for each row execute function public.lot_rules();

-- A bill's total always equals the sum of its lines (owner may correct a line amount)
create or replace function public.bill_total_sync() returns trigger
language plpgsql security definer set search_path = public as $$
declare t numeric;
begin
  select sum(amount) into t from public.bill_lines where bill_id = new.bill_id;
  update public.ledger_entries set amount = t where id = new.bill_id and amount is distinct from t;
  return new;
end $$;
create trigger bill_total_sync after insert or update on public.bill_lines for each row execute function public.bill_total_sync();

-- ---------- change log and identity protection on the new tables ----------
create trigger audit_sources     after insert or update or delete on public.sources             for each row execute function public.write_audit();
create trigger audit_lots        after insert or update or delete on public.lots                for each row execute function public.write_audit();
create trigger audit_bill_lines  after insert or update or delete on public.bill_lines          for each row execute function public.write_audit();
create trigger audit_allocations after insert or update or delete on public.payment_allocations for each row execute function public.write_audit();
create trigger audit_voice       after insert or update or delete on public.voice_notes         for each row execute function public.write_audit();

create trigger keep_identity_sources    before update on public.sources             for each row execute function public.keep_identity();
create trigger keep_identity_lots       before update on public.lots                for each row execute function public.keep_identity();
create trigger keep_identity_bill_lines before update on public.bill_lines          for each row execute function public.keep_identity();
create trigger keep_identity_alloc      before update on public.payment_allocations for each row execute function public.keep_identity();

-- ---------- what each credit still has open ----------
-- Explicit allocations first; then the rest of the customer's payments clear the oldest credit first.
create or replace function public.customer_credits(c uuid)
returns table (entry_id uuid, kind text, entry_date date, bill_no integer, credit numeric, remaining numeric)
language plpgsql stable security invoker set search_path = public as $$
#variable_conflict use_column
declare
  r record;
  v_free numeric;
  v_rem numeric;
begin
  -- payments not set against a live bill, plus any amount set against a bill beyond its credit
  select coalesce(sum(p.amount), 0)
       - coalesce((select sum(a.amount) from public.payment_allocations a
                   join public.ledger_entries pe on pe.id = a.payment_id and not pe.deleted
                   join public.ledger_entries be on be.id = a.bill_id and not be.deleted
                   where pe.customer_id = c), 0)
    into v_free
  from public.ledger_entries p
  where p.customer_id = c and p.kind = 'payment' and not p.deleted;

  for r in
    select e.id, e.kind, e.entry_date, e.bill_no,
           case when e.kind = 'opening' then e.amount else e.amount - e.cash_paid end as cr,
           coalesce((select sum(a.amount) from public.payment_allocations a
                     join public.ledger_entries pe on pe.id = a.payment_id and not pe.deleted
                     where a.bill_id = e.id), 0) as alloc
    from public.ledger_entries e
    where e.customer_id = c and e.kind in ('opening','sale') and not e.deleted
    order by e.entry_date, e.created_at
  loop
    v_free := v_free + greatest(r.alloc - r.cr, 0);
  end loop;

  for r in
    select e.id, e.kind, e.entry_date, e.bill_no,
           case when e.kind = 'opening' then e.amount else e.amount - e.cash_paid end as cr,
           coalesce((select sum(a.amount) from public.payment_allocations a
                     join public.ledger_entries pe on pe.id = a.payment_id and not pe.deleted
                     where a.bill_id = e.id), 0) as alloc
    from public.ledger_entries e
    where e.customer_id = c and e.kind in ('opening','sale') and not e.deleted
    order by e.entry_date, e.created_at
  loop
    v_rem := greatest(r.cr - r.alloc, 0);
    if v_free > 0 and v_rem > 0 then
      if v_free >= v_rem then v_free := v_free - v_rem; v_rem := 0;
      else v_rem := v_rem - v_free; v_free := 0; end if;
    end if;
    entry_id := r.id; kind := r.kind; entry_date := r.entry_date; bill_no := r.bill_no; credit := r.cr; remaining := v_rem;
    return next;
  end loop;
end $$;

-- Overdue per customer: unpaid credit dated before today
create or replace function public.customer_overdue(b uuid)
returns table (customer_id uuid, overdue numeric, oldest_due date)
language plpgsql stable security invoker set search_path = public as $$
#variable_conflict use_column
declare cu record;
begin
  for cu in select id from public.customers where business_id = b and active loop
    customer_id := cu.id;
    select coalesce(sum(x.remaining) filter (where x.entry_date < public.today_pk()), 0),
           min(x.entry_date) filter (where x.remaining > 0 and x.entry_date < public.today_pk())
      into overdue, oldest_due
    from public.customer_credits(cu.id) x;
    return next;
  end loop;
end $$;

-- ---------- one-step bill and payment ----------
-- p_lines: [{"lot_id": "...", "qty": 10, "unit": "peti", "amount": 24000}, ...]
create or replace function public.create_bill(p_business uuid, p_customer uuid, p_date date, p_cash numeric, p_lines jsonb)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_total numeric; v_id uuid;
begin
  if not public.is_member(p_business) then raise exception 'Not allowed'; end if;
  if p_lines is null or jsonb_array_length(p_lines) = 0 then
    raise exception 'A bill needs at least one item';
  end if;
  select sum((l->>'amount')::numeric) into v_total from jsonb_array_elements(p_lines) l;
  insert into public.ledger_entries (business_id, customer_id, entry_date, kind, amount, cash_paid)
  values (p_business, p_customer, coalesce(p_date, public.today_pk()), 'sale', v_total,
          case when p_customer is null then v_total else coalesce(p_cash, 0) end)
  returning id into v_id;
  insert into public.bill_lines (business_id, bill_id, lot_id, qty, unit, amount)
  select p_business, v_id, (l->>'lot_id')::uuid, nullif(l->>'qty','')::numeric, l->>'unit', (l->>'amount')::numeric
  from jsonb_array_elements(p_lines) l;
  return v_id;
end $$;

-- p_picks: [{"bill_id": "...", "amount": 5000}, ...] or [] to clear oldest first
create or replace function public.record_payment(p_business uuid, p_customer uuid, p_date date, p_amount numeric, p_method text, p_picks jsonb)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_sum numeric; v_pick jsonb; v_open numeric;
begin
  if not public.is_member(p_business) then raise exception 'Not allowed'; end if;
  if p_customer is null then raise exception 'Choose a customer'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Payment amount must be more than 0'; end if;
  if p_picks is not null and jsonb_array_length(p_picks) > 0 then
    select sum((x->>'amount')::numeric) into v_sum from jsonb_array_elements(p_picks) x;
    if v_sum > p_amount then raise exception 'Amounts set against bills are more than the payment'; end if;
    for v_pick in select value from jsonb_array_elements(p_picks) loop
      select e.amount - e.cash_paid - coalesce((select sum(a.amount) from public.payment_allocations a
               join public.ledger_entries pe on pe.id = a.payment_id and not pe.deleted where a.bill_id = e.id), 0)
        into v_open
      from public.ledger_entries e
      where e.id = (v_pick->>'bill_id')::uuid and e.customer_id = p_customer and e.kind = 'sale' and not e.deleted;
      if v_open is null then raise exception 'Bill does not belong to this customer'; end if;
      if (v_pick->>'amount')::numeric > v_open then raise exception 'Amount set against a bill is more than what is open on it'; end if;
    end loop;
  end if;
  insert into public.ledger_entries (business_id, customer_id, entry_date, kind, amount, method)
  values (p_business, p_customer, coalesce(p_date, public.today_pk()), 'payment', p_amount, p_method)
  returning id into v_id;
  if p_picks is not null and jsonb_array_length(p_picks) > 0 then
    insert into public.payment_allocations (business_id, payment_id, bill_id, amount)
    select p_business, v_id, (x->>'bill_id')::uuid, (x->>'amount')::numeric
    from jsonb_array_elements(p_picks) x where (x->>'amount')::numeric > 0;
  end if;
  return v_id;
end $$;

-- ---------- lot sales so far ----------
create view public.lot_sales with (security_invoker = on) as
select l.id as lot_id, l.business_id,
  coalesce(sum(bl.amount) filter (where e.id is not null and not e.deleted), 0) as sold_amount,
  coalesce(sum(bl.qty)    filter (where e.id is not null and not e.deleted), 0) as sold_qty
from public.lots l
left join public.bill_lines bl on bl.lot_id = l.id
left join public.ledger_entries e on e.id = bl.bill_id
group by l.id;

-- ---------- row-level security ----------
alter table public.sources             enable row level security;
alter table public.lots                enable row level security;
alter table public.bill_lines          enable row level security;
alter table public.payment_allocations enable row level security;
alter table public.voice_notes         enable row level security;

create policy sources_read on public.sources for select to authenticated using (public.is_member(business_id));
create policy sources_add  on public.sources for insert to authenticated with check (public.is_member(business_id) and created_by = auth.uid());
create policy sources_edit on public.sources for update to authenticated using (public.is_owner(business_id)) with check (public.is_owner(business_id));

create policy lots_read on public.lots for select to authenticated using (public.is_member(business_id));
create policy lots_add  on public.lots for insert to authenticated with check (public.is_member(business_id) and created_by = auth.uid() and deleted = false);
create policy lots_edit on public.lots for update to authenticated using (public.is_owner(business_id)) with check (public.is_owner(business_id));

create policy lines_read on public.bill_lines for select to authenticated using (public.is_member(business_id));
-- bill lines are added only through create_bill (no direct insert)
alter policy ledger_add on public.ledger_entries
  with check (public.is_member(business_id) and created_by = auth.uid() and deleted = false and kind <> 'sale');  -- bills only through create_bill
create policy lines_edit on public.bill_lines for update to authenticated using (public.is_owner(business_id)) with check (public.is_owner(business_id));

create policy alloc_read on public.payment_allocations for select to authenticated using (public.is_member(business_id));
-- allocations are added only through record_payment (no direct insert)

create policy voice_read  on public.voice_notes for select to authenticated using (public.is_member(business_id));
create policy voice_add   on public.voice_notes for insert to authenticated with check (public.is_owner(business_id) and recorded_by = auth.uid());
create policy voice_edit  on public.voice_notes for update to authenticated using (public.is_owner(business_id)) with check (public.is_owner(business_id) and recorded_by = auth.uid());

-- ---------- table access for signed-in users (no DELETE anywhere) ----------
grant select, insert, update on public.sources, public.lots, public.voice_notes to authenticated;
grant select, update on public.bill_lines to authenticated;
grant select on public.payment_allocations to authenticated;
revoke execute on function public.create_bill(uuid, uuid, date, numeric, jsonb), public.record_payment(uuid, uuid, date, numeric, text, jsonb) from public, anon;
grant select on public.lot_sales to authenticated;
grant execute on function public.today_pk(), public.customer_credits(uuid), public.customer_overdue(uuid),
  public.create_bill(uuid, uuid, date, numeric, jsonb), public.record_payment(uuid, uuid, date, numeric, text, jsonb) to authenticated;

-- ---------- voice note file storage (private) ----------
insert into storage.buckets (id, name, public) values ('voice', 'voice', false) on conflict (id) do nothing;

create policy voice_files_read on storage.objects for select to authenticated
  using (bucket_id = 'voice' and public.is_member(((storage.foldername(name))[1])::uuid));
create policy voice_files_add on storage.objects for insert to authenticated
  with check (bucket_id = 'voice' and public.is_owner(((storage.foldername(name))[1])::uuid));
create policy voice_files_edit on storage.objects for update to authenticated
  using (bucket_id = 'voice' and public.is_owner(((storage.foldername(name))[1])::uuid))
  with check (bucket_id = 'voice' and public.is_owner(((storage.foldername(name))[1])::uuid));
