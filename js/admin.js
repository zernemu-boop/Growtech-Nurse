/**
 * Growtech Nurseries — admin dashboard controller (admin.html).
 *
 * User management goes through the admin-users Edge Function, which verifies
 * the caller's admin role server-side and holds the service-role key. Nothing
 * privileged happens in this file.
 */
import * as api from "./api.js";
import { initAuth } from "./auth.js";
import {
  clear,
  confirmDialog,
  el,
  emptyState,
  hydrateIcons,
  icon,
  initTheme,
  openDialog,
  closeDialog,
  setBusy,
  showFieldError,
  clearFieldErrors,
  skeletonRows,
  toast,
  wireDialogDismiss,
} from "./ui.js";
import { formatDateTime } from "./dates.js";
import { validatePassword, validateUsername, passwordStrength } from "./validate.js";

const refs = {};
const state = { profile: null, users: [] };

/* ------------------------------------------------------------------ stats */

function statCard({ iconName, tone = "", value, label, unit }) {
  return el("article", { class: "stat-card" },
    el("span", { class: `stat-icon ${tone}` }, icon(iconName, { size: 18 })),
    el("span", { class: "stat-value", text: value === undefined || value === null ? "—" : String(value) }),
    el("span", { class: "stat-label", text: label }),
    el("span", { class: "stat-unit", text: unit })
  );
}

function renderSummary(summary = {}) {
  if (!refs.stats) return;
  clear(refs.stats);
  refs.stats.append(
    statCard({
      iconName: "users",
      value: summary.user_count,
      label: "Users",
      unit: `${summary.admin_count ?? 0} admin · ${summary.staff_count ?? 0} staff`,
    }),
    statCard({
      iconName: "tray",
      value: summary.record_count,
      label: "Records",
      unit: `${summary.returned_records ?? 0} returned`,
    }),
    statCard({
      iconName: "clock",
      tone: "stat-amber",
      value: summary.pending_returns,
      label: "Pending returns",
      unit: `${summary.overdue_returns ?? 0} overdue · records`,
    }),
    statCard({
      iconName: "alert",
      tone: "stat-red",
      value: summary.trays_damaged,
      label: "Damaged trays",
      unit: `${summary.trays_out ?? 0} trays still out`,
    })
  );
}

async function loadSummary() {
  renderSummary({});
  try {
    renderSummary(await api.adminSummary());
  } catch (error) {
    toast(error.message, { type: "error" });
  }
}

/* ------------------------------------------------------------------ users */

function roleBadge(role) {
  return el("span", {
    class: `role-badge role-${role}`,
    style: "background: var(--surface-2); color: var(--text); border: 1px solid var(--border)",
    text: role,
  });
}

function userRow(user) {
  const isSelf = user.id === state.profile?.id;

  const roleSelect = el("select", {
    "aria-label": `Role for ${user.username}`,
    style: "width: auto; min-height: 38px; padding-inline: var(--space-2)",
    disabled: isSelf,
    onChange: (event) => changeRole(user, event.target.value, event.target),
  },
    el("option", { value: "staff", selected: user.role === "staff", text: "Staff" }),
    el("option", { value: "admin", selected: user.role === "admin", text: "Admin" })
  );

  return el("li", { class: "user-row" },
    el("div", { class: "user-id" },
      el("strong", { text: user.username }),
      el("span", { class: "text-xs muted", text: isSelf ? "you · " : "" }),
      roleBadge(user.role)
    ),
    el("div", { class: "user-actions" },
      roleSelect,
      el("button", {
        type: "button",
        class: "btn btn-icon btn-sm",
        "aria-label": `Reset password for ${user.username}`,
        title: "Reset password",
        onClick: (event) => openPasswordDialog(user, event.currentTarget),
      }, icon("key", { size: 16 })),
      el("button", {
        type: "button",
        class: "btn btn-icon btn-sm btn-danger-quiet",
        "aria-label": `Delete user ${user.username}`,
        title: "Delete user",
        disabled: isSelf,
        onClick: () => removeUser(user),
      }, icon("trash", { size: 16 }))
    )
  );
}

function renderUsers(users) {
  state.users = users;
  const list = refs.usersList;
  const slot = refs.usersState;
  if (!list || !slot) return;

  clear(list);
  clear(slot);

  if (users.length === 0) {
    slot.append(emptyState({
      iconName: "users",
      title: "No users yet",
      message: "Create the first staff account with the form above.",
    }));
    return;
  }

  users.forEach((user) => list.append(userRow(user)));

  const count = refs.usersCount;
  if (count) count.textContent = `${users.length} ${users.length === 1 ? "account" : "accounts"}`;
}

