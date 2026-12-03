#!/usr/bin/env python3
"""Growtech Nurseries — static checks for the SQL migrations.

Postgres is not installed in most checkouts (and Supabase runs it for you), so
this parses the migrations with the real PostgreSQL grammar and audits the
security rules that matter on Supabase. It never connects to a database.

    pip install pglast        # one-off, dev only
    python3 scripts/lint-sql.py

Checks
  1. every file parses (syntax), and reports what it creates
  2. every table has "alter table ... enable row level security"
  3. every table has at least one policy, and policies name a role
  4. every SECURITY DEFINER function pins search_path (privilege-escalation
     guard: without it a caller can shadow objects)
  5. no policy is written for the `anon` role (everything is signed-in only)
  6. the audit trigger exists, so history is real rather than "latest row"

Exit code is 1 when a check fails.
"""
from __future__ import annotations

import sys
from pathlib import Path

try:
    from pglast import enums, parse_sql
    from pglast.visitors import Visitor
except ImportError:  # pragma: no cover
    sys.exit("pglast is not installed. Run:  pip install pglast")

ROOT = Path(__file__).resolve().parent.parent
MIGRATIONS = sorted((ROOT / "supabase" / "migrations").glob("*.sql"))

failures: list[str] = []
notes: list[str] = []


def fail(message: str) -> None:
    failures.append(message)
    print(f"[FAIL] {message}")


def ok(message: str) -> None:
    print(f"[ok]   {message}")


def note(message: str) -> None:
    notes.append(message)
    print(f"[note] {message}")


class Collector(Visitor):
    """Collects the objects this project cares about from a parsed statement."""

    def __init__(self) -> None:
        super().__init__()
        self.tables: list[str] = []
        self.rls: list[str] = []
        self.policies: list[tuple[str, str, list[str]]] = []
        self.functions: list[tuple[str, bool, bool]] = []  # name, is definer, pins search_path
        self.triggers: list[tuple[str, str, str]] = []     # table, trigger, function

    def visit_CreateStmt(self, ancestors, node):
        self.tables.append(node.relation.relname)

    def visit_AlterTableStmt(self, ancestors, node):
        if any(cmd.subtype == enums.AlterTableType.AT_EnableRowSecurity for cmd in node.cmds):
            self.rls.append(node.relation.relname)

    def visit_CreatePolicyStmt(self, ancestors, node):
        roles = [getattr(role, "rolename", str(role)) for role in (node.roles or [])]
        self.policies.append((node.table.relname, node.policy_name, roles))

    def visit_CreateFunctionStmt(self, ancestors, node):
        options = {option.defname: option.arg for option in (node.options or [])}
        security = options.get("security")
        is_definer = bool(getattr(security, "boolval", False))
        pinned = getattr(options.get("set"), "name", None) == "search_path"
        self.functions.append((node.funcname[-1].sval, is_definer, pinned))

    def visit_CreateTrigStmt(self, ancestors, node):
        self.triggers.append(
            (node.relation.relname, node.trigname, ".".join(part.sval for part in node.funcname))
        )


def main() -> int:
    if not MIGRATIONS:
        sys.exit("No migrations found in supabase/migrations/")

    print("SQL checks — supabase/migrations")
    print("=" * 60)

    tables: dict[str, set[str]] = {}
    policies: list[tuple[str, str, list[str]]] = []  # table, name, roles
    rls_enabled: set[str] = set()
    definer_functions: list[tuple[str, bool]] = []   # name, sets search_path
    triggers: list[tuple[str, str]] = []             # table, function

    for path in MIGRATIONS:
        sql = path.read_text(encoding="utf-8")
        try:
            statements = parse_sql(sql)
        except Exception as error:  # noqa: BLE001 - pglast raises its own types
            fail(f"{path.name}: does not parse — {error}")
            continue

        collector = Collector()
        for statement in statements:
            collector(statement)

        created = (
            [f"table {name}" for name in collector.tables]
            + [f"rls on {name}" for name in collector.rls]
            + [f"policy {name}" for _, name, _ in collector.policies]
            + [f"function {name}" for name, _, _ in collector.functions]
            + [f"trigger {name}" for _, name, _ in collector.triggers]
        )

        for name in collector.tables:
            tables.setdefault(name, set())
        for name in collector.rls:
            rls_enabled.add(name)
        policies.extend(collector.policies)
        definer_functions.extend((name, pins) for name, definer, pins in collector.functions if definer)
        triggers.extend((table, function) for table, _, function in collector.triggers)

        ok(f"{path.name}: {len(statements)} statement(s) parse — {', '.join(created) or 'no objects'}")

    print()

    # 2 + 3: RLS on every table, with at least one role-scoped policy
    for table in sorted(tables):
        if table not in rls_enabled:
            fail(f"{table}: row level security is never enabled")
        table_policies = [p for p in policies if p[0] == table]
        if not table_policies:
            fail(f"{table}: no policies — the table is unreachable for everyone")
        else:
            ok(f"{table}: RLS enabled, {len(table_policies)} policy/ies")

    for table, name, roles in policies:
        if not roles:
            fail(f"policy {name} on {table} has no role clause")
        elif any(role.lower() in {"anon", "public"} for role in roles):
            fail(f"policy {name} on {table} targets {roles} — the app is signed-in only")

    # 4: SECURITY DEFINER must pin search_path
    for name, pins in definer_functions:
        if pins:
            ok(f"function {name}(): SECURITY DEFINER with a pinned search_path")
        else:
            fail(f"function {name}(): SECURITY DEFINER without search_path")

    # 6: the record history has to come from a trigger
    audit_triggers = [t for t in triggers if t[0] == "records"]
    if any("audit" in function for _, function in audit_triggers):
        ok(f"records: {len(audit_triggers)} trigger(s), audit trigger present")
    else:
        fail("records: no audit trigger — the audit trail would be empty")

    print()
    print("=" * 60)
    if failures:
        print(f"{len(failures)} check(s) failed")
        return 1
    print(f"All checks passed ({len(tables)} tables, {len(policies)} policies, {len(definer_functions)} definer functions)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
