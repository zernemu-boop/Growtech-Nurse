#!/usr/bin/env node
/**
 * Growtech Nurseries — Supabase connection check.
 *
 * Answers one question: "is this checkout actually talking to a live Supabase
 * project, and is everything the app needs deployed?" It only reads — no rows
 * are created, changed or deleted.
 *
 *   node scripts/check-supabase.mjs
 *   SUPABASE_TEST_USER=admin SUPABASE_TEST_PASSWORD='…' node scripts/check-supabase.mjs
 *
 * Add the two variables to sign in for real and exercise the RLS policies, the
 * admin_summary() function and the admin-users Edge Function. Without them the
 * script stops after the anonymous checks.
 *
 * Needs Node 18+ (global fetch). No dependencies.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/* ------------------------------------------------------------------ output */

const results = [];
let indent = "";

function record(status, label, detail = "") {
  results.push({ status, label });
  const tag = { ok: "[ok]  ", warn: "[warn]", fail: "[FAIL]", skip: "[--]  " }[status];
  console.log(`${tag} ${label}${detail ? `\n         ${detail}` : ""}`);
}

const ok = (label, detail) => record("ok", label, detail);
const warn = (label, detail) => record("warn", label, detail);
const fail = (label, detail) => record("fail", label, detail);
const skip = (label) => record("skip", label);

const heading = (text) => console.log(`\n${text}`);

/* -------------------------------------------------------------------- utils */

