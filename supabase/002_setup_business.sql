-- Bharosa Hisaab: add Arslan Traders and link its logins.
-- Before running:
--   1. In Supabase: Authentication -> Users -> Add user -> Create new user,
--      tick "Auto Confirm User", for each person below.
--   2. Replace the three emails below with the ones you created.
-- Then: SQL Editor -> New query -> paste this file -> Run.

with b as (
  insert into public.businesses (name_en, name_ur, address_en, address_ur)
  values ('Arslan Traders',
          'ارسلان ٹریڈرز',
          'Shop 111, New Sabzi Mandi-9, Pakpattan Road, Sahiwal',
          'دکان نمبر 111، نیو سبزی منڈی-9، پاکپتن روڈ ساہیوال')
  returning id
)
insert into public.members (business_id, user_id, role, display_name)
select b.id, u.id, x.role, x.display_name
from b
cross join (values
  ('OWNER_EMAIL_HERE',  'owner',  'Owner'),
  ('ADMIN_EMAIL_HERE',  'owner',  'Abdul Qudoos'),
  ('MUNSHI_EMAIL_HERE', 'munshi', 'Munshi')
) as x(email, role, display_name)
join auth.users u on lower(u.email) = lower(x.email);

-- Check: this should list 3 people. If fewer, an email above does not match a user.
select m.display_name, m.role, u.email
from public.members m join auth.users u on u.id = m.user_id
join public.businesses bz on bz.id = m.business_id
where bz.name_en = 'Arslan Traders';
