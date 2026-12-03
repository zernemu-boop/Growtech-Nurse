# Growtech Nurseries — tray tracking

Static, multi-user tray tracking for a plant nursery. Customers take seedling
trays (variety, quantity); staff log the date taken, the date returned and any
damaged trays. Admins manage users and read a real audit trail.

**Stack:** plain HTML + CSS + ES modules, [Supabase](https://supabase.com) for
Postgres, Auth and one Edge Function. No bundler, no framework, no server of our
own.

| | |
|---|---|
| Records page | `index.html` (formerly `form.html`) |
| Admin dashboard | `admin.html` |
| Database | `supabase/migrations/*.sql` |
| Admin user management | `supabase/functions/admin-users/` |

---

## Roles

| Capability | Staff | Admin |
|---|---|---|
| Sign in, view records | ✅ | ✅ |
| Add records | ✅ | ✅ |
| Edit / delete records | ❌ (blocked by RLS, not just hidden) | ✅ |
| CSV export / import | ✅ | ✅ |
| Print | ✅ | ✅ |
| User management | ❌ | ✅ |
| Audit trail | ❌ | ✅ |

Row Level Security enforces this in the database. The legacy API let staff edit
records by calling it directly; that is no longer possible.

Supabase and authentication are already built into this repo — database, RLS,
triggers, the Edge Function, the sign-in gate and the session handling. What a
checkout does **not** have is a project of its own: `js/config.js` ships with
placeholder values. To point it at your project, do steps 1–8 below, then run
the check in step 8 to confirm every piece is live.

---

## Try the demo (no Supabase needed)

`demo.html` and `demo-admin.html` are the same pages, stylesheet and modules as
the real app — only the data layer is swapped for an in-memory mock
(`demo-src/demo-api.js`). Nothing is uploaded, nothing is stored, no network is
touched.

**Open one of them directly** (double-click, or drag into a browser):

| File | What it is |
|---|---|
| `demo.html` | Records page |
| `demo-admin.html` | Admin dashboard (users, audit trail) |

Sign in with one of the demo accounts — the sign-in card has one-click buttons
for both:

| Username | Password | Sees |
|---|---|---|
| `admin` | `growtech2026` | everything: edit, delete, admin dashboard, audit trail |
| `staff` | `growtech2026` | records + "Add record" only — no Edit, no Delete, no admin link |
| `jane.k` | `growtech2026` | staff, for the user-management demos |

Try: add a record, then open the admin dashboard — the record is there and the
audit trail shows who inserted it. Signing out or "Restart demo" clears it.
Wrong passwords are rejected the same way the real backend rejects them, and a
staff account is refused by the admin page.

The mock enforces the same rules as the database (staff cannot edit or delete),
but they are simulated in the page, **not** real security. A green **DEMO**
banner sits above both pages so they can never be mistaken for production.

Rebuild them after changing any page, stylesheet or module:

```bash
node scripts/build-demo.mjs      # writes demo.html + demo-admin.html
```

The builder inlines `css/styles.css`, `css/print.css`, the bundled font and a
small `require()` registry of the `js/*` modules, so the two files work from
`file://`, inside a sandboxed iframe, or from any static host. `.vercelignore`
keeps them out of the deployment.

---

## 1. Create the Supabase project

> **One command instead.** With a Supabase access token, `scripts/provision-supabase.sh`
> does steps 1–8 for you: creates the project, pushes the migrations, deploys the
> function, sets its secrets, writes `.env` and `js/config.js`, creates the first
> admin/staff accounts and runs the connection check.
>
> ```bash
> export SUPABASE_ACCESS_TOKEN=sbp_...        # dashboard → Account → Access Tokens
> ./scripts/provision-supabase.sh             # ORG_ID=… REGION=eu-central-1 DB_PASSWORD=… to override
> ```
>
> It prints the generated database password once — save it. The dashboard route
> below does exactly the same thing by hand.

1. Create a project at <https://supabase.com/dashboard>.
2. **Authentication → Sign In / Providers → Email:** turn **off** "Enable sign
   ups" (accounts are created only by the Edge Function, using the service-role
   key).
