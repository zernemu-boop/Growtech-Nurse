/**
 * Growtech Nurseries — small UI toolkit shared by both pages.
 *
 * Nothing here renders user data with innerHTML: element helpers set text via
 * textContent. The only innerHTML use is for the developer-authored icon paths
 * below, which are constants.
 */

/* ---------------------------------------------------------------- elements */

/**
 * el("div", { class: "card", dataset: { id: 3 } }, "text", childEl)
 */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);

  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key === "text") node.textContent = String(value);
    else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === "checked" || key === "disabled" || key === "hidden" || key === "required") {
      node[key] = Boolean(value);
    } else {
      node.setAttribute(key, String(value));
    }
  }

  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

/* ------------------------------------------------------------------- icons */

const ICON_PATHS = {
  leaf: '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  print: '<path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 14h12v8H6z"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M17 8l-5-5-5 5"/><path d="M12 3v12"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.8.7A2 2 0 0 1 22 16.9Z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/>',
  tray: '<path d="M3 8h18l-1.5 10.5a2 2 0 0 1-2 1.5H6.5a2 2 0 0 1-2-1.5L3 8Z"/><path d="M7 8V5a5 5 0 0 1 10 0v3"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9"/><path d="M16 3.1a4 4 0 0 1 0 7.8"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 8v4l3 2"/>',
  edit: '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4Z"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  arrowUp: '<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>',
  arrowDown: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.5 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.5A2 2 0 0 0 16.7 4H7.3a2 2 0 0 0-1.8 1.5Z"/>',
  key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 8.3-8.3"/><path d="m16 6 3 3"/><path d="m19 3 3 3"/>',
};

