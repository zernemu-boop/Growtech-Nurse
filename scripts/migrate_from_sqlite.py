#!/usr/bin/env python3
"""
Growtech Nurseries — one-time migration: legacy SQLite (app.db) -> Supabase.

Reads the four legacy records (table `records` with camelCase columns) and
inserts them into public.records through the PostgREST API using the
SERVICE-ROLE key. Run it once, from your machine, after the migrations have been
applied. It is safe to run twice: rows that already exist are skipped.

  export SUPABASE_URL=https://xxxx.supabase.co
  export SUPABASE_SERVICE_ROLE_KEY=...        # never commit or ship this
  python3 scripts/migrate_from_sqlite.py --db app.db --dry-run
  python3 scripts/migrate_from_sqlite.py --db app.db

What it does
  * backs the legacy rows up to legacy-records-backup.csv
  * maps  name->customer_name, dateTaken->date_taken, traysTaken->trays_taken,
          dateReturned->date_returned, traysDamaged->trays_damaged,
          createdBy->created_by_username (+ created_by when that username exists)
  * validates every row with the same rules as the app and reports failures
  * password hashes cannot be migrated: create fresh accounts with
    scripts/create_accounts.py

Python stdlib only (urllib, json, sqlite3, csv) — no requirements.txt needed.
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import sqlite3
import sys
import urllib.error
import urllib.request
from datetime import date, datetime

TODAY = date.today()


# --------------------------------------------------------------------- helpers
def log(message: str) -> None:
    print(message)


def normalize_phone(raw: str | None) -> tuple[str | None, str | None]:
    """Returns (normalized, error). Mirrors js/validate.js normalizePhone()."""
    compact = "".join(ch for ch in str(raw or "").strip() if ch not in " ()-.")
    if not compact:
        return None, "phone is required"
    digits = compact.replace("+", "")
    if len(compact) == 10 and compact[0] == "0" and compact[1] in "71":
        return compact, None
    if compact.startswith("+254") and len(compact) == 13 and compact[4] in "71":
        return "0" + compact[4:], None
    if digits.startswith("254") and len(digits) == 12 and digits[3] in "71":
        return "0" + digits[3:], None
    return compact, "phone does not match +254 / 07xx / 01xx"


def parse_date(raw, field: str) -> tuple[str | None, str | None]:
    """Accepts YYYY-MM-DD, DD/MM/YYYY and YYYY/MM/DD; returns ISO or an error."""
    text = str(raw or "").strip()
    if not text:
        return None, None
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%Y/%m/%d"):
        try:
            parsed = datetime.strptime(text, fmt).date()
        except ValueError:
            continue
        if parsed > TODAY:
            return parsed.isoformat(), f"{field} is in the future"
        return parsed.isoformat(), None
    return text, f"{field} is not a recognised date"


def to_int(raw, field: str) -> tuple[int | None, str | None]:
    text = str(raw if raw is not None else "").strip()
    if text == "":
        return 0 if field == "trays_damaged" else None, (
            None if field == "trays_damaged" else f"{field} is required"
        )
    try:
        value = int(float(text))
    except ValueError:
        return None, f"{field} is not a number"
    return value, None


def validate(row: dict) -> list[str]:
    errors: list[str] = []

    if not str(row.get("customer_name") or "").strip():
        errors.append("customer_name is required")
    if not str(row.get("variety") or "").strip():
        errors.append("variety is required")

    phone, phone_error = normalize_phone(row.get("phone"))
    if phone_error:
        errors.append(phone_error)
    else:
        row["phone"] = phone

    taken, taken_error = parse_date(row.get("date_taken"), "date_taken")
    if taken_error:
        errors.append(taken_error)
    if not taken:
        errors.append("date_taken is required")
    row["date_taken"] = taken

    returned, returned_error = parse_date(row.get("date_returned"), "date_returned")
    if returned_error:
        errors.append(returned_error)
    row["date_returned"] = returned

    trays, trays_error = to_int(row.get("trays_taken"), "trays_taken")
    if trays_error:
        errors.append(trays_error)
    elif trays is None or trays < 1:
        errors.append("trays_taken must be at least 1")
    row["trays_taken"] = trays

    damaged, damaged_error = to_int(row.get("trays_damaged"), "trays_damaged")
    if damaged_error:
        errors.append(damaged_error)
    if damaged is not None and damaged < 0:
        errors.append("trays_damaged cannot be negative")
    if damaged is not None and trays is not None and damaged > trays:
        errors.append("trays_damaged is greater than trays_taken")
    row["trays_damaged"] = damaged or 0

    if taken and returned and returned < taken:
        errors.append("date_returned is before date_taken")

    return errors


def api_request(method: str, url: str, key: str, body=None, prefer: str | None = None):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(url, data=data, method=method)
    request.add_header("apikey", key)
    request.add_header("Authorization", f"Bearer {key}")
    request.add_header("Content-Type", "application/json")
    if prefer:
        request.add_header("Prefer", prefer)
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            raw = response.read().decode() or "null"
            return response.status, json.loads(raw)
    except urllib.error.HTTPError as error:
        return error.code, error.read().decode()
    except urllib.error.URLError as error:
        raise SystemExit(f"Cannot reach {url}: {error.reason}") from error


# ------------------------------------------------------------------------ main
def main() -> int:
    parser = argparse.ArgumentParser(description="Migrate Growtech records from SQLite to Supabase.")
    parser.add_argument("--db", default="app.db", help="path to the legacy SQLite file")
    parser.add_argument("--dry-run", action="store_true", help="validate and print, insert nothing")
    parser.add_argument("--backup", default="legacy-records-backup.csv", help="CSV backup path")
    parser.add_argument("--strict", action="store_true", help="abort if any row fails validation")
    parser.add_argument(
        "--username-domain",
        default=os.environ.get("USERNAME_EMAIL_DOMAIN", "growtech.local"),
        help="synthetic email domain used for usernames (unused here, kept for clarity)",
    )
    args = parser.parse_args()

    if not os.path.exists(args.db):
        raise SystemExit(f"SQLite file not found: {args.db}")

    url = (os.environ.get("SUPABASE_URL") or "").rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or ""
    if not args.dry_run and (not url or not key):
        raise SystemExit(
            "Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first "
            "(the service-role key is required because RLS blocks anonymous writes)."
        )

    # ---- read legacy rows ---------------------------------------------------
    connection = sqlite3.connect(args.db)
    connection.row_factory = sqlite3.Row
    try:
        rows = [dict(row) for row in connection.execute(
            "SELECT * FROM records ORDER BY id"
        ).fetchall()]
    except sqlite3.Error as error:
        raise SystemExit(f"Could not read the legacy records table: {error}") from error
    finally:
        connection.close()

    if not rows:
        log("No legacy records found — nothing to migrate.")
        return 0

    # ---- back up ------------------------------------------------------------
    backup_columns = ["id", "name", "phone", "variety", "location", "dateTaken",
                      "traysTaken", "dateReturned", "traysDamaged", "createdBy"]
    with open(args.backup, "w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=backup_columns, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)
    log(f"Backed up {len(rows)} legacy rows to {args.backup}")

    # ---- map + validate -----------------------------------------------------
    profile_ids: dict[str, str] = {}
    existing: set[tuple[str, str, str]] = set()

    if not args.dry_run:
        status, profiles = api_request(
            "GET",
            f"{url}/rest/v1/profiles?select=id,username",
            key,
        )
        if status != 200:
            raise SystemExit(f"Could not read profiles ({status}): {profiles}")
        profile_ids = {item["username"]: item["id"] for item in profiles}

        status, current = api_request(
            "GET",
            f"{url}/rest/v1/records?select=customer_name,phone,date_taken",
            key,
        )
        if status != 200:
            raise SystemExit(f"Could not read existing records ({status}): {current}")
        existing = {
            (item["customer_name"], item["phone"], item["date_taken"]) for item in current
        }

    mapped: list[dict] = []
    failures: list[tuple[int, list[str]]] = []

    for row in rows:
        record = {
            "customer_name": str(row.get("name") or "").strip(),
            "phone": row.get("phone"),
            "variety": str(row.get("variety") or "").strip(),
            "location": (str(row.get("location")).strip() if row.get("location") else None),
            "date_taken": row.get("dateTaken"),
            "trays_taken": row.get("traysTaken"),
            "date_returned": row.get("dateReturned"),
            "trays_damaged": row.get("traysDamaged"),
            "created_by_username": (row.get("createdBy") or None),
        }
        errors = validate(record)
        if errors:
            failures.append((row["id"], errors))
            continue
        if record.get("created_by_username") in profile_ids:
            record["created_by"] = profile_ids[record["created_by_username"]]
        mapped.append(record)

    log(f"\n{len(mapped)} of {len(rows)} rows are ready to migrate.")
    if failures:
        log(f"{len(failures)} row(s) failed validation:")
        for legacy_id, errors in failures:
            log(f"  legacy id {legacy_id}: {'; '.join(errors)}")
        if args.strict:
            log("\n--strict: aborting without inserting anything.")
            return 1

    if args.dry_run:
        log("\nDry run — nothing was written. Payload preview:")
        for record in mapped:
            log("  " + json.dumps(record, ensure_ascii=False))
        return 0

    # ---- insert ------------------------------------------------------------
    to_insert = [
        record for record in mapped
        if (record["customer_name"], record["phone"], record["date_taken"]) not in existing
    ]
    skipped = len(mapped) - len(to_insert)
    if skipped:
        log(f"{skipped} row(s) already exist in Supabase and were skipped.")

    if not to_insert:
        log("Nothing new to insert. Migration complete.")
        return 0

    status, response = api_request(
        "POST",
        f"{url}/rest/v1/records",
        key,
        body=to_insert,
        prefer="return=representation",
    )
    if status not in (200, 201):
        raise SystemExit(f"Insert failed ({status}): {response}")

    log(f"Inserted {len(response)} record(s) into Supabase.")
    log("\nDone. The audit_log now has one 'insert' row per migrated record, written by")
    log("the database trigger with the actor recorded as service_role.")
    log("Next: python3 scripts/create_accounts.py (fresh admin + staff credentials).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
