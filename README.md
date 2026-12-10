# Bharosa Hisaab

Phone web app for fruit and vegetable arhtis: customer credit ledger in Urdu and English.
First customer: Arslan Traders, Sahiwal.

**Current stage: Stage 3: lots, bills, payments, overdue list, WhatsApp statements with voice note.**
Supplier ledgers, farmer settlements and profit come in Phase 2.

## What is in this repository

| Path | What it is |
| --- | --- |
| `web/` | The app. Plain HTML, CSS and JavaScript, no build step. Cloudflare Pages publishes this folder. |
| `web/config.js` | Supabase project address and publishable key (fill in once). |
| `supabase/001_schema.sql` | Database tables, access rules and change log. Run once. |
| `supabase/002_setup_business.sql` | Adds Arslan Traders and links the logins. Run once, after creating the users. |
| `supabase/003_grants.sql` | Table access for signed-in users. Already included in 001 for new setups. |
| `supabase/004_stage3.sql` | Stage 3: suppliers/farmers, lots, bills, payments, overdue, voice note storage. Run once after 001-003. |
| `supabase/005_expenses.sql` | Expenses: categories, cash expenses (munshi enters only, owner sees), optional charge to a lot. Run once after 004. |
| `.github/workflows/backup.yml` | Nightly database export, kept 30 days. |

## One-time setup (about 30 minutes)

### 1. Create the database tables
Supabase → your project → **SQL Editor** → **New query** → paste all of `supabase/001_schema.sql` → **Run**.
It should finish with "Success. No rows returned".
If the database was set up before 6 Dec 2026, also run `supabase/003_grants.sql` once.

### 2. Stop strangers from signing up
Supabase → **Authentication** → **Sign In / Providers** (or Settings) → turn **off** "Allow new users to sign up".
Only you will create logins.

### 3. Create the logins
Supabase → **Authentication** → **Users** → **Add user** → **Create new user**, tick **Auto Confirm User**.
Create one for the owner, one for the munshi, and one for yourself.
If someone has no email, a made-up one such as `munshi@arslantraders.app` works as a login name; only you can reset its password, from this same screen.

### 4. Link the logins to Arslan Traders
Open `supabase/002_setup_business.sql`, replace the three `..._EMAIL_HERE` values with the emails from step 3,
paste it into a new SQL Editor query and **Run**. The last result must list 3 people.

### 5. Connect the app to the database
Supabase → **Project Settings** → **API** (or the **Connect** button): copy the **Project URL** and the
**publishable / anon** key into `web/config.js`. Never use the `service_role` / secret key.

### 6. Publish the app
Cloudflare → **Workers & Pages** → **Create** → **Pages** → **Connect to Git** → choose `bharosa-hisaab`.
Build command: leave empty. Build output directory: `web`. Project name: `bharosahisaab`.
The app will be at `https://bharosahisaab.pages.dev`.

### 7. Turn on nightly backups
Supabase → **Connect** → copy the **Session pooler** connection string and put your database password in it.
GitHub → this repository → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**:
name `SUPABASE_DB_URL`, value the connection string. Then **Actions** → **Nightly database backup** → **Run workflow** once to test.
Backups appear on each run's page under **Artifacts** for 30 days.

### 8. Put the app on the phones
Open the app address in Chrome on each Android phone → menu ⋮ → **Add to Home screen**.

## Stage 2 sign-off check
In the app, **Report** lists every customer's opening balance and the total, plus customers still without one.
Tie it to the register customer by customer before Stage 3 starts. List any difference; do not adjust silently.

## Access rules (enforced in the database)
- Each business sees only its own data.
- Owner and munshi can add customers, items and opening balances.
- Only the owner can edit or delete; deletes are kept and marked, never erased.
- The munshi can flag a mistake for the owner.
- Every add, edit and delete is written to a change log that nobody can edit, not even the database admin.