export function icon(name, { size = 20, className = "icon" } = {}) {
  const span = document.createElement("span");
  span.className = className;
  span.setAttribute("aria-hidden", "true");
  span.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none"
    stroke="currentColor" stroke-width="1.8" stroke-linecap="round"
    stroke-linejoin="round" focusable="false">${ICON_PATHS[name] ?? ""}</svg>`;
  return span;
}

export function iconButton(name, label, { onClick, className = "btn btn-icon", ...rest } = {}) {
  const button = el("button", {
    type: "button",
    class: className,
    "aria-label": label,
    title: label,
    ...rest,
  }, icon(name));
  if (onClick) button.addEventListener("click", onClick);
  return button;
}

/* ------------------------------------------------------------------ toasts */

let toastRegion = null;

function getToastRegion() {
  if (!toastRegion) {
    toastRegion = document.getElementById("toast-region");
    if (!toastRegion) {
      toastRegion = el("div", {
        id: "toast-region",
        class: "toast-region",
        role: "status",
        "aria-live": "polite",
        "aria-atomic": "false",
      });
      document.body.append(toastRegion);
    }
  }
  return toastRegion;
}

/**
 * Replaces alert().
 * @param {string} message
 * @param {{ type?: "success"|"error"|"info", timeout?: number }} [options]
 */
export function toast(message, { type = "info", timeout = 5000 } = {}) {
  const region = getToastRegion();
  const iconName = type === "success" ? "check" : type === "error" ? "alert" : "clock";

  const node = el("div", { class: `toast toast-${type}`, role: type === "error" ? "alert" : "status" },
    icon(iconName, { size: 18 }),
    el("p", { class: "toast-text", text: message }),
    el("button", {
      type: "button",
      class: "toast-close",
      "aria-label": "Dismiss notification",
      onClick: () => remove(),
    }, icon("close", { size: 16 }))
  );

  const remove = () => {
    if (!node.isConnected) return;
    node.classList.add("toast-leaving");
    setTimeout(() => node.remove(), 180);
  };

  region.append(node);
  if (timeout > 0) setTimeout(remove, timeout);
  return remove;
}

/* ----------------------------------------------------- confirm (not confirm()) */

let confirmDialogEl = null;
let confirmResolve = null;

function buildConfirmDialog() {
  const title = el("h2", { class: "dialog-title", id: "confirm-title" });
  const message = el("p", { class: "dialog-message", id: "confirm-message" });
  const cancel = el("button", { type: "button", class: "btn btn-quiet", text: "Cancel" });
  const accept = el("button", { type: "submit", class: "btn btn-danger", text: "Confirm" });

  const form = el("form", { method: "dialog", class: "dialog-form" },
    el("div", { class: "dialog-body" }, title, message),
    el("footer", { class: "dialog-actions" }, cancel, accept)
  );

  const dialog = el("dialog", {
    class: "dialog dialog-confirm",
    "aria-labelledby": "confirm-title",
    "aria-describedby": "confirm-message",
  }, form);

  cancel.addEventListener("click", () => {
    dialog.close("cancel");
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    dialog.close("confirm");
  });
  dialog.addEventListener("close", () => {
    const ok = dialog.returnValue === "confirm";
    if (confirmResolve) confirmResolve(ok);
    confirmResolve = null;
  });
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    dialog.close("cancel");
  });

  dialog._parts = { title, message, accept, cancel };
  return dialog;
}

/**
 * Replaces confirm(). Resolves true when the user accepts.
 * @param {{ title?: string, message?: string, confirmLabel?: string, danger?: boolean }} options
 */
export function confirmDialog({
  title = "Are you sure?",
  message = "",
  confirmLabel = "Confirm",
  danger = false,
} = {}) {
  if (!confirmDialogEl) {
    confirmDialogEl = buildConfirmDialog();
    document.body.append(confirmDialogEl);
  }
  const { title: titleEl, message: messageEl, accept } = confirmDialogEl._parts;
  titleEl.textContent = title;
  messageEl.textContent = message;
  accept.textContent = confirmLabel;
  accept.className = danger ? "btn btn-danger" : "btn btn-primary";
  confirmDialogEl.returnValue = "";

  return new Promise((resolve) => {
    confirmResolve = resolve;
    confirmDialogEl.showModal();
    accept.focus();
  });
}

/* ----------------------------------------------------------------- dialogs */

export function openDialog(dialog, trigger) {
  if (!dialog) return;
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
  dialog._trigger = trigger ?? document.activeElement;
}

export function closeDialog(dialog) {
  if (!dialog) return;
  if (typeof dialog.close === "function") dialog.close();
  else dialog.removeAttribute("open");
  if (dialog._trigger instanceof HTMLElement) dialog._trigger.focus();
}

/** Wires every [data-close-dialog] button inside a dialog. */
export function wireDialogDismiss(dialog) {
  if (!dialog) return;
  dialog.querySelectorAll("[data-close-dialog]").forEach((button) => {
    button.addEventListener("click", () => closeDialog(dialog));
  });
  // Clicking the backdrop closes the dialog.
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) closeDialog(dialog);
  });
}

/* ---------------------------------------------------------------- feedback */

export function setBusy(button, busy, busyLabel = "Working…") {
  if (!button) return;
  if (busy) {
    button.dataset.label = button.textContent;
    button.textContent = busyLabel;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
  } else {
    if (button.dataset.label) button.textContent = button.dataset.label;
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
}

export function showFieldError(field, message) {
  if (!field) return;
  field.setAttribute("aria-invalid", message ? "true" : "false");
  const errorId = field.getAttribute("aria-describedby");
  const target = errorId ? document.getElementById(errorId.split(" ").pop()) : null;
  if (target) {
    target.textContent = message ?? "";
    target.hidden = !message;
  }
  const wrapper = field.closest(".field");
  if (wrapper) wrapper.classList.toggle("has-error", Boolean(message));
}

export function clearFieldErrors(form) {
  if (!form) return;
  form.querySelectorAll("[aria-invalid]").forEach((field) => {
    field.setAttribute("aria-invalid", "false");
    const errorId = field.getAttribute("aria-describedby");
    const target = errorId ? document.getElementById(errorId.split(" ").pop()) : null;
    if (target) {
      target.textContent = "";
      target.hidden = true;
    }
    const wrapper = field.closest(".field");
    if (wrapper) wrapper.classList.remove("has-error");
  });
}

export function skeletonRows(count = 4) {
  return Array.from({ length: count }, () =>
    el("div", { class: "skeleton-card", "aria-hidden": "true" },
      el("div", { class: "skeleton skeleton-line skeleton-line-lg" }),
      el("div", { class: "skeleton skeleton-line" }),
      el("div", { class: "skeleton skeleton-line skeleton-line-sm" })
    )
  );
}

export function emptyState({ iconName = "inbox", title, message, action } = {}) {
  return el("div", { class: "empty-state" },
    el("div", { class: "empty-icon" }, icon(iconName, { size: 28 })),
    el("h3", { class: "empty-title", text: title ?? "Nothing here yet" }),
    message ? el("p", { class: "empty-message", text: message }) : null,
    action ?? null
  );
}

export function debounce(fn, delay = 300) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

/* ------------------------------------------------------------------- theme */

const THEME_KEY = "growtech-theme";

export function initTheme() {
  const root = document.documentElement;
  let stored = null;
  try {
    stored = localStorage.getItem(THEME_KEY);
  } catch {
    stored = null;
  }
  if (stored === "light" || stored === "dark") root.dataset.theme = stored;

  const buttons = Array.from(document.querySelectorAll("[data-theme-toggle]"));

  const paint = () => {
    const effective = root.dataset.theme
      ? root.dataset.theme
      : window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
    buttons.forEach((button) => {
      button.setAttribute("aria-pressed", String(effective === "dark"));
      const label = effective === "dark" ? "Switch to light theme" : "Switch to dark theme";
      button.setAttribute("aria-label", label);
      button.title = label;
      button.replaceChildren(icon(effective === "dark" ? "sun" : "moon"));
    });
  };

  buttons.forEach((button) => {
    button.addEventListener("click", () => {
      const current = root.dataset.theme
        ?? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
      const next = current === "dark" ? "light" : "dark";
      root.dataset.theme = next;
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch {
        /* storage may be blocked; theme still applies for this page */
      }
      paint();
    });
  });

  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", paint);
  paint();
}

/**
 * Replaces <span data-icon="name"> placeholders in the HTML with real SVGs.
 * Keeps the icons in one place instead of duplicating SVG markup per page.
 */
export function hydrateIcons(root = document) {
  root.querySelectorAll("[data-icon]").forEach((node) => {
    const name = node.dataset.icon;
    node.replaceWith(icon(name, { size: node.dataset.iconSize ? Number(node.dataset.iconSize) : 20 }));
  });
}