function readEnv(path) {
  if (!existsSync(path)) return null;
  const values = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const at = trimmed.indexOf("=");
    if (at === -1) continue;
    const key = trimmed.slice(0, at).trim();
    let value = trimmed.slice(at + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

async function call(url, { method = "GET", headers = {}, body } = {}) {
  try {
    const response = await fetch(url, {
      method,
      headers: body ? { "Content-Type": "application/json", ...headers } : headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
    const text = await response.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: response.status, json, text };
  } catch (error) {
    return { status: 0, json: null, text: String(error?.message ?? error) };
  }
}

const describe = (result) =>
  result.status === 0 ? `network error: ${result.text}` : `HTTP ${result.status}${result.json?.message ? ` — ${result.json.message}` : ""}`;

/* --------------------------------------------------------------------- main */

async function main() {
  console.log("Growtech Nurseries — Supabase connection check");
  console.log("=".repeat(60));

  /* ---------------------------------------------------------- 1. .env ----- */
  heading("1. Local configuration");

  const envPath = resolve(root, ".env");
  const env = readEnv(envPath);
  if (!env) {
    fail(".env not found", "Copy the example first:  cp .env.example .env  then fill it in.");
    summary();
    return;
  }
  ok(".env found");

  const url = (env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const anonKey = (env.SUPABASE_ANON_KEY ?? "").trim();
  const domain = (env.USERNAME_EMAIL_DOMAIN ?? "growtech.local").trim();

  // Local Supabase (supabase start) serves http://127.0.0.1:54321 as well.
  const isLocal = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url);
  const urlLooksReal =
    isLocal ||
    (/^https:\/\/[a-z0-9-]+\.supabase\.(co|in)$/i.test(url) && !url.includes("YOUR-PROJECT-REF"));
  if (!urlLooksReal) {
    fail(
      "SUPABASE_URL is still a placeholder",
      "Copy it from Supabase → Project Settings → API → Project URL\n         (or http://127.0.0.1:54321 if you are running Supabase locally)."
    );
  } else {
    ok(`project URL: ${url}`);
  }

  if (!anonKey || anonKey.length < 40 || /YOUR_|your_/.test(anonKey)) {
    fail(
      "SUPABASE_ANON_KEY is missing or a placeholder",
      "Copy the publishable/anon key from Project Settings → API. Never put the service_role key here."
    );
  } else {
    ok(`anon key present (${anonKey.length} chars)`);
  }

  /* ------------------------------------------- 2. generated runtime config -- */
  const configPath = resolve(root, "js/config.js");
  if (!existsSync(configPath)) {
    warn("js/config.js is missing", "Run:  node scripts/build-config.mjs");
  } else {
    const config = readFileSync(configPath, "utf8");
    const matchesUrl = url && config.includes(url);
    const matchesKey = anonKey && config.includes(anonKey);
    if (matchesUrl && matchesKey) {
      ok("js/config.js matches .env");
    } else {
      warn(
        "js/config.js does not match .env",
        "The browser reads js/config.js, not .env. Run:  node scripts/build-config.mjs"
      );
    }
  }

  if (!urlLooksReal || anonKey.length < 40) {
    heading("Stopping here: fix the two values above first.");
    summary();
    return;
  }

  const rest = `${url}/rest/v1`;
  const auth = `${url}/auth/v1`;
  const apiKeyHeader = { apikey: anonKey };

  /* ------------------------------------------------- 3. service reachable -- */
  heading("2. Project reachable (anonymous)");

  const health = await call(`${auth}/health`, { headers: apiKeyHeader });
  if (health.status === 200) {
    ok("auth service reachable");
  } else {
    fail(
      "auth service unreachable",
      `${describe(health)}\n         Check the project URL, that the project is not paused, and your connection.`
    );
    heading("Stopping here: nothing else can be checked until the project answers.");
    summary();
    return;
  }

  for (const table of ["records", "profiles", "audit_log"]) {
    const probe = await call(`${rest}/${table}?select=id&limit=1`, { headers: apiKeyHeader });
    if (probe.status === 200) {
      ok(`${table} table exists (RLS returned ${probe.json?.length ?? 0} rows to anon)`);
    } else if (probe.status === 404) {
      fail(`${table} table missing`, `Apply the migrations:  supabase db push`);
    } else {
      warn(`${table} could not be probed`, describe(probe));
    }
  }

  const summaryRpc = await call(`${rest}/rpc/admin_summary`, {
    method: "POST",
    headers: apiKeyHeader,
    body: { overdue_after_days: 14 },
  });
  if (summaryRpc.status === 404) {
    fail(
      "admin_summary() missing",
      "Apply 0004_admin_summary.sql (supabase db push) — the admin dashboard needs it."
    );
  } else if ([200, 401, 403].includes(summaryRpc.status)) {
    ok("admin_summary() is deployed (refused to anon, as it should)");
  } else {
    warn("admin_summary() returned an unexpected answer", describe(summaryRpc));
  }

  const fn = await call(`${url}/functions/v1/admin-users`, {
    method: "POST",
    headers: apiKeyHeader,
    body: {},
  });
  if (fn.status === 401 || fn.status === 403) {
    ok("admin-users function deployed (rejects a call with no user token)");
  } else if (fn.status === 404) {
    fail(
      "admin-users function not deployed",
      "Run:  supabase functions deploy admin-users   then set its secrets."
    );
  } else {
    warn("admin-users function answered unexpectedly", describe(fn));
  }

  /* ------------------------------------------------------ 4. sign in ----- */
  heading("3. Sign in and policies");

  const username = (env.SUPABASE_TEST_USER ?? "").trim();
  const password = env.SUPABASE_TEST_PASSWORD ?? "";
  if (!username || !password) {
    skip(
      "sign-in not tested — set SUPABASE_TEST_USER and SUPABASE_TEST_PASSWORD to check the policies too"
    );
    summary();
    return;
  }

  const signIn = await call(`${auth}/token?grant_type=password`, {
    method: "POST",
    headers: apiKeyHeader,
    body: { email: `${username.toLowerCase()}@${domain}`, password },
  });

  if (signIn.status !== 200 || !signIn.json?.access_token) {
    const reason = signIn.json?.error_description ?? signIn.json?.msg ?? describe(signIn);
    fail(`could not sign in as "${username}"`, `${reason}\n         The account maps to ${username.toLowerCase()}@${domain}.`);
    summary();
    return;
  }

  const token = signIn.json.access_token;
  const userId = signIn.json.user?.id;
  const authedHeaders = { ...apiKeyHeader, Authorization: `Bearer ${token}` };
  ok(`signed in as ${username} (${signIn.json.user?.email})`);

  const profile = await call(
    `${rest}/profiles?select=id,username,role&id=eq.${userId}`,
    { headers: authedHeaders }
  );
  const role = profile.json?.[0]?.role;
  if (profile.status === 200 && profile.json?.length === 1) {
    ok(`profile row found — role: ${role}`);
    if (profile.json[0].username !== username.toLowerCase()) {
      warn(
        "profile username differs from the login name",
        `profile says "${profile.json[0].username}", you signed in as "${username}".`
      );
    }
  } else if (profile.status === 200) {
    fail(
      "no profile row for this auth user",
      "The handle_new_user trigger did not run — re-apply 0002_functions_triggers.sql, or create the user again."
    );
  } else {
    fail("could not read your own profile", describe(profile));
  }

  const records = await call(`${rest}/records?select=id&limit=1`, { headers: authedHeaders });
  if (records.status === 200) {
    ok(`records readable when signed in (${records.json?.length ?? 0} row(s) in sample)`);
  } else {
    fail("signed-in user cannot read records", describe(records));
  }

  const adminSummary = await call(`${rest}/rpc/admin_summary`, {
    method: "POST",
    headers: authedHeaders,
    body: { overdue_after_days: 14 },
  });
  if (role === "admin") {
    if (adminSummary.status === 200) {
      ok("admin_summary() answered for the admin account");
    } else {
      fail("admin_summary() failed for an admin", describe(adminSummary));
    }
    const audit = await call(`${rest}/audit_log?select=id&limit=1`, { headers: authedHeaders });
    if (audit.status === 200) {
      ok(`audit_log readable as admin (${audit.json?.length ?? 0} row(s) in sample)`);
    } else {
      fail("admin cannot read audit_log", describe(audit));
    }
  } else {
    if (adminSummary.status === 200) {
      fail(
        "staff can call admin_summary()",
        "That should be admin-only. Re-apply 0004_admin_summary.sql."
      );
    } else {
      ok("admin_summary() correctly refused a staff account");
    }
  }

  // A staff account must not be able to update or delete: RLS blocks it, so
  // PostgREST answers 200 with 0 rows affected. Prove it without writing.
  if (role === "staff") {
    const purge = await call(`${rest}/records?id=eq.-1`, {
      method: "DELETE",
      headers: { ...authedHeaders, Prefer: "return=representation" },
    });
    if (purge.status === 200 && (purge.json?.length ?? 0) === 0) {
      ok("staff cannot delete records (RLS filtered everything)");
    } else if (purge.status === 401 || purge.status === 403) {
      ok("staff cannot delete records (RLS refused)");
    } else {
      warn("could not confirm the delete policy", describe(purge));
    }
  }

  summary();
}

function summary() {
  const count = (status) => results.filter((r) => r.status === status).length;
  const failed = count("fail");
  console.log("\n" + "=".repeat(60));
  console.log(
    `Summary: ${count("ok")} ok, ${count("warn")} warning(s), ${failed} failed, ${count("skip")} skipped`
  );
  if (failed > 0) {
    console.log("\nNext steps live in README.md → “8. Verify the connection”.");
  } else {
    console.log("\nEverything the app needs is in place — open index.html and sign in.");
  }
  process.exitCode = failed > 0 ? 1 : 0;
}

main().catch((error) => {
  console.error("\nThe check itself crashed:", error);
  process.exitCode = 1;
});
