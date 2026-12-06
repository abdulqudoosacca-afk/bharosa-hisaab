-- Bharosa Hisaab: let signed-in users reach the tables.
-- Newer Supabase projects do not grant this by default. The row-level security
-- rules in 001_schema.sql still decide which rows each person can see or change.
-- No DELETE is granted: entries are only ever marked as deleted by the owner.
-- Safe to run more than once.

grant usage on schema public to authenticated;

grant select on public.businesses, public.members, public.audit_log, public.customer_balances to authenticated;
grant select, insert, update on public.customers, public.items, public.ledger_entries, public.flags to authenticated;

grant execute on function public.is_member(uuid), public.is_owner(uuid) to authenticated;
