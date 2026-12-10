# Bharosa Hisaab: notes for Claude

Product: phone web app (credit ledger) for fruit and vegetable arhtis in Pakistan. Owner of the product: Abdul Qudoos (ACCA).
Pilot customer: Arslan Traders, Shop 111, New Sabzi Mandi-9, Pakpattan Road, Sahiwal. Later to be sold to other arhtis.

## Working rules from the product owner
- Do not assume mapping, structure or logic: ask when unclear.
- Build in stages; each stage ends with the owner's approval before the next starts.
- When the owner sends corrections, restate them and confirm before changing anything.
- Show every discrepancy or data issue; never fix silently. Opening balances must tie to the register.
- Only build the requested scope; anything extra needs approval first.

## Stack
- `web/`: plain HTML/CSS/JS ES modules, no build step; Supabase JS from jsDelivr (pinned version). Published by Cloudflare Pages (output dir `web`).
- Supabase Postgres with row-level security; schema in `supabase/*.sql`, applied by hand in the SQL Editor (no CLI access).
- Every table row has `business_id`; owner/munshi roles in `members`; `audit_log` is append-only via triggers.
- Urdu (RTL, Noto Nastaliq Urdu) and English; strings live in `web/i18n.js` and both languages must have the same keys.

## Scope (from Scope v1)
- Stage 2 (live 6 Dec 2026): logins, customers, opening balances, items, opening-balance report, flags, change log.
- Stage 3 (built, awaiting owner test): lots, bills (lines tagged to source lot), payments, ledgers, 1-day-credit overdue list, WhatsApp statement + one owner voice note via Android share sheet.
- Expenses (agreed 10 Dec 2026, built before the supplier ledger): always cash; categories Salaries, Electricity, Market fee, Labour, Staff food/tea, Supplier/farmer food, Transportation (freight to bring vegetables), Rent, Other; owner adds categories. Munshi only enters (not Salaries) and sees no expense, not even on Home; owner sees report (today / this month / last month), Home tile, edits, deletes, backdates. Transportation and Supplier/farmer food may be charged to a lot.
- Phase 2: supplier purchases, farmer settlements with per-item commission per piece, deductions (farmer or us), profit by lot.
- Opening balances are typed in (owner decided 5 Dec 2026; 50 to 100 customers). Register-photo reading dropped.
- Stage 3 decisions (6 Dec 2026): payment may be set against chosen bills, the rest clears oldest credit first; bill numbers automatic; only owner backdates bills/payments/lots; statement language per customer; overdue list largest first; munshi sees Home totals; unit chosen per bill line (item's unit prefilled). Supplier ledgers stay in Phase 2.
- Bills and payment allocations are written only through create_bill / record_payment (security definer with membership check); owner corrects line amounts, total follows by trigger.
- Owner edits and deletes need no reason; the change log records old and new values.
- Out of scope unless approved: rate broadcasts, ordering, automatic WhatsApp API, register-photo reading, subscriptions.

## Testing
- SQL: test access rules on a local Postgres with a mock `auth` schema before asking the owner to run a script.
- App: browser test against a mock Supabase client before pushing.