3. **Project Settings → API:** copy `Project URL` and the `anon` key into `.env`
   (see step 4). Never copy the `service_role` key into any file the browser
   loads.

## 2. Run the database migrations

Order matters — each file builds on the previous one.

```
supabase link --project-ref <your-project-ref>
supabase db push          # applies supabase/migrations/*.sql in order
```

**No CLI?** `supabase/all-in-one.sql` is the five migrations concatenated. Open
**SQL Editor → New query**, paste the whole file, Run — once, on a fresh project.
Regenerate it after editing a migration with `python3 scripts/build_all_sql.py`
(`--check` verifies it is in sync).

Or paste each file into **SQL Editor** in this order:

| File | What it creates |
|---|---|
| `0001_schema.sql` | `profiles`, `records`, `audit_log` + constraints and indexes |
| `0002_functions_triggers.sql` | `is_admin()`, `updated_at`, auth→profile trigger, audit trigger, last-admin guard |
| `0003_rls.sql` | Row Level Security on every table + column-level grants |
| `0004_admin_summary.sql` | `admin_summary()` RPC (admin-only counters) |
| `0005_fixes.sql` | Role-guard fix (works with current Supabase), username normalisation, usernames immutable for end users. **Already deployed 0001–0004? Run just this one.** |

Sanity check in the SQL editor:

```sql
select tablename, rowsecurity from pg_tables where schemaname = 'public';
-- profiles / records / audit_log must all be true
```

## 3. Deploy the admin-users Edge Function

This is the **only** place the `service_role` key is used — it verifies the
caller's JWT, then their `profiles.role`, before touching the Auth admin API.

```bash
supabase functions deploy admin-users

# allowlist the origins that may call it (NO wildcard). Comma-separated.
supabase secrets set ALLOWED_ORIGINS="https://your-site.vercel.app,http://localhost:5173"
supabase secrets set USERNAME_EMAIL_DOMAIN="growtech.local"
```

`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are injected
by the platform automatically — never put them in the repo.

## 4. Configure the frontend

```bash
cp .env.example .env
# edit .env: SUPABASE_URL, SUPABASE_ANON_KEY, USERNAME_EMAIL_DOMAIN, OVERDUE_AFTER_DAYS
node scripts/build-config.mjs     # writes js/config.js
```

`js/config.js` is committed on purpose: it holds only the **public anon key**.
Every request is authorised by RLS, not by key secrecy. The build script refuses
to run if it detects a `service_role` key.

## 5. Create the first accounts

Password hashes from Flask cannot be migrated. Create fresh accounts with
generated strong passwords (`admin123` / `staff123` are explicitly rejected):

```bash
export SUPABASE_URL=https://<ref>.supabase.co
export SUPABASE_SERVICE_ROLE_KEY=<service-role-key>   # local shell only

python3 scripts/create_accounts.py
# prints the admin + staff usernames/passwords ONCE — store them safely
```

Sign in with a **username**, not an email: it maps to
`<username>@growtech.local` behind the scenes, so staff keep the old habit.

## 6. Migrate the four legacy records

```bash
python3 scripts/migrate_from_sqlite.py --db app.db --dry-run   # preview
python3 scripts/migrate_from_sqlite.py --db app.db             # insert
```

It backs the rows up to `legacy-records-backup.csv`, validates every row, maps
the camelCase columns to snake_case, links `created_by_username` to a profile
when one exists, and skips rows that already exist (safe to re-run).

## 7. Run it locally

ES modules need an HTTP origin (`file://` will not work):

```bash
python3 -m http.server 5173
# or: npx serve -l 5173
```

Open <http://localhost:5173>. Add `http://localhost:5173` to `ALLOWED_ORIGINS`
for the Edge Function, otherwise user management returns 403 by design.

