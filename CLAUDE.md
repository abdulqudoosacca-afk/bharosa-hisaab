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
- Stage 2 (current): logins, customers, opening balances, items, opening-balance report, flags, change log.
- Stage 3: lots, bills (lines tagged to source lot), payments, ledgers, 1-day-credit overdue list, WhatsApp statement + one owner voice note via Android share sheet.
- Phase 2: supplier purchases, farmer settlements with per-item commission per piece, deductions (farmer or us), expenses, profit by lot.
- Opening balances are typed in (owner decided 5 Dec 2026; 50 to 100 customers). Register-photo reading dropped.
- Owner edits and deletes need no reason; the change log records old and new values.
- Out of scope unless approved: rate broadcasts, ordering, automatic WhatsApp API, register-photo reading, subscriptions.

## Testing
- SQL: test access rules on a local Postgres with a mock `auth` schema before asking the owner to run a script.
- App: browser test against a mock Supabase client before pushing.