async function loadUsers() {
  if (refs.usersList) {
    clear(refs.usersList);
    skeletonRows(3).forEach((node) => refs.usersList.append(node));
  }
  if (refs.usersState) clear(refs.usersState);
  try {
    renderUsers(await api.listProfiles());
  } catch (error) {
    if (refs.usersList) clear(refs.usersList);
    refs.usersState?.append(emptyState({
      iconName: "alert",
      title: "Could not load users",
      message: error.message,
    }));
    toast(error.message, { type: "error" });
  }
}

async function createUser(event) {
  event.preventDefault();
  const submit = document.getElementById("createUserSubmit");
  const form = event.currentTarget;

  const username = validateUsername(form.elements.username.value);
  showFieldError(document.getElementById("newUsername"), username.error);

  const password = validatePassword(form.elements.password.value);
  showFieldError(document.getElementById("newPassword"), password.error);

  if (!username.ok || !password.ok) {
    toast("Please fix the highlighted fields.", { type: "error" });
    return;
  }

  setBusy(submit, true, "Creating…");
  try {
    await api.createUser(username.value, form.elements.password.value, form.elements.role.value);
    toast(`User “${username.value}” created. Share the password privately.`, { type: "success" });
    form.reset();
    clearFieldErrors(form);
    await Promise.all([loadUsers(), loadSummary()]);
  } catch (error) {
    // Password rules come back from the server as "Password ..."; everything
    // else (taken username, bad format) belongs under the username field.
    const field = /password/i.test(error.message) ? "newPassword" : "newUsername";
    showFieldError(document.getElementById(field), error.message);
    toast(error.message, { type: "error", timeout: 8000 });
  } finally {
    setBusy(submit, false);
  }
}

async function changeRole(user, role, selectEl) {
  if (role === user.role) return;
  const ok = await confirmDialog({
    title: role === "admin" ? "Give admin access?" : "Remove admin access?",
    message:
      role === "admin"
        ? `${user.username} will be able to edit and delete records and manage all users.`
        : `${user.username} will lose edit/delete rights and access to this dashboard.`,
    confirmLabel: role === "admin" ? "Make admin" : "Make staff",
    danger: role !== "admin",
  });

  if (!ok) {
    selectEl.value = user.role;
    return;
  }

  try {
    await api.setUserRole(user.id, role);
    toast(`${user.username} is now ${role}.`, { type: "success" });
    await Promise.all([loadUsers(), loadSummary()]);
  } catch (error) {
    selectEl.value = user.role;
    toast(error.message, { type: "error" });
  }
}

async function removeUser(user) {
  const ok = await confirmDialog({
    title: `Delete ${user.username}?`,
    message:
      "Their account is removed and they can no longer sign in. Records they created stay in place, but the audit trail keeps their username.",
    confirmLabel: "Delete user",
    danger: true,
  });
  if (!ok) return;

  try {
    await api.deleteUser(user.id);
    toast(`${user.username} was deleted.`, { type: "success" });
    await Promise.all([loadUsers(), loadSummary()]);
  } catch (error) {
    toast(error.message, { type: "error", timeout: 8000 });
  }
}

/* ----------------------------------------------------- password dialog */

function openPasswordDialog(user, trigger) {
  const form = document.getElementById("passwordForm");
  form.reset();
  clearFieldErrors(form);
  document.getElementById("passwordUserId").value = user.id;
  const target = document.querySelector("[data-password-target]");
  if (target) target.textContent = `Set a new password for ${user.username}`;
  document.getElementById("passwordDialogTitle").textContent = "Reset password";
  openDialog(refs.passwordDialog, trigger);
  document.getElementById("passwordNew").focus({ preventScroll: true });
}

async function submitPassword(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = document.getElementById("passwordSubmit");
  const userId = document.getElementById("passwordUserId").value;
  const password = form.elements.passwordNew.value;
  const confirm = form.elements.passwordConfirm.value;

  const check = validatePassword(password);
  showFieldError(document.getElementById("passwordNew"), check.error);

  let confirmError = "";
  if (!confirm) confirmError = "Confirm the new password.";
  else if (password !== confirm) confirmError = "The passwords do not match.";
  showFieldError(document.getElementById("passwordConfirm"), confirmError);

  if (check.error || confirmError) return;

  setBusy(submit, true, "Updating…");
  try {
    await api.resetUserPassword(userId, password);
    closeDialog(refs.passwordDialog);
    toast("Password updated. Share it with the user privately.", { type: "success" });
  } catch (error) {
    showFieldError(document.getElementById("passwordNew"), error.message);
    toast(error.message, { type: "error", timeout: 8000 });
  } finally {
    setBusy(submit, false);
  }
}

