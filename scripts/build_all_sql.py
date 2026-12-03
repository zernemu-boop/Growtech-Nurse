#!/usr/bin/env python3
"""Growtech Nurseries — build supabase/all-in-one.sql from the migrations.

The SQL editor route needs one paste, not four files. This concatenates
supabase/migrations/*.sql in filename order and writes the result to
supabase/all-in-one.sql, with a header that says where it came from.

    python3 scripts/build_all_sql.py            # write the file
    python3 scripts/build_all_sql.py --check    # fail if it is out of date

Stdlib only.
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MIGRATIONS = ROOT / "supabase" / "migrations"
TARGET = ROOT / "supabase" / "all-in-one.sql"

HEADER = """-- =============================================================================
-- Growtech Nurseries — complete schema, ready for the Supabase SQL editor.
--
-- This is supabase/migrations/*.sql concatenated in order, nothing more:
--   0001_schema.sql  tables, constraints, indexes
--   0002_functions_triggers.sql  triggers, audit trail, RLS helpers
--   0003_rls.sql  row level security policies
--   0004_admin_summary.sql  the admin dashboard's summary function
--   0005_fixes.sql  role-guard fix, username normalisation, immutable usernames
--
-- Paste the whole file into Supabase → SQL Editor → New query → Run, on a fresh
-- project, once. It is not idempotent for policies: re-running it errors on the
-- second pass, which is your signal that the schema is already there.
--
-- Regenerate after changing any migration:
--   python3 scripts/build_all_sql.py
-- =============================================================================
"""


def render() -> str:
    files = sorted(MIGRATIONS.glob("*.sql"))
    if not files:
        sys.exit(f"No migrations found in {MIGRATIONS}")
    parts = [HEADER]
    for path in files:
        parts.append(
            "\n-- ---------------------------------------------------------------------------\n"
            f"-- {path.name}\n"
            "-- ---------------------------------------------------------------------------\n"
        )
        parts.append(path.read_text(encoding="utf-8").rstrip() + "\n")
    return "".join(parts)


def main(argv: list[str]) -> int:
    rendered = render()
    if "--check" in argv:
        current = TARGET.read_text(encoding="utf-8") if TARGET.exists() else ""
        if current != rendered:
            print("supabase/all-in-one.sql is out of date — run python3 scripts/build_all_sql.py")
            return 1
        print("supabase/all-in-one.sql is up to date")
        return 0

    TARGET.write_text(rendered, encoding="utf-8")
    migrations = len(list(MIGRATIONS.glob("*.sql")))
    print(f"wrote {TARGET.relative_to(ROOT)} ({len(rendered):,} bytes from {migrations} migrations)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