## 8. Verify the connection

```bash
node scripts/check-supabase.mjs
```

Read-only: it never creates, changes or deletes a row. It checks that `.env` has
real values, that `js/config.js` was regenerated from it, that the project
answers, that `records` / `profiles` / `audit_log`, `admin_summary()` and the
`admin-users` function are all deployed, and that anonymous callers are refused.

To go further and prove sign-in, RLS and the admin checks, give it a throwaway
account (put these in `.env`, never in a commit):

```bash
SUPABASE_TEST_USER=admin
SUPABASE_TEST_PASSWORD=<that account's password>
```

then re-run `node scripts/check-supabase.mjs`.

It then signs in, confirms the profile row and role, proves records are readable
when signed in, that `admin_summary()` answers for an admin and is refused for
staff, that staff cannot delete, and that `audit_log` is admin-only.

```
[ok]   auth service reachable
[ok]   records table exists (RLS returned 0 rows to anon)
[ok]   signed in as admin (admin@growtech.local)
[ok]   profile row found — role: admin
[ok]   admin_summary() answered for the admin account
Summary: 14 ok, 1 warning(s), 0 failed, 0 skipped
```

Exit code is non-zero when anything failed, so it can gate a deploy. Running
Supabase locally (`supabase start`)? `SUPABASE_URL=http://127.0.0.1:54321`
works too.

---

## Deploying (Vercel)

1. Push this branch and import the repo in Vercel — it is a **static site**.
2. Build command: `node scripts/build-config.mjs` · Output directory: `.`
   (already set in `vercel.json`, together with security headers and a CSP).
3. **Environment variables** (Vercel → Settings → Environment Variables):
   `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `USERNAME_EMAIL_DOMAIN`,
   `OVERDUE_AFTER_DAYS`.
4. Supabase dashboard → **Authentication → URL Configuration**:
   - **Site URL:** `https://your-site.vercel.app`
   - **Redirect URLs:** add `https://your-site.vercel.app/**` and, for previews,
     `https://*-<team>.vercel.app/**`.
5. Re-run `supabase secrets set ALLOWED_ORIGINS=...` with the production domain.

Netlify and Render work the same way (static build, same env vars); only the
hosting config file differs.

---

## Repository hygiene (one-time)

An earlier commit tracked tool caches (`.npm/`, about 50 files and most of the
74 MB `.git`), `.supabase/telemetry.json` and, on the `legacy-baseline` branch,
the old `app.db` and `cookie*.txt`. `.gitignore` now covers the caches, but files
already tracked stay tracked until you untrack them:

```
git rm -r --cached .npm .supabase
git commit -m "chore: stop tracking tool caches"
```

`app.db` holds the original customer names and phone numbers and the old
`admin123`/`staff123` password hashes, and it is still in git history. If this
repository is public, make it **private** now, or purge the history
(`git filter-repo --path app.db --path-glob 'cookie*.txt' --invert-paths`) and
force-push. Either way, the old passwords are already replaced by new ones.

---


## How it fits together

```
index.html ─┐
admin.html ─┴─> js/records.js | js/admin.js     (page controllers)
                     │
                     ├─> js/api.js              data layer (only Supabase consumer)
                     │      └─> js/supabaseClient.js  → @supabase/supabase-js (ESM, pinned)
                     │      └─> supabase/functions/admin-users  (admin actions only)
                     ├─> js/auth.js             session gate
                     ├─> js/ui.js               toasts, confirm dialog, icons, skeletons
                     ├─> js/validate.js         phone / date / damaged-tray rules
                     ├─> js/csv.js              export quoting + import validation
                     └─> js/dates.js            readable dates, overdue maths
css/styles.css   design tokens, mobile-first layout, dark mode
css/print.css    print only the records table
```

Pages never call Supabase directly, so RLS rules, mapping and error messages
live in exactly one place.

### Responsive behaviour (verified at each width)

