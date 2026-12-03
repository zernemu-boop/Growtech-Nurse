/**
 * Growtech Nurseries — records page controller (index.html).
 *
 * All DOM is built with textContent (see js/ui.js `el`), so customer data can
 * never be interpreted as HTML. The page talks to js/api.js only.
 */
import * as api from "./api.js";
import { initAuth } from "./auth.js";
import {
  confirmDialog,
  debounce,
  el,
  clear,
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
import { formatDate, formatDateTime, isOverdue, daysOutLabel, todayISO } from "./dates.js";
import { validateRecord, toTelHref } from "./validate.js";
import { downloadCsv, parseAndValidateCsv } from "./csv.js";
import { supabaseConfig } from "./api.js";

/* ------------------------------------------------------------------- state */

const state = {
  records: [],
  filter: "all",
  search: "",
  sort: { column: "date_taken", ascending: false },
  profile: null,
  loading: false,
  importPreview: null,
};

const refs = {};

const FIELD_ELEMENT_IDS = {
  customerName: "customerName",
  phone: "customerPhone",
  variety: "variety",
  location: "customerLocation",
  dateTaken: "dateTaken",
  traysTaken: "traysTaken",
  dateReturned: "dateReturned",
  traysDamaged: "traysDamaged",
};

/* ----------------------------------------------------------------- helpers */

function statusOf(record) {
  return record.dateReturned ? "returned" : "pending";
}

function matchesFilter(record, filter) {
  if (filter === "pending") return !record.dateReturned;
  if (filter === "returned") return Boolean(record.dateReturned);
  if (filter === "damaged") return record.traysDamaged > 0;
  return true;
}

function visibleRecords() {
  return state.records.filter((record) => matchesFilter(record, state.filter));
}

function isAdmin() {
  return state.profile?.role === "admin";
}

function badge(kind, text) {
  return el("span", { class: `badge badge-${kind}`, text });
}

function statusBadges(record) {
  const badges = [badge(statusOf(record), statusOf(record))];
  if (record.traysDamaged > 0) badges.push(badge("damaged", `${record.traysDamaged} damaged`));
  if (isOverdue(record, supabaseConfig.overdueAfterDays)) badges.push(badge("overdue", "overdue"));
  return badges;
}

function phoneLink(record) {
  return el("a", {
    class: "tel-link",
    href: `tel:${toTelHref(record.phone)}`,
    "aria-label": `Call ${record.customerName} on ${record.phone}`,
  }, icon("phone", { size: 16 }), el("span", { text: record.phone }));
}

/* ------------------------------------------------------------- stat cards */

function statCard({ iconName, tone = "", value, label, unit }) {
  return el("article", { class: "stat-card" },
    el("span", { class: `stat-icon ${tone}` }, icon(iconName, { size: 18 })),
    el("span", { class: "stat-value", text: String(value) }),
    el("span", { class: "stat-label", text: label }),
    el("span", { class: "stat-unit", text: unit })
  );
}

function renderStats(records) {
  if (!refs.stats) return;
  const pending = records.filter((record) => !record.dateReturned);
  const returned = records.filter((record) => Boolean(record.dateReturned));
  const traysOut = pending.reduce(
    (sum, record) => sum + Math.max(record.traysTaken - record.traysDamaged, 0),
    0
  );
  const damaged = records.reduce((sum, record) => sum + record.traysDamaged, 0);
  const overdue = pending.filter((record) => isOverdue(record, supabaseConfig.overdueAfterDays)).length;

  clear(refs.stats);
  refs.stats.append(
    statCard({
      iconName: "tray",
      value: traysOut,
      label: "Trays out",
      unit: "trays · not yet returned",
    }),
    statCard({
      iconName: "clock",
      tone: "stat-amber",
      value: pending.length,
      label: overdue ? `Pending returns (${overdue} overdue)` : "Pending returns",
      unit: "records",
    }),
    statCard({
      iconName: "check",
      tone: "stat-green",
      value: returned.length,
      label: "Records returned",
      unit: "records",
    }),
    statCard({
      iconName: "alert",
      tone: "stat-red",
      value: damaged,
      label: "Damaged trays",
      unit: "trays · all records",
    })
  );
}

/* ------------------------------------------------------------ record cards */

function recordCard(record) {
  const overdue = isOverdue(record, supabaseConfig.overdueAfterDays);

  return el("article", {
    class: `record-card${overdue ? " is-overdue" : ""}`,
    "data-record-id": record.id,
  },
    el("div", { class: "record-head" },
      el("h3", { class: "record-name", text: record.customerName }),
      el("div", { class: "record-badges" }, statusBadges(record))
    ),
    el("dl", { class: "record-meta" },
      el("div", {}, el("dt", { text: "Phone" }), el("dd", {}, phoneLink(record))),
      el("div", {}, el("dt", { text: "Variety" }), el("dd", { text: record.variety })),
      el("div", {}, el("dt", { text: "Location" }), el("dd", { text: record.location || "—" })),
      el("div", {}, el("dt", { text: "Trays" }), el("dd", { text: `${record.traysTaken} taken` })),
      el("div", {}, el("dt", { text: "Date taken" }), el("dd", { text: formatDate(record.dateTaken) })),
      el("div", {},
        el("dt", { text: "Returned" }),
        el("dd", { text: record.dateReturned ? formatDate(record.dateReturned) : "Not yet" })
      )
    ),
    overdue
      ? el("p", { class: "text-xs", style: "margin:0;color:var(--status-overdue-text);font-weight:600",
          text: `Overdue — ${daysOutLabel(record)}` })
      : null,
    el("div", { class: "record-actions" },
      isAdmin()
        ? el("button", {
            type: "button",
            class: "btn btn-sm",
            onClick: () => openRecordDialog(record.id),
          }, icon("edit", { size: 16 }), "Edit")
        : null,
      isAdmin()
        ? el("button", {
            type: "button",
            class: "btn btn-sm btn-danger-quiet",
            onClick: () => removeRecord(record),
          }, icon("trash", { size: 16 }), "Delete")
        : null,
      !isAdmin()
        ? el("a", {
            class: "btn btn-sm",
            href: `tel:${toTelHref(record.phone)}`,
          }, icon("phone", { size: 16 }), "Call")
        : null
    )
  );
}

function tableRow(record) {
  const overdue = isOverdue(record, supabaseConfig.overdueAfterDays);

  return el("tr", { class: overdue ? "is-overdue" : "", "data-record-id": record.id },
    // The phone sits under the name on tablets, where its own column is hidden,
    // so no contact detail is lost when the table has to be compact.
    el("td", { class: "cell-name", title: record.customerName },
      el("span", { class: "cell-clip", text: record.customerName }),
      el("span", { class: "cell-sub" }, phoneLink(record))
    ),
    el("td", { class: "cell-phone-col" }, phoneLink(record)),
    el("td", { class: "cell-clip", text: record.variety, title: record.variety }),
    el("td", { class: "cell-clip", text: record.location || "—", title: record.location || "" }),
    el("td", { text: formatDate(record.dateTaken) }),
    el("td", { class: "num", text: String(record.traysTaken) }),
    el("td", { text: record.dateReturned ? formatDate(record.dateReturned) : "—" }),
    el("td", { class: "num", text: String(record.traysDamaged) }),
    el("td", {}, el("div", { class: "record-badges" }, statusBadges(record))),
    el("td", {},
      isAdmin()
        ? el("div", { class: "row-actions" },
            el("button", {
              type: "button",
              class: "btn btn-icon btn-sm",
              "aria-label": `Edit record for ${record.customerName}`,
              title: "Edit",
              onClick: () => openRecordDialog(record.id),
            }, icon("edit", { size: 16 })),
            el("button", {
              type: "button",
              class: "btn btn-icon btn-sm btn-danger-quiet",
              "aria-label": `Delete record for ${record.customerName}`,
              title: "Delete",
              onClick: () => removeRecord(record),
            }, icon("trash", { size: 16 }))
          )
        : el("span", { class: "muted text-xs", text: "View only" })
    )
  );
}

function renderList() {
  const rows = visibleRecords();
  const cards = refs.recordCards;
  const body = refs.recordsBody;
  const stateSlot = refs.recordsState;

  clear(stateSlot ?? document.createElement("div"));

  if (state.loading) {
    if (cards) {
      clear(cards);
      skeletonRows(3).forEach((node) => cards.append(node));
    }
    if (body) {
      clear(body);
      body.append(el("tr", {}, el("td", { colspan: "10" },
        el("div", { class: "skeleton skeleton-line" })
      )));
    }
    if (stateSlot) clear(stateSlot);
    return;
  }

  if (cards) clear(cards);
  if (body) clear(body);
  if (stateSlot) clear(stateSlot);

  if (rows.length === 0) {
    const hasFilters = Boolean(state.search) || state.filter !== "all";
    const emptyNode = emptyState({
      iconName: "inbox",
      title: hasFilters ? "No matching records" : "No records yet",
      message: hasFilters
        ? "Try a different search term or switch the filter back to All."
        : "Add the first tray record to start tracking trays out and returns.",
      action: hasFilters
        ? el("button", {
            type: "button",
            class: "btn",
            text: "Clear filters",
            onClick: () => {
              state.search = "";
              state.filter = "all";
              refs.searchInput.value = "";
              syncFilterChips();
              loadRecords();
            },
          })
        : el("button", {
            type: "button",
            class: "btn btn-primary",
            onClick: () => openRecordDialog(),
          }, icon("plus", { size: 18 }), "Add record"),
    });
    stateSlot?.append(emptyNode);
  } else {
    rows.forEach((record) => {
      cards?.append(recordCard(record));
      body?.append(tableRow(record));
    });
  }

  // counts + result summary
  const counts = {
    all: state.records.length,
    pending: state.records.filter((r) => !r.dateReturned).length,
    returned: state.records.filter((r) => r.dateReturned).length,
    damaged: state.records.filter((r) => r.traysDamaged > 0).length,
  };
  document.querySelectorAll("[data-count]").forEach((node) => {
    node.textContent = `(${counts[node.dataset.count] ?? 0})`;
  });
  if (refs.resultCount) {
    refs.resultCount.textContent = state.loading
      ? "Loading…"
      : `${rows.length} ${rows.length === 1 ? "record" : "records"} shown`;
  }
  const printCount = document.querySelector("[data-print-count]");
  if (printCount) printCount.textContent = `${rows.length} records`;
}

/* ------------------------------------------------------------------- load */

async function loadStats() {
  try {
    const all = await api.listRecords({});
    renderStats(all);
  } catch (error) {
    toast(error.message, { type: "error" });
  }
}

let loadSequence = 0;

async function loadRecords() {
  // Only the most recent request may update the screen; without this a slow
  // response for "jo" could overwrite the results for "john".
  const mine = (loadSequence += 1);
  state.loading = true;
  renderList();
  try {
    const records = await api.listRecords({ search: state.search, sort: state.sort });
    if (mine !== loadSequence) return;
    state.records = records;
  } catch (error) {
    if (mine !== loadSequence) return;
    state.records = [];
    toast(error.message, { type: "error", timeout: 8000 });
  }
  state.loading = false;
  renderList();
}

async function refreshAll({ keepFocus = false } = {}) {
  const active = document.activeElement;
  await Promise.all([loadStats(), loadRecords()]);
  if (keepFocus && active instanceof HTMLElement) active.focus({ preventScroll: true });
}

/* ------------------------------------------------------------------- form */

function readForm() {
  return {
    customerName: refs.form.elements.customerName?.value ?? "",
    phone: refs.form.elements.customerPhone?.value ?? "",
    variety: refs.form.elements.variety?.value ?? "",
    location: refs.form.elements.customerLocation?.value ?? "",
    dateTaken: refs.form.elements.dateTaken?.value ?? "",
    traysTaken: refs.form.elements.traysTaken?.value ?? "",
    dateReturned: refs.form.elements.dateReturned?.value ?? "",
    traysDamaged: refs.form.elements.traysDamaged?.value ?? "",
  };
}

function fillForm(record) {
  refs.form.elements.recordId.value = record?.id ?? "";
  refs.form.elements.customerName.value = record?.customerName ?? "";
  refs.form.elements.customerPhone.value = record?.phone ?? "";
  refs.form.elements.variety.value = record?.variety ?? "";
  refs.form.elements.customerLocation.value = record?.location ?? "";
  refs.form.elements.dateTaken.value = record?.dateTaken ?? todayISO();
  refs.form.elements.traysTaken.value = record?.traysTaken ?? "";
  refs.form.elements.dateReturned.value = record?.dateReturned ?? "";
  refs.form.elements.traysDamaged.value = record?.traysDamaged ?? 0;
}

function showValidationErrors(errors) {
  clearFieldErrors(refs.form);
  let firstInvalid = null;
  for (const [field, message] of Object.entries(errors)) {
    const input = document.getElementById(FIELD_ELEMENT_IDS[field]);
    showFieldError(input, message);
    if (!firstInvalid) firstInvalid = input;
  }
  firstInvalid?.focus();
  firstInvalid?.scrollIntoView({ block: "center", behavior: "smooth" });
}

/**
 * @param {number|string} [id] record id for editing; omit to add a new record
 */
async function openRecordDialog(id) {
  clearFieldErrors(refs.form);
  refs.form.reset();
  document.getElementById("recordDialogTitle").textContent = id ? "Edit record" : "Add record";

  const submit = document.getElementById("recordSubmit");
  setBusy(submit, true, "Loading…");

  try {
    if (id) {
      // Edit flow: fetch just this record instead of reloading every record.
      const record = await api.getRecord(id);
      fillForm(record);
    } else {
      fillForm(null);
    }
    openDialog(refs.recordDialog);
    refs.form.elements.customerName.focus({ preventScroll: true });
  } catch (error) {
    toast(error.message, { type: "error" });
  } finally {
    setBusy(submit, false);
  }
}

async function submitRecord(event) {
  event.preventDefault();
  const submit = document.getElementById("recordSubmit");
  const { valid, errors, values } = validateRecord(readForm());

  if (!valid) {
    showValidationErrors(errors);
    toast("Please fix the highlighted fields.", { type: "error" });
    return;
  }

  const id = refs.form.elements.recordId.value;
  setBusy(submit, true, id ? "Saving…" : "Adding…");
  try {
    if (id) await api.updateRecord(id, values);
    else await api.createRecord(values);
    closeDialog(refs.recordDialog);
    toast(id ? "Record updated." : "Record added.", { type: "success" });
    await refreshAll();
  } catch (error) {
    toast(error.message, { type: "error", timeout: 8000 });
  } finally {
    setBusy(submit, false);
  }
}

async function removeRecord(record) {
  const ok = await confirmDialog({
    title: "Delete this record?",
    message: `${record.customerName} — ${record.traysTaken} trays of ${record.variety}, taken ${formatDate(record.dateTaken)}. This cannot be undone; the audit trail keeps a copy of the change.`,
    confirmLabel: "Delete record",
    danger: true,
  });
  if (!ok) return;

  try {
    await api.deleteRecord(record.id);
    toast("Record deleted.", { type: "success" });
    await refreshAll();
  } catch (error) {
    toast(error.message, { type: "error" });
  }
}

/* -------------------------------------------------------------------- CSV */

function exportCsv() {
  const rows = visibleRecords();
  if (rows.length === 0) {
    toast("There is nothing to export with the current filters.", { type: "error" });
    return;
  }
  downloadCsv(rows);
  toast(`Exported ${rows.length} ${rows.length === 1 ? "record" : "records"} to CSV.`, {
    type: "success",
  });
}

function renderImportResult(result) {
  const slot = document.querySelector("[data-import-result]");
  if (!slot) return;
  clear(slot);

  if (result.headerError) {
    slot.append(el("div", { class: "import-summary" },
      el("strong", { text: "Import cancelled" }),
      el("span", { text: result.headerError })
    ));
    return;
  }

  const imported = result.imported ?? 0;
  slot.append(el("div", { class: "import-summary" },
    el("strong", { text: "Validation summary" }),
    el("span", { text: `${result.total} data rows read · ${result.validCount} ready to import · ${result.failures.length} will be skipped` }),
    imported ? el("span", { text: `${imported} rows were saved.` }) : null
  ));

  if (result.failures.length) {
    const list = el("ul", { class: "import-errors" });
    result.failures.slice(0, 40).forEach((failure) => {
      list.append(el("li", {
        text: `Row ${failure.rowNumber}: ${failure.messages.join(" ")}`,
      }));
    });
    if (result.failures.length > 40) {
      list.append(el("li", { text: `…and ${result.failures.length - 40} more rows.` }));
    }
    slot.append(el("details", {},
      el("summary", { class: "text-sm", text: `Skipped rows (${result.failures.length})` }),
      list
    ));
  }
}

async function handleImport(event) {
  event.preventDefault();
  const fileInput = document.getElementById("csvFile");
  const submit = document.getElementById("importSubmit");
  const file = fileInput?.files?.[0];

  if (!file) {
    toast("Choose a CSV file first.", { type: "error" });
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    toast("That file is larger than 5 MB. Split it before importing.", { type: "error" });
    return;
  }

  setBusy(submit, true, "Importing…");
  try {
    const text = await file.text();
    const result = parseAndValidateCsv(text);

    if (result.headerError) {
      renderImportResult(result);
      toast(result.headerError, { type: "error", timeout: 9000 });
      return;
    }

    let imported = 0;
    if (result.valid.length > 0) {
      // One batch insert for every valid row.
      const response = await api.importRecords(result.valid.map((row) => row.values));
      imported = response.count;
    }

    const summary = {
      ...result,
      validCount: result.valid.length,
      failures: result.failures,
      imported,
    };
    renderImportResult(summary);

    if (imported > 0) {
      toast(
        result.failures.length
          ? `Imported ${imported} rows. ${result.failures.length} rows were skipped — see the details.`
          : `Imported ${imported} ${imported === 1 ? "record" : "records"}.`,
        { type: result.failures.length ? "info" : "success", timeout: 8000 }
      );
      fileInput.value = "";
      await refreshAll();
    } else {
      toast("No rows were imported. Check the highlighted row numbers.", {
        type: "error",
        timeout: 9000,
      });
    }
  } catch (error) {
    toast(error.message, { type: "error", timeout: 9000 });
  } finally {
    setBusy(submit, false);
  }
}

/* ------------------------------------------------------------------- sort */

function syncSortUI() {
  document.querySelectorAll("[data-sort]").forEach((button) => {
    const isActive = button.dataset.sort === state.sort.column;
    button.setAttribute(
      "aria-sort",
      isActive ? (state.sort.ascending ? "ascending" : "descending") : "none"
    );
    const slot = button.querySelector(".icon");
    if (slot) slot.replaceWith(icon(isActive && state.sort.ascending ? "arrowUp" : "arrowDown", { size: 14 }));
  });

  const value = `${state.sort.column}:${state.sort.ascending ? "asc" : "desc"}`;
  if (refs.sortSelect && refs.sortSelect.value !== value) {
    const option = Array.from(refs.sortSelect.options).find((opt) => opt.value === value);
    if (option) refs.sortSelect.value = value;
  }
}

function syncFilterChips() {
  document.querySelectorAll("[data-filter]").forEach((chip) => {
    chip.setAttribute("aria-pressed", String(chip.dataset.filter === state.filter));
  });
}

/* ------------------------------------------------------------------- boot */

function cacheRefs() {
  refs.stats = document.querySelector("[data-stats]");
  refs.recordCards = document.querySelector("[data-record-cards]");
  refs.recordsBody = document.querySelector("[data-records-body]");
  refs.recordsState = document.querySelector("[data-records-state]");
  refs.resultCount = document.querySelector("[data-result-count]");
  refs.searchInput = document.getElementById("searchInput");
  refs.sortSelect = document.getElementById("sortSelect");
  refs.form = document.getElementById("recordForm");
  refs.recordDialog = document.getElementById("recordDialog");
  refs.importDialog = document.getElementById("importDialog");
}

function wireEvents() {
  document.querySelectorAll("[data-print]").forEach((button) => {
    button.replaceChildren(icon("print", { size: 18 }),
      el("span", { class: "btn-label", text: "Print" }));
    button.addEventListener("click", () => {
      const printedAt = document.querySelector("[data-print-date]");
      if (printedAt) printedAt.textContent = formatDateTime(new Date().toISOString());
      window.print();
    });
  });

  document.querySelectorAll("[data-export]").forEach((button) => {
    button.replaceChildren(icon("download", { size: 18 }),
      el("span", { class: "btn-label", text: "Export CSV" }));
    button.addEventListener("click", exportCsv);
  });

  document.querySelectorAll("[data-import-open]").forEach((button) => {
    button.replaceChildren(icon("upload", { size: 18 }),
      el("span", { class: "btn-label", text: "Import CSV" }));
    button.addEventListener("click", () => {
      const slot = document.querySelector("[data-import-result]");
      if (slot) clear(slot);
      const input = document.getElementById("csvFile");
      if (input) input.value = "";
      openDialog(refs.importDialog, button);
    });
  });

  document.querySelector("[data-admin-only]")?.replaceChildren(
    icon("settings", { size: 18 }),
    el("span", { class: "btn-label", text: "Admin" }),
    el("span", { class: "sr-only", text: "Open the admin dashboard" })
  );

  document.querySelector("[data-signout]")?.replaceChildren(icon("logout", { size: 18 }));

  document.querySelectorAll("[data-add-record]").forEach((button) => {
    if (!button.querySelector(".icon")) button.prepend(icon("plus", { size: 18 }));
    button.addEventListener("click", () => openRecordDialog());
  });

  document.getElementById("recordForm")?.addEventListener("submit", submitRecord);
  document.getElementById("importForm")?.addEventListener("submit", handleImport);

  wireDialogDismiss(refs.recordDialog);
  wireDialogDismiss(refs.importDialog);

  // Inline validation on blur (never on every keystroke).
  ["customerName", "customerPhone", "variety", "customerLocation", "dateTaken", "traysTaken", "dateReturned", "traysDamaged"]
    .forEach((id) => {
      const input = document.getElementById(id);
      if (!input) return;
      input.addEventListener("blur", () => {
        const { errors } = validateRecord(readForm());
        const key = Object.keys(FIELD_ELEMENT_IDS).find((k) => FIELD_ELEMENT_IDS[k] === id);
        if (key) showFieldError(input, errors[key] ?? "");
      });
    });

  refs.searchInput?.addEventListener(
    "input",
    debounce((event) => {
      state.search = event.target.value;
      loadRecords();
    }, 300)
  );

  document.querySelectorAll("[data-filter]").forEach((chip) => {
    chip.addEventListener("click", () => {
      state.filter = chip.dataset.filter;
      syncFilterChips();
      renderList();
    });
  });

  refs.sortSelect?.addEventListener("change", (event) => {
    const [column, direction] = event.target.value.split(":");
    state.sort = { column, ascending: direction === "asc" };
    syncSortUI();
    loadRecords();
  });

  document.querySelectorAll("[data-sort]").forEach((button) => {
    button.addEventListener("click", () => {
      const column = button.dataset.sort;
      state.sort = state.sort.column === column
        ? { column, ascending: !state.sort.ascending }
        : { column, ascending: true };
      syncSortUI();
      loadRecords();
    });
  });

  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      [refs.recordDialog, refs.importDialog].forEach((dialog) => {
        if (dialog?.open) closeDialog(dialog);
      });
    }
  });
}

async function boot() {
  initTheme();
  hydrateIcons();
  cacheRefs();
  wireEvents();
  syncFilterChips();
  syncSortUI();

  const session = await initAuth({
    adminOnly: false,
    onReady: async (current) => {
      state.profile = current.profile;
      const bar = document.querySelector("[data-app-shell-bar]");
      if (bar) bar.hidden = false;
      await refreshAll();
    },
  });

  if (!session) {
    // Signed out: leave the dashboard empty rather than showing stale numbers.
    if (refs.stats) clear(refs.stats);
    if (refs.recordsBody) clear(refs.recordsBody);
    if (refs.recordCards) clear(refs.recordCards);
    if (refs.recordsState) clear(refs.recordsState);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.profile) refreshAll();
  });
}

boot();