/* ------------------------------------------------------------------ audit */

const FIELD_LABELS = {
  customer_name: "Customer",
  phone: "Phone",
  variety: "Variety",
  location: "Location",
  date_taken: "Date taken",
  trays_taken: "Trays taken",
  date_returned: "Date returned",
  trays_damaged: "Damaged trays",
};

function describeChanges(entry) {
  if (entry.action !== "update" || !entry.old_data || !entry.new_data) return null;
  const changes = [];
  for (const [key, label] of Object.entries(FIELD_LABELS)) {
    const before = entry.old_data[key];
    const after = entry.new_data[key];
    if (String(before ?? "") !== String(after ?? "")) {
      changes.push(`${label}: ${before ?? "—"} → ${after ?? "—"}`);
    }
  }
  if (changes.length === 0) return null;
  const list = el("ul", { class: "audit-changes" });
  changes.slice(0, 6).forEach((text) => list.append(el("li", { text })));
  if (changes.length > 6) list.append(el("li", { text: `…and ${changes.length - 6} more fields` }));
  return list;
}

function auditItem(entry) {
  const summary = entry.new_data ?? entry.old_data ?? {};
  const customer = summary.customer_name ?? "record";
  const actor = entry.changed_by_username || "system";

  return el("li", { class: "audit-item" },
    el("div", { class: "audit-head" },
      el("span", { class: `audit-action action-${entry.action}`, text: entry.action }),
      el("strong", { class: "text-sm", text: customer }),
      el("span", { class: "text-xs muted", text: `#${entry.record_id}` })
    ),
    el("span", { class: "text-xs muted", text: `${actor} · ${formatDateTime(entry.changed_at)}` }),
    describeChanges(entry)
  );
}

async function loadAudit() {
  if (refs.auditList) {
    clear(refs.auditList);
    skeletonRows(3).forEach((node) => refs.auditList.append(node));
  }
  try {
    const entries = await api.listAuditLog({ limit: 50 });
    clear(refs.auditList);
    if (refs.auditState) clear(refs.auditState);

    if (entries.length === 0) {
      refs.auditState?.append(emptyState({
        iconName: "history",
        title: "No history yet",
        message: "Changes appear here as soon as records are added, edited or deleted.",
      }));
      return;
    }

    entries.forEach((entry) => refs.auditList.append(auditItem(entry)));
    if (refs.auditCount) {
      refs.auditCount.textContent = `latest ${entries.length} ${entries.length === 1 ? "change" : "changes"}`;
    }
  } catch (error) {
    if (refs.auditList) clear(refs.auditList);
    refs.auditState?.append(emptyState({
      iconName: "alert",
      title: "Could not load the audit trail",
      message: error.message,
    }));
    toast(error.message, { type: "error" });
  }
}

/* ------------------------------------------------------------------- boot */

function cacheRefs() {
  refs.stats = document.querySelector("[data-stats]");
  refs.usersList = document.querySelector("[data-users-list]");
  refs.usersState = document.querySelector("[data-users-state]");
  refs.usersCount = document.querySelector("[data-users-count]");
  refs.auditList = document.querySelector("[data-audit-list]");
  refs.auditState = document.querySelector("[data-audit-state]");
  refs.auditCount = document.querySelector("[data-audit-count]");
  refs.passwordDialog = document.getElementById("passwordDialog");
}

function wireEvents() {
  document.getElementById("createUserForm")?.addEventListener("submit", createUser);
  document.getElementById("passwordForm")?.addEventListener("submit", submitPassword);
  wireDialogDismiss(refs.passwordDialog);

  // Live strength hint while typing a new password.
  document.getElementById("passwordNew")?.addEventListener("input", (event) => {
    const hint = document.getElementById("passwordNew-hint");
    if (!hint) return;
    const score = passwordStrength(event.target.value);
    hint.textContent = score >= 3
      ? "Strong password."
      : "At least 12 characters with a letter and a number.";
  });
}

async function boot() {
  initTheme();
  hydrateIcons();
  cacheRefs();
  wireEvents();

  const session = await initAuth({
    adminOnly: true,
    onReady: async (current) => {
      state.profile = current.profile;
      await Promise.all([loadSummary(), loadUsers(), loadAudit()]);
    },
  });

  if (!session) {
    [refs.stats, refs.usersList, refs.auditList].forEach((node) => node && clear(node));
  }
}

boot();
