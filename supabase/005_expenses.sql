-- Bharosa Hisaab: Expenses (agreed 10 Dec 2026, before the supplier ledger)
-- Run once in Supabase: SQL Editor -> New query -> paste this file -> Run.
-- Decisions built in:
--   * expenses are always paid in cash
--   * categories: Salaries, Electricity, Market fee, Labour, Staff food/tea, Supplier/farmer food,
--     Transportation (freight to bring vegetables), Rent, Other; the owner can add more
--   * the munshi can only ENTER expenses (any category except Salaries); he cannot see any expense
--   * only the owner sees, edits, deletes or backdates expenses; every change goes to the change log
--   * Transportation and Supplier/farmer food may be charged to a lot (optional)

-- ---------- categories ----------
create table public.expense_categories (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  name_en     text,
  name_ur     text,
  owner_only  boolean not null default false,   -- Salaries: munshi can neither use nor see it
  allows_lot  boolean not null default false,   -- may be charged to a lot
  sort        integer not null default 100,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  created_by  uuid default auth.uid(),
  constraint expcat_has_name check (coalesce(nullif(trim(name_en),''), nullif(trim(name_ur),'')) is not null),
  unique (id, business_id)
);

-- ---------- expenses ----------
create table public.expenses (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  spent_on    date not null default public.today_pk(),
  category_id uuid not null,
  amount      numeric(14,2) not null check (amount > 0),
  lot_id      uuid,
  note        text,
  deleted     boolean not null default false,
  created_at  timestamptz not null default now(),
  created_by  uuid not null default auth.uid(),
  foreign key (category_id, business_id) references public.expense_categories(id, business_id),
  foreign key (lot_id, business_id)      references public.lots(id, business_id)
);
create index expenses_day_idx on public.expenses(business_id, spent_on);
create index expenses_lot_idx on public.expenses(lot_id) where lot_id is not null;

-- ---------- rules ----------
create or replace function public.expense_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare c public.expense_categories;
begin
  select * into c from public.expense_categories where id = new.category_id;
  if new.spent_on > public.today_pk() then
    raise exception 'A date in the future is not allowed';
  end if;
  if tg_op = 'INSERT' then
    if new.spent_on < public.today_pk() and not public.is_owner(new.business_id) then
      raise exception 'Only the owner can enter a date before today';
    end if;
    if c.owner_only and not public.is_owner(new.business_id) then
      raise exception 'Not allowed: this category is for the owner only';
    end if;
  end if;
  if new.lot_id is not null and not c.allows_lot then
    raise exception 'This category cannot be charged to a lot';
  end if;
  return new;
end $$;
create trigger expense_rules before insert or update on public.expenses for each row execute function public.expense_rules();

create trigger audit_expenses     after insert or update or delete on public.expenses           for each row execute function public.write_audit();
create trigger audit_expense_cats after insert or update or delete on public.expense_categories for each row execute function public.write_audit();
create trigger keep_identity_expenses before update on public.expenses           for each row execute function public.keep_identity();
create trigger keep_identity_expcats  before update on public.expense_categories for each row execute function public.keep_identity();

-- ---------- row-level security ----------
alter table public.expense_categories enable row level security;
alter table public.expenses           enable row level security;

-- munshi sees every category except owner-only ones (to pick from); only the owner adds or changes them
create policy expcat_read on public.expense_categories for select to authenticated
  using (public.is_owner(business_id) or (public.is_member(business_id) and not owner_only));
create policy expcat_add  on public.expense_categories for insert to authenticated
  with check (public.is_owner(business_id) and created_by = auth.uid());
create policy expcat_edit on public.expense_categories for update to authenticated
  using (public.is_owner(business_id)) with check (public.is_owner(business_id));

-- only the owner can read expenses; any member can add (rules above stop Salaries and backdating); only the owner edits
create policy exp_read on public.expenses for select to authenticated using (public.is_owner(business_id));
create policy exp_add  on public.expenses for insert to authenticated
  with check (public.is_member(business_id) and created_by = auth.uid() and deleted = false);
create policy exp_edit on public.expenses for update to authenticated
  using (public.is_owner(business_id)) with check (public.is_owner(business_id));

grant select, insert, update on public.expense_categories, public.expenses to authenticated;

-- ---------- starting categories for every business ----------
insert into public.expense_categories (business_id, name_en, name_ur, owner_only, allows_lot, sort, created_by)
select b.id, x.en, x.ur, x.owner_only, x.allows_lot, x.sort, null
from public.businesses b
cross join (values
  ('Salaries',              'تنخواہیں',                true,  false, 10),
  ('Electricity',           'بجلی',                    false, false, 20),
  ('Market fee',            'مارکیٹ فیس',              false, false, 30),
  ('Labour',                'مزدوری',                  false, false, 40),
  ('Staff food/tea',        'عملے کا کھانا/چائے',      false, false, 50),
  ('Supplier/farmer food',  'سپلائر/کسان کا کھانا',    false, true,  60),
  ('Transportation',        'مال کا کرایہ (ٹرانسپورٹ)', false, true,  70),
  ('Rent',                  'دکان کا کرایہ',           false, false, 80),
  ('Other',                 'دیگر',                    false, false, 90)
) as x(en, ur, owner_only, allows_lot, sort)
where not exists (select 1 from public.expense_categories e where e.business_id = b.id);

-- Check: this should list 9 categories, Salaries marked owner_only, two marked allows_lot.
select name_en, name_ur, owner_only, allows_lot from public.expense_categories order by sort;
