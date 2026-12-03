/**
 * Growtech Nurseries — data layer.
 *
 * Every page talks to this module; nothing outside js/supabaseClient.js
 * imports the Supabase SDK. All records are mapped to camelCase view models so
 * the legacy field names (dateTaken, traysTaken, ...) keep their meaning.
 */
import { supabase, supabaseConfig, isConfigured } from "./supabaseClient.js";

export { isConfigured, supabaseConfig };

const TABLE = "records";
const ADMIN_FUNCTION = supabaseConfig.adminFunctionUrl;

/* ------------------------------------------------------------------ helpers */

function requireClient() {
  if (!supabase) {
    throw new Error(
      "Supabase is not configured yet. Add SUPABASE_URL and SUPABASE_ANON_KEY to .env and run `node scripts/build-config.mjs`."
    );
  }
  return supabase;
}

const CONSTRAINT_MESSAGES = {
  records_damaged_within_taken: "Damaged trays cannot be more than the trays taken.",
  records_return_after_taken: "The return date cannot be before the date taken.",
  records_trays_taken_check: "Trays taken must be at least 1.",
  records_trays_damaged_check: "Damaged trays cannot be negative.",
  records_customer_name_check: "Customer name is required.",
  records_phone_check: "Phone number is required.",
  records_variety_check: "Variety is required.",
};

function toError(error) {
  if (!error) return new Error("Unknown error");
  if (error.code === "42501" || /permission denied|row-level security/i.test(error.message ?? "")) {
    return new Error("You do not have permission to do that.");
  }
  // .update()/.delete() + .single() on a row RLS hides returns zero rows.
  if (error.code === "PGRST116") {
    return new Error("That record was not changed. You may not have permission, or it no longer exists.");
  }
  if (error.code === "PGRST301" || /jwt/i.test(error.message ?? "")) {
    return new Error("Your session has expired. Please sign in again.");
  }
  for (const [constraint, message] of Object.entries(CONSTRAINT_MESSAGES)) {
    if ((error.message ?? "").includes(constraint)) return new Error(message);
  }
  if (/Failed to fetch|NetworkError/i.test(error.message ?? "")) {
    return new Error("Network problem — check your connection and try again.");
  }
  return new Error(error.message || "Something went wrong.");
}

function toEmail(username) {
  return `${String(username).trim().toLowerCase()}@${supabaseConfig.usernameEmailDomain}`;
}

function toUsername(email) {
  return String(email ?? "").split("@")[0];
}

