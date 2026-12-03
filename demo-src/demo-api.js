/**
 * Growtech Nurseries — DEMO data layer (never shipped to production).
 *
 * Drop-in replacement for js/api.js built into demo.html / demo-admin.html by
 * scripts/build-demo.mjs. It keeps everything in memory, enforces the same
 * rules as the real backend (staff cannot edit or delete, admins can), and
 * records audit entries so the Audit Trail demo is real history.
 *
 * Accounts: admin / staff, password "growtech2026".
 */

export const isConfigured = true;

export const supabaseConfig = {
  url: "demo://in-memory",
  anonKey: "demo",
  usernameEmailDomain: "growtech.local",
  adminFunctionUrl: "demo://in-memory/admin-users",
  overdueAfterDays: 14,
};

export const DEMO_PASSWORD = "growtech2026";
export const DEMO_USERS = [
  { id: "u-admin", username: "admin", role: "admin", created_at: "-90 days" },
  { id: "u-staff", username: "staff", role: "staff", created_at: "-90 days" },
  { id: "u-jane", username: "jane.k", role: "staff", created_at: "-30 days" },
];

/* ------------------------------------------------------------------ helpers */

const wait = (ms = 160) => new Promise((resolve) => setTimeout(resolve, ms));

const isoDay = (offsetDays) => {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const isoStamp = (offsetDays, hours = 9) => `${isoDay(offsetDays)}T${String(hours).padStart(2, "0")}:15:00.000Z`;

const permissionError = () =>
  new Error("You do not have permission to do that. Only admins can edit or delete records.");

/* -------------------------------------------------------------- seed data */

let users = DEMO_USERS.map((user) => ({ ...user, created_at: isoStamp(user.created_at === "-90 days" ? -90 : user.created_at === "-30 days" ? -30 : 0) }));

let records = [
  { id: 1, customerName: "Grace Wanjiku", phone: "0722114455", variety: "Tomato Rio Grande", location: "Ruiru", dateTaken: isoDay(-40), traysTaken: 40, dateReturned: isoDay(-2), traysDamaged: 3, createdByUsername: "staff" },
  { id: 2, customerName: "Peter Otieno", phone: "0712334990", variety: "Kale Thousandhead", location: "Kiambu", dateTaken: isoDay(-9), traysTaken: 25, dateReturned: null, traysDamaged: 0, createdByUsername: "staff" },
  { id: 3, customerName: "Mary Njoki", phone: "0733889001", variety: "Cabbage Gloria", location: "Juja", dateTaken: isoDay(-46), traysTaken: 60, dateReturned: null, traysDamaged: 2, createdByUsername: "admin" },
  { id: 4, customerName: "Samuel Kariuki", phone: "0768002233", variety: "Chilli Cayenne", location: "Thika", dateTaken: isoDay(-1), traysTaken: 15, dateReturned: null, traysDamaged: 0, createdByUsername: "staff" },
  { id: 5, customerName: "Alice Wambui", phone: "0110009999", variety: "Spinach Fordhook Giant", location: "Ruiru", dateTaken: isoDay(-20), traysTaken: 8, dateReturned: isoDay(-14), traysDamaged: 0, createdByUsername: "staff" },
  { id: 6, customerName: "Joseph Mwangi", phone: "0722334455", variety: "Onion Red Creole", location: "Limuru", dateTaken: isoDay(-31), traysTaken: 30, dateReturned: null, traysDamaged: 5, createdByUsername: "admin" },
  { id: 7, customerName: "Esther Achieng", phone: "0733112233", variety: "Coriander", location: "Nairobi", dateTaken: isoDay(-3), traysTaken: 12, dateReturned: null, traysDamaged: 0, createdByUsername: "staff" },
  { id: 8, customerName: "Daniel Kimani", phone: "0755667788", variety: "Watermelon Sugar Baby", location: "Thika", dateTaken: isoDay(-60), traysTaken: 20, dateReturned: isoDay(-50), traysDamaged: 1, createdByUsername: "staff" },
].map((record) => ({ ...record, createdAt: isoStamp(-40), updatedAt: isoStamp(-2) }));

let audit = [
  { id: 3, record_id: 1, action: "update", changed_by_username: "admin", changed_at: isoStamp(-2, 10), old_data: { customer_name: "Grace Wanjiku", trays_damaged: 1, date_returned: null }, new_data: { customer_name: "Grace Wanjiku", trays_damaged: 3, date_returned: isoDay(-2) } },
  { id: 2, record_id: 8, action: "insert", changed_by_username: "staff", changed_at: isoStamp(-60, 8), old_data: null, new_data: { customer_name: "Daniel Kimani" } },
  { id: 1, record_id: 99, action: "delete", changed_by_username: "admin", changed_at: isoStamp(-65, 16), old_data: { customer_name: "A customer removed long ago" }, new_data: null },
];

let auditSeq = 100;
let recordSeq = 100;

/* ---------------------------------------------------------------- session */

let session = null; // { user, profile }

/* ------------------------------------------------------------- persistence */
// The demo has two pages (records + admin). sessionStorage keeps one coherent
// demo — records you create on demo.html show up in the admin dashboard — and
// disappears when the tab is closed, so nothing is ever stored for real.

const STORAGE_KEY = "growtech-demo-state";

function save() {
  try {
    window.sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ users, records, audit, auditSeq, recordSeq, profile: session?.profile ?? null })
    );
  } catch (error) {
    /* private browsing or a full quota: the demo simply stays in memory */
  }
}