| Width | Records view |
|---|---|
| 360px | Stacked cards: name, tap-to-call phone, variety, trays, status badges, actions. Sticky bottom "Add record" bar. |
| 768px | Table with Customer (name + phone under it), Variety, Location, Taken, Trays, Returned, Status, Actions — fits with no sideways scrolling. |
| 1024px+ | Full table, all ten columns including Phone and Damaged, sticky header while the page scrolls. |
| Print | Records table only, phone under the name, no controls or action column. |

| | |
|---|---|
| [360px mobile](docs/screenshots/mobile-360.png) | [Add-record form](docs/screenshots/mobile-add-record.png) |
| [768px tablet](docs/screenshots/tablet-768.png) | [1280px desktop](docs/screenshots/desktop-1280.png) |
| [Dark mode](docs/screenshots/desktop-dark.png) | [Admin (desktop)](docs/screenshots/admin-1280.png) |
| [Admin (mobile)](docs/screenshots/admin-360.png) | [Print preview](docs/screenshots/print.png) |

Screenshots are captured from the demo build (identical markup and CSS, sample
data), with the demo banner hidden.


### Dependencies

One JavaScript library, loaded from a CDN as a pinned ESM build in
`js/supabaseClient.js`: `@supabase/supabase-js@2.45.4`. No npm install, no build
step, nothing to keep patching in `node_modules`. The Python scripts use the
standard library only; `scripts/build-demo.mjs` needs Node 18+ and nothing else.

The typeface (Poppins, 400/500/600) is bundled in `css/fonts/` under the SIL Open
Font License (`css/fonts/OFL.txt`), so there is no Google Fonts request and the
app looks the same offline, in a preview pane, or behind a strict CSP.

Dev-only, both optional: `pip install pglast` for `python3 scripts/lint-sql.py`
(parses the migrations with the real PostgreSQL grammar and audits RLS coverage,
policy roles and `SECURITY DEFINER` search paths — no database needed), and
`npx supabase@3` for `scripts/provision-supabase.sh`.

### Data model

`records` keeps the original meaning: one row per tray loan.

| Legacy | Supabase |
|---|---|
| `name` | `customer_name` |
| `phone` | `phone` (normalised to `07XXXXXXXX`) |
| `variety`, `location` | unchanged |
| `dateTaken` | `date_taken` |
| `traysTaken` | `trays_taken` (`check > 0`) |
| `dateReturned` | `date_returned` |
| `traysDamaged` | `trays_damaged` (`>= 0` and `<= trays_taken`) |
| `createdBy` | `created_by` (uuid) + `created_by_username` |
| `updatedAt` | `updated_at` (trigger) |

Extra constraints: `date_returned >= date_taken`, and `audit_log` keeps
old/new `jsonb` snapshots written by a trigger — real history, including
deletes, not just the latest row.

---

## Security notes

- **RLS everywhere.** Records: any signed-in user may select/insert; only admins
  may update/delete. `profiles`: users read their own row, admins read all.
  `audit_log`: admins read only, nobody can write it by hand.
- **No self-promotion.** `update(role)` on `profiles` is not granted to
  `authenticated`, and a trigger rejects role changes that do not come from the
  service role. Nobody can delete or demote the last admin.
- **Service-role key** exists only as an Edge Function secret. The browser never
  sees it; `js/config.js` holds the public anon key only.
- **No wildcard CORS.** The function allowlists origins from `ALLOWED_ORIGINS`.
- **XSS.** All record data is rendered with `textContent` via the `el()` helper;
  no user string is ever interpolated into `innerHTML`.
- **CSV.** Exports quote and escape every field and prefix `= + - @` cells with
  `'` to block formula injection. Imports validate each row and insert valid
  rows in a single batch, reporting the failed row numbers.
- No debug mode, no hardcoded secrets, no server to keep patched.

---

## Test checklist

- [ ] `node scripts/check-supabase.mjs` is green (setup, RLS, auth, function).
- [ ] `python3 scripts/lint-sql.py` is green (`pip install pglast` first).