/** DB row → view model (legacy camelCase names preserved). */
export function toRecord(row) {
  return {
    id: row.id,
    customerName: row.customer_name,
    phone: row.phone,
    variety: row.variety,
    location: row.location ?? "",
    dateTaken: row.date_taken,
    traysTaken: row.trays_taken,
    dateReturned: row.date_returned,
    traysDamaged: row.trays_damaged,
    createdBy: row.created_by,
    createdByUsername: row.created_by_username ?? "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** View model → DB columns. Author columns are set by a trigger, never here. */
function toRow(record) {
  return {
    customer_name: String(record.customerName ?? "").trim(),
    phone: String(record.phone ?? "").trim(),
    variety: String(record.variety ?? "").trim(),
    location: record.location ? String(record.location).trim() : null,
    date_taken: record.dateTaken || null,
    trays_taken: Number(record.traysTaken),
    date_returned: record.dateReturned || null,
    trays_damaged: Number(record.traysDamaged || 0),
  };
}

/**
 * Strips characters that would break a PostgREST `or=(...)` filter and caps the
 * length. Wildcards are removed so a search can't be turned into a scan-all.
 */
function sanitizeSearch(term) {
  return String(term ?? "")
    .replace(/[(),*%\\"'`;]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

/* --------------------------------------------------------------------- auth */

let profileCache = null;

export async function getSession() {
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getSession();
  if (error) throw toError(error);
  return data.session;
}

/** Returns { user, profile } or null when signed out. */
export async function getCurrentUser() {
  if (!supabase) return null;
  const session = await getSession();
  if (!session) {
    profileCache = null;
    return null;
  }
  const user = session.user;
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("id, username, role")
    .eq("id", user.id)
    .maybeSingle();
  if (error) throw toError(error);
  profileCache = profile
    ? { id: profile.id, username: profile.username, role: profile.role, email: user.email }
    : { id: user.id, username: toUsername(user.email), role: "staff", email: user.email };
  return { user, profile: profileCache, session };
}

export function getCachedProfile() {
  return profileCache;
}

/** Staff sign in with a username; it is mapped to <username>@<domain>. */
export async function signIn(username, password) {
  const client = requireClient();
  const email = toEmail(username);
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    if (/invalid login credentials/i.test(error.message)) {
      throw new Error("Wrong username or password.");
    }
    if (/email not confirmed/i.test(error.message)) {
      throw new Error("This account is not confirmed yet. Ask an administrator.");
    }
    throw toError(error);
  }
  if (!data.session) throw new Error("Sign-in failed. Please try again.");
  return getCurrentUser();
}

export async function signOut() {
  if (!supabase) return;
  profileCache = null;
  const { error } = await supabase.auth.signOut();
  if (error && !/session/i.test(error.message)) throw toError(error);
}

export function onAuthStateChange(callback) {
  if (!supabase) return () => {};
  const { data } = supabase.auth.onAuthStateChange((event) => callback(event));
  return () => data.subscription.unsubscribe();
}

/* ------------------------------------------------------------------ records */

const SORTABLE = new Set([
  "date_taken",
  "customer_name",
  "trays_taken",
  "date_returned",
  "trays_damaged",
  "created_at",
]);

/**
 * @param {object} options
 * @param {string} [options.search]
 * @param {"all"|"pending"|"returned"|"damaged"} [options.filter]
 * @param {{ column: string, ascending: boolean }} [options.sort]
 */
export async function listRecords({ search = "", filter = "all", sort } = {}) {
  const client = requireClient();
  const term = sanitizeSearch(search);
  const column = SORTABLE.has(sort?.column) ? sort.column : "date_taken";

  // A fresh query per page: query builders are single-use, so nothing is shared
  // between requests.
  const buildQuery = () => {
    let query = client.from(TABLE).select("*");

    if (term) {
      const pattern = `%${term}%`;
      query = query.or(
        [
          `customer_name.ilike.${pattern}`,
          `phone.ilike.${pattern}`,
          `variety.ilike.${pattern}`,
          `location.ilike.${pattern}`,
          `created_by_username.ilike.${pattern}`,
        ].join(",")
      );
    }

    if (filter === "pending") query = query.is("date_returned", null);
    if (filter === "returned") query = query.not("date_returned", "is", null);
    if (filter === "damaged") query = query.gt("trays_damaged", 0);

    return query
      .order(column, { ascending: Boolean(sort?.ascending) })
      .order("id", { ascending: false });
  };

  // PostgREST caps a single response (1000 rows by default), which silently
  // truncated the list and made the dashboard counters wrong once the table
  // grew. Page through the whole result with a stable order instead.
  const PAGE_SIZE = 1000;
  const MAX_PAGES = 50; // hard stop: 50,000 rows
  const rows = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const from = page * PAGE_SIZE;
    const { data, error } = await buildQuery().range(from, from + PAGE_SIZE - 1);
    if (error) throw toError(error);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) break;
  }
  return rows.map(toRecord);
}

/** Single-record fetch for the edit form (no full reload). */
export async function getRecord(id) {
  const client = requireClient();
  const { data, error } = await client.from(TABLE).select("*").eq("id", id).maybeSingle();
  if (error) throw toError(error);
  if (!data) throw new Error("That record no longer exists.");
  return toRecord(data);
}

export async function createRecord(record) {
  const client = requireClient();
  const { data, error } = await client.from(TABLE).insert(toRow(record)).select().single();
  if (error) throw toError(error);
  return toRecord(data);
}

export async function updateRecord(id, record) {
  const client = requireClient();
  const { data, error } = await client
    .from(TABLE)
    .update(toRow(record))
    .eq("id", id)
    .select()
    .single();
  if (error) throw toError(error);
  return toRecord(data);
}

export async function deleteRecord(id) {
  const client = requireClient();
  const { error } = await client.from(TABLE).delete().eq("id", id);
  if (error) throw toError(error);
}

/** One batch insert for the whole CSV import (valid rows only). */
export async function importRecords(records) {
  if (!records.length) return { count: 0 };
  const client = requireClient();
  const { data, error } = await client.from(TABLE).insert(records.map(toRow)).select("id");
  if (error) throw toError(error);
  return { count: data?.length ?? 0 };
}

/* -------------------------------------------------------------------- audit */

export async function listAuditLog({ limit = 200 } = {}) {
  const client = requireClient();
  const { data, error } = await client
    .from("audit_log")
    .select("id, record_id, action, changed_by, changed_by_username, old_data, new_data, changed_at")
    .order("changed_at", { ascending: false })
    .limit(limit);
  if (error) throw toError(error);
  return data ?? [];
}

/* -------------------------------------------------------------------- admin */

export async function adminSummary() {
  const client = requireClient();
  const { data, error } = await client.rpc("admin_summary", {
    overdue_after_days: supabaseConfig.overdueAfterDays,
  });
  if (error) throw toError(error);
  const row = Array.isArray(data) ? data[0] : data;
  return row ?? {};
}

export async function listProfiles() {
  const client = requireClient();
  const { data, error } = await client
    .from("profiles")
    .select("id, username, role, created_at")
    .order("username", { ascending: true });
  if (error) throw toError(error);
  return data ?? [];
}

/** Calls the admin-users Edge Function, which verifies the caller is an admin. */
async function callAdminFunction(payload) {
  const session = await getSession();
  if (!session) throw new Error("Your session has expired. Please sign in again.");

  let response;
  try {
    response = await fetch(ADMIN_FUNCTION, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
        apikey: supabaseConfig.anonKey,
      },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error("Could not reach the admin service. Check your connection.");
  }

  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Admin request failed (${response.status}).`);
  return body;
}

export const createUser = (username, password, role) =>
  callAdminFunction({ action: "create_user", username, password, role });

export const setUserRole = (userId, role) =>
  callAdminFunction({ action: "set_role", user_id: userId, role });

export const resetUserPassword = (userId, password) =>
  callAdminFunction({ action: "reset_password", user_id: userId, password });

export const deleteUser = (userId) =>
  callAdminFunction({ action: "delete_user", user_id: userId });