function restore() {
  let saved = null;
  try {
    saved = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? "null");
  } catch (error) {
    saved = null;
  }
  if (!saved || !Array.isArray(saved.records)) return;

  users = saved.users ?? users;
  records = saved.records;
  audit = saved.audit ?? audit;
  auditSeq = Number(saved.auditSeq) || auditSeq;
  recordSeq = Number(saved.recordSeq) || recordSeq;

  const profile = saved.profile ? users.find((user) => user.id === saved.profile.id) : null;
  session = profile
    ? {
        user: { id: profile.id, email: `${profile.username}@growtech.local` },
        profile: {
          id: profile.id,
          username: profile.username,
          role: profile.role,
          email: `${profile.username}@growtech.local`,
        },
      }
    : null;
}

restore();

export async function getSession() {
  await wait(40);
  return session ? { user: session.user, access_token: "demo-token" } : null;
}

export async function getCurrentUser() {
  await wait(60);
  return session ? { ...session, session: { access_token: "demo-token" } } : null;
}

export function getCachedProfile() {
  return session?.profile ?? null;
}

export async function signIn(username, password) {
  await wait(450); // let the "Signing in…" state show, like a real request
  const name = String(username ?? "").trim().toLowerCase();

  if (String(password ?? "") !== DEMO_PASSWORD) {
    throw new Error("Wrong username or password. The demo password is shown below.");
  }
  const account = users.find((user) => user.username === name);
  if (!account) {
    throw new Error(`No demo account called “${name}”. Try admin or staff.`);
  }

  session = {
    user: { id: account.id, email: `${account.username}@growtech.local` },
    profile: {
      id: account.id,
      username: account.username,
      role: account.role,
      email: `${account.username}@growtech.local`,
    },
  };
  save();
  return getCurrentUser();
}

export async function signOut() {
  await wait(120);
  session = null;
  save();
}

export function onAuthStateChange() {
  return () => {};
}

/* -------------------------------------------------------- guard + audits */

function requireSession() {
  if (!session) throw new Error("Your session has expired. Please sign in again.");
  return session.profile;
}

function requireAdmin() {
  const profile = requireSession();
  if (profile.role !== "admin") throw permissionError();
  return profile;
}

/** Audit rows use the database's snake_case column names, like the real trigger. */
function auditRow(record) {
  return {
    customer_name: record.customerName,
    phone: record.phone,
    variety: record.variety,
    location: record.location,
    date_taken: record.dateTaken,
    trays_taken: record.traysTaken,
    date_returned: record.dateReturned,
    trays_damaged: record.traysDamaged,
  };
}

function writeAudit(action, record, before = null) {
  audit = [
    {
      id: (auditSeq += 1),
      record_id: record.id,
      action,
      changed_by_username: session?.profile.username ?? "system",
      changed_at: new Date().toISOString(),
      old_data: before ? auditRow(before) : null,
      new_data: action === "delete" ? null : auditRow(record),
    },
    ...audit,
  ];
}

/* ---------------------------------------------------------------- records */

const SORT_KEYS = {
  date_taken: "dateTaken",
  customer_name: "customerName",
  trays_taken: "traysTaken",
  date_returned: "dateReturned",
  trays_damaged: "traysDamaged",
  created_at: "createdAt",
};

export async function listRecords({ search = "", sort } = {}) {
  requireSession();
  await wait();
  let rows = records.slice();

  const term = String(search ?? "").trim().toLowerCase();
  if (term) {
    rows = rows.filter((record) =>
      [record.customerName, record.phone, record.variety, record.location, record.createdByUsername]
        .join(" ")
        .toLowerCase()
        .includes(term)
    );
  }

  const key = SORT_KEYS[sort?.column] ?? "dateTaken";
  const direction = sort?.ascending ? 1 : -1;
  rows.sort((a, b) => {
    const left = a[key] ?? "";
    const right = b[key] ?? "";
    if (left === right) return b.id - a.id;
    return (left < right ? -1 : 1) * direction;
  });
  return rows;
}

export async function getRecord(id) {
  requireSession();
  await wait(120);
  const record = records.find((row) => String(row.id) === String(id));
  if (!record) throw new Error("That record no longer exists.");
  return { ...record };
}