Run through this after step 6 (and again after deploying).

**Auth**
- [ ] Sign in as **admin** on `index.html` → lands on the records page, name + ADMIN badge in the header.
- [ ] Open `admin.html` → dashboard loads without signing in again (shared session; no "Use Session" button).
- [ ] Sign in as **staff** → `admin.html` shows the "administrators only" message and no data.
- [ ] Sign out → returns to `index.html` signed out; refreshing `admin.html` shows the sign-in card.
- [ ] Wrong password → inline red message (no `alert()`).

**Records (as admin)**
- [ ] Add a record with a valid Kenyan phone (`0712 334 990`) → appears in the list, toast confirms.
- [ ] Try `0822…`, `072211445` (short), `trays taken = 0`, damaged > taken, return date before date taken → each shows an inline error under the field.
- [ ] Edit a record → **the Location field is pre-filled** (legacy bug: it wrote to `window.location`), change it, save, confirm the table updates.
- [ ] Delete a record → styled confirm dialog (not `confirm()`), row disappears.
- [ ] Filter chips All / Pending / Returned / Damaged change the list and the counts match.
- [ ] Search by name, phone, variety and location; then clear it.
- [ ] Sort by Customer, Taken, Trays, Returned, Damaged (desktop headers) and the mobile sort select.
- [ ] A pending record older than 14 days shows an "overdue" badge and highlighted row.
- [ ] As **staff**: no Edit/Delete buttons, and a direct API call to delete returns a permission error.

**CSV**
- [ ] Export → file opens in Excel/Sheets with correct columns and no shifted cells; a name containing a comma keeps one cell.
- [ ] Import that exported file back in → "Imported N records", no failed rows.
- [ ] Import a file with a bad phone, a missing variety and a blank name → summary lists the failed row numbers and skips only those rows.
- [ ] Import a file exported from the old app (camelCase headers) → accepted.

**Admin dashboard**
- [ ] Summary cards: users, records, pending returns, damaged trays (trays vs records labelled).
- [ ] Create a user with a weak password (`admin123`) → rejected inline.
- [ ] Create a staff user, change their role to admin (confirm dialog), reset their password, delete them.
- [ ] Audit trail shows insert / update / delete with the actor, the record and changed fields.

**Mobile layout (DevTools responsive, real device better)**
- [ ] **360px:** no horizontal scrolling anywhere; records appear as stacked cards with a tap-to-call phone link; sticky "Add record" bar at the bottom; the header fits the brand plus Admin / theme / sign-out.
- [ ] **360px:** form is single column, inputs are 16px (no iOS zoom on focus), every button is at least 44px tall.
- [ ] **768px:** switches to the table (phone shown under the customer name, Damaged folded into the "N damaged" badge); no horizontal scroll at page or card level.
- [ ] 1024px+: dashboard cards in one row, admin page two columns.
- [ ] Rotate to landscape on a phone: dialog stays inside the viewport, close button reachable.
- [ ] Dark mode (OS setting or the header toggle) keeps text readable.
- [ ] Tab through the page: focus rings are visible everywhere; screen reader labels announce icon-only buttons.
- [ ] Print preview: only the records table prints, with the nursery heading, no buttons, no action column and no duplicate phone column.

---

## Things that need your decision

1. **Overdue threshold** — currently 14 days (`OVERDUE_AFTER_DAYS`). Set your real
   turnaround target.
2. **Self-service password reset** — deliberately not built. Staff cannot reset
   their own password; an admin does it from the dashboard. If you add real email
   addresses later, Supabase can send reset links instead.
3. **Deleting a user** keeps their records but the audit trail shows only their
   username. Say if you would rather block deletion of anyone who created records.
4. **CSV import limit** — 2000 rows per file (one batched insert). Raise it if
   you routinely import more.
5. **`.env` values for production** — you must supply your own project URL, anon
   key and the Vercel domain for `ALLOWED_ORIGINS`.
