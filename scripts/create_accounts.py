#!/usr/bin/env python3
"""
Growtech Nurseries — create the first two accounts with NEW strong passwords.

Password hashes from the Flask app could not be migrated, and admin123/staff123
must never be reused. This script creates both accounts through the Supabase
Auth admin API (service-role key, run locally, never in the browser), generates
random passwords, and promotes the admin.

  export SUPABASE_URL=https://xxxx.supabase.co
  export SUPABASE_SERVICE_ROLE_KEY=...
  python3 scripts/create_accounts.py                 # create admin + staff
  python3 scripts/create_accounts.py --only admin    # just the admin
  python3 scripts/create_accounts.py --rotate-password --only staff

Usernames map to <username>@<domain> behind the scenes, so staff still sign in
with a plain username. Python stdlib only.
"""
from __future__ import annotations

import argparse
import json
import os
import secrets
import string
import sys
import time
import urllib.error
import urllib.request

# no ambiguous characters (0/O, 1/l/I) — these get read out over the phone
LETTERS = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ"
DIGITS = "23456789"
SYMBOLS = "!@#%^*-_+="
BLOCKED = ("admin123", "staff123", "password", "growtech")


def strong_password(length: int = 18) -> str:
    """Random password that always has letters, digits and a symbol."""
    alphabet = LETTERS + DIGITS + SYMBOLS
    while True:
        candidate = "".join(secrets.choice(alphabet) for _ in range(length))
        if (
            any(c in LETTERS for c in candidate)
            and any(c in DIGITS for c in candidate)
            and any(c in SYMBOLS for c in candidate)
            and not any(bad in candidate.lower() for bad in BLOCKED)
        ):
            return candidate


def request(method: str, url: str, key: str, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("apikey", key)
    req.add_header("Authorization", f"Bearer {key}")
    req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=30) as response:
            raw = response.read().decode() or "null"
            try:
                return response.status, json.loads(raw)
            except json.JSONDecodeError:
                return response.status, raw
    except urllib.error.HTTPError as error:
        raw = error.read().decode()
        try:
            return error.code, json.loads(raw)
        except json.JSONDecodeError:
            return error.code, raw
    except urllib.error.URLError as error:
        raise SystemExit(f"Cannot reach {url}: {error.reason}") from error


def find_user(url: str, key: str, email: str) -> dict | None:
    status, body = request("GET", f"{url}/auth/v1/admin/users?page=1&per_page=200", key)
    if status != 200:
        raise SystemExit(f"Could not list users ({status}): {body}")
    for user in body.get("users", []):
        if (user.get("email") or "").lower() == email.lower():
            return user
    return None


def profile_id(url: str, key: str, user_id: str, attempts: int = 6) -> str | None:
    """The trigger creates the profile row; give it a moment."""
    for _ in range(attempts):
        status, body = request(
            "GET", f"{url}/rest/v1/profiles?select=id,username&id=eq.{user_id}", key
        )
        if status == 200 and body:
            return body[0]["id"]
        time.sleep(0.5)
    return None


def ensure_account(url: str, key: str, username: str, domain: str, role: str,
                   rotate: bool) -> tuple[str, str]:
    email = f"{username}@{domain}"
    password = strong_password()
    existing = find_user(url, key, email)

    if existing and not rotate:
        print(f"  {username}: already exists ({email}) — password unchanged.")
        password = "(unchanged)"
        user_id = existing["id"]

    elif existing and rotate:
        status, body = request(
            "PUT", f"{url}/auth/v1/admin/users/{existing['id']}", key, {"password": password}
        )
        if status not in (200, 201):
            raise SystemExit(f"Could not rotate the password for {username}: {body}")
        print(f"  {username}: password rotated.")
        user_id = existing["id"]

    else:
        status, body = request(
            "POST",
            f"{url}/auth/v1/admin/users",
            key,
            {
                "email": email,
                "password": password,
                # auto-confirmed: the synthetic address never receives mail
                "email_confirm": True,
                "user_metadata": {"username": username},
            },
        )
        if status not in (200, 201):
            raise SystemExit(f"Could not create {username}: {body}")
        user_id = body["id"]
        print(f"  {username}: created.")

    if profile_id(url, key, user_id) is None:
        raise SystemExit(
            f"No profiles row appeared for {username}. Apply "
            "supabase/migrations/0002_functions_triggers.sql first."
        )

    status, body = request(
        "PATCH", f"{url}/rest/v1/profiles?id=eq.{user_id}", key, {"role": role}
    )
    if status not in (200, 204):
        raise SystemExit(f"Could not set the role for {username}: {body}")
    print(f"  {username}: role = {role}")

    return username, password


def main() -> int:
    parser = argparse.ArgumentParser(description="Create Growtech admin/staff accounts.")
    parser.add_argument("--admin-username", default="admin")
    parser.add_argument("--staff-username", default="staff")
    parser.add_argument("--domain", default=os.environ.get("USERNAME_EMAIL_DOMAIN", "growtech.local"))
    parser.add_argument(
        "--only", choices=["admin", "staff", "both"], default="both",
        help="which account(s) to create",
    )
    parser.add_argument(
        "--rotate-password", action="store_true",
        help="replace the password of an existing account",
    )
    args = parser.parse_args()

    url = (os.environ.get("SUPABASE_URL") or "").rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or ""
    if not url or not key:
        raise SystemExit("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.")

    print("Creating accounts…")
    results: list[tuple[str, str, str]] = []

    if args.only in ("admin", "both"):
        username, password = ensure_account(
            url, key, args.admin_username, args.domain, "admin", args.rotate_password
        )
        results.append((username, password, "admin"))

    if args.only in ("staff", "both"):
        username, password = ensure_account(
            url, key, args.staff_username, args.domain, "staff", args.rotate_password
        )
        results.append((username, password, "staff"))

    print("\n" + "=" * 62)
    print(" NEW CREDENTIALS — shown once, share them privately")
    print("=" * 62)
    for username, password, role in results:
        print(f"  {role:5s} username: {username}")
        print(f"        password: {password}")
        print("        ---------------------------------------------------")
    print("  Sign in with the USERNAME only (no email address needed).")
    print("  Change these passwords from the admin dashboard before go-live.")
    print("=" * 62)
    return 0


if __name__ == "__main__":
    sys.exit(main())