function normalise(payload) {
  const clean = {
    customerName: String(payload.customerName ?? "").trim(),
    phone: String(payload.phone ?? "").trim(),
    variety: String(payload.variety ?? "").trim(),
    location: payload.location ? String(payload.location).trim() : "",
    dateTaken: payload.dateTaken,
    traysTaken: Number(payload.traysTaken),
    dateReturned: payload.dateReturned || null,
    traysDamaged: Number(payload.traysDamaged || 0),
  };
  if (clean.traysDamaged > clean.traysTaken) {
    throw new Error("Damaged trays cannot be more than the trays taken.");
  }
  if (clean.dateReturned && clean.dateReturned < clean.dateTaken) {
    throw new Error("The return date cannot be before the date taken.");
  }
  return clean;
}

export async function createRecord(payload) {
  const profile = requireSession();
  await wait();
  const record = {
    ...normalise(payload),
    id: (recordSeq += 1),
    createdByUsername: profile.username,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  records = [record, ...records];
  writeAudit("insert", record);
  save();
  return record;
}

export async function updateRecord(id, payload) {
  requireAdmin();
  await wait();
  const index = records.findIndex((row) => String(row.id) === String(id));
  if (index === -1) throw new Error("That record no longer exists.");
  const before = { ...records[index] };
  const updated = { ...before, ...normalise(payload), updatedAt: new Date().toISOString() };
  records = records.map((row, at) => (at === index ? updated : row));
  writeAudit("update", updated, before);
  save();
  return updated;
}

export async function deleteRecord(id) {
  requireAdmin();
  await wait();
  const record = records.find((row) => String(row.id) === String(id));
  if (!record) throw new Error("That record no longer exists.");
  records = records.filter((row) => String(row.id) !== String(id));
  writeAudit("delete", record, record);
  save();
}

export async function importRecords(rows) {
  requireSession();
  await wait(300);
  const created = rows.map((row) => ({
    ...normalise(row),
    id: (recordSeq += 1),
    createdByUsername: session.profile.username,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }));
  records = [...created, ...records];
  created.forEach((record) => writeAudit("insert", record));
  save();
  return { count: created.length };
}

/* ------------------------------------------------------------------ admin */

export async function adminSummary() {
  requireAdmin();
  await wait(120);
  const pending = records.filter((record) => !record.dateReturned);
  return {
    user_count: users.length,
    admin_count: users.filter((user) => user.role === "admin").length,
    staff_count: users.filter((user) => user.role === "staff").length,
    record_count: records.length,
    pending_returns: pending.length,
    returned_records: records.length - pending.length,
    overdue_returns: pending.filter((record) => {
      const days = (Date.now() - new Date(`${record.dateTaken}T00:00:00`).getTime()) / 86400000;
      return days > supabaseConfig.overdueAfterDays;
    }).length,
    trays_out: pending.reduce((sum, record) => sum + Math.max(record.traysTaken - record.traysDamaged, 0), 0),
    trays_damaged: records.reduce((sum, record) => sum + record.traysDamaged, 0),
    trays_taken_total: records.reduce((sum, record) => sum + record.traysTaken, 0),
  };
}

export async function listProfiles() {
  requireAdmin();
  await wait();
  return users.map((user) => ({ ...user }));
}

export async function listAuditLog({ limit = 50 } = {}) {
  requireAdmin();
  await wait();
  return audit.slice(0, limit).map((entry) => ({ ...entry }));
}

export async function createUser(username, password, role) {
  requireAdmin();
  await wait(200);
  const name = String(username).trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(name)) throw new Error("Invalid username.");
  if (users.some((user) => user.username === name)) throw new Error("That username is already taken.");
  if (String(password).length < 12) throw new Error("Password must be at least 12 characters.");
  users = [...users, { id: `u-${Date.now()}`, username: name, role, created_at: new Date().toISOString() }];
  save();
  return { ok: true, user: { username: name, role } };
}

export async function setUserRole(userId, role) {
  const profile = requireAdmin();
  await wait(160);
  if (userId === profile.id) throw new Error("You cannot change your own role.");
  users = users.map((user) => (user.id === userId ? { ...user, role } : user));
  save();
  return { ok: true };
}

export async function resetUserPassword(userId, password) {
  requireAdmin();
  await wait(200);
  if (String(password).length < 12) throw new Error("Password must be at least 12 characters.");
  if (!users.some((user) => user.id === userId)) throw new Error("That user no longer exists.");
  save();
  return { ok: true };
}

export async function deleteUser(userId) {
  const profile = requireAdmin();
  await wait(180);
  if (userId === profile.id) throw new Error("You cannot delete your own account.");
  users = users.filter((user) => user.id !== userId);
  save();
  return { ok: true };
}
