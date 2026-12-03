# Fixes applied to Growtech-Improved

## Must-do after pulling these changes
1. **Already deployed the database?** Run `supabase/migrations/0005_fixes.sql` (SQL Editor or `supabase db push`). New projects get it via `all-in-one.sql`.
2. Untrack the junk that was committed: `git rm -r --cached .npm .supabase && git commit -m "chore: stop tracking tool caches"`
3. `app.db` (customer names/phones + old admin123/staff123 hashes) is still in git history. Make the repo private, or purge it with `git filter-repo` (see README → Repository hygiene).

## Bugs fixed
| Where | Problem | Fix |
|---|---|---|
| `0002` guard_profile_role | Relied on the legacy `request.jwt.claim.role` setting; on current Supabase it can read empty, blocking the admin-users function and create_accounts.py from promoting anyone | 0005: also reads `request.jwt.claims` JSON and the DB role |
| `0002` handle_new_user | Stripped capital letters instead of lower-casing ("John" became "ohn") | 0005: lower-case first |
| `0003` profiles update policy | Users could rename themselves, then could never log in again (login maps username to email) | 0005: usernames immutable for end users |
| `scripts/build-config.mjs` | "service_role" check could never fire (the word is inside base64); a service-role key would have been written into browser code | Decodes the JWT role, blocks `sb_secret_` keys too; accepts 127.0.0.1 |
| `scripts/create_accounts.py` | Crashed with UnboundLocalError when an account already existed | Sets user_id |
| `scripts/provision-supabase.sh` | Final message printed a stray "1" | Proper message |
| `js/api.js` listRecords | Supabase returns at most 1000 rows, so lists and dashboard counters were silently wrong past that | Pages through all rows |
| `js/api.js` toError | Staff update/delete blocked by RLS showed a cryptic "Cannot coerce..." message | Clear permission message |
| `js/records.js` | A slow search response could overwrite newer results | Only the latest request updates the screen |
| `js/auth.js` | Sign-out in another tab was ignored if you signed in via the form on this page | Listener registered up front |
| `js/admin.js` | Loading skeletons stayed forever after a failed load; password errors appeared under the username field | Error states; errors on the right field |
| `js/dates.js` | Timestamps could show "24:05" at midnight | hourCycle h23 |
| `index.html`, `admin.html` | Missing favicon caused a 404 in the console | Inline CSP-safe favicon |
| `.gitignore` | `.npm/` and `.supabase/` were tracked (50 cache files, most of the 74 MB .git) | Ignored |

## Verified
- Syntax: every JS/MJS/Python/shell file passes.
- Headless-browser run of the demo build at 360px: sign in, edit (Location now fills), add, validation, search, admin page; no JS errors, no horizontal scroll.
- build-config key detection, create_accounts.py (mock Supabase) and the paging loop (fake 2,500-row client) were tested before/after.

## NOT verified (needs your real Supabase project)
- The SQL was reviewed but not executed (no Postgres here).
- The Edge Function and live Supabase calls were not run.
- Run `node scripts/check-supabase.mjs` with a test admin login to confirm RLS end to end.
