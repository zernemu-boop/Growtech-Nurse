/**
 * Growtech Nurseries — session gate shared by index.html and admin.html.
 *
 * One Supabase session for the whole app: signing in on either page is enough,
 * which replaces the legacy "Use Session" admin button.
 *
 * DOM contract (both pages):
 *   [data-auth-gate]     sign-in card, shown when there is no session
 *   [data-app-shell]     page content, shown once signed in
 *   [data-gate-message]  optional status line inside the gate
 *   [data-signin-form]   form with input[name=username] / input[name=password]
 *   [data-signin-error]  inline error paragraph
 *   [data-user-name] [data-user-role] [data-signout] [data-admin-only]
 *   [data-config-banner] shown when js/config.js still holds placeholders
 */
import { getCurrentUser, signIn, signOut, onAuthStateChange, isConfigured } from "./api.js";
import { el, icon, setBusy, toast } from "./ui.js";

function qs(selector, scope = document) {
  return scope.querySelector(selector);
}

function qsa(selector, scope = document) {
  return Array.from(scope.querySelectorAll(selector));
}

function showConfigBanner() {
  const banner = qs("[data-config-banner]");
  if (banner) banner.hidden = false;
  qsa("[data-signin-form] button[type=submit]").forEach((button) => {
    button.disabled = true;
  });
  const gateMessage = qs("[data-gate-message]");
  if (gateMessage) {
    gateMessage.textContent =
      "Supabase is not configured yet. Add SUPABASE_URL and SUPABASE_ANON_KEY to .env, then run node scripts/build-config.mjs.";
    gateMessage.hidden = false;
  }
}

function paintIdentity(profile) {
  qsa("[data-user-name]").forEach((node) => {
    node.textContent = profile?.username ?? "";
  });
  qsa("[data-user-role]").forEach((node) => {
    node.textContent = profile?.role ?? "";
    node.className = `role-badge role-${profile?.role ?? "staff"}`;
  });
  qsa("[data-admin-only]").forEach((node) => {
    node.hidden = profile?.role !== "admin";
  });
  qsa("[data-admin-page]").forEach((node) => {
    node.hidden = profile?.role !== "admin";
  });
}

/**
 * @param {{ adminOnly?: boolean, onReady: (session: {user: object, profile: object}) => void|Promise<void> }} options
 * @returns {Promise<{user: object, profile: object} | null>}
 */
export async function initAuth({ adminOnly = false, onReady } = {}) {
  const gate = qs("[data-auth-gate]");
  const shell = qs("[data-app-shell]");
  const form = qs("[data-signin-form]");
  const errorNode = qs("[data-signin-error]");
  const submitButton = form?.querySelector("button[type=submit]");

  const showGate = (message) => {
    if (gate) gate.hidden = false;
    if (shell) shell.hidden = true;
    document.body.classList.add("is-signed-out");
    if (message) {
      const gateMessage = qs("[data-gate-message]", gate ?? document);
      if (gateMessage) {
        gateMessage.textContent = message;
        gateMessage.hidden = false;
      }
    }
    (form?.querySelector("input[name=username]") ?? submitButton)?.focus({ preventScroll: true });
  };

  const showShell = () => {
    if (gate) gate.hidden = true;
    if (shell) shell.hidden = false;
    document.body.classList.remove("is-signed-out");
  };

  /** One submit handler for both pages. */
  if (form) {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (errorNode) {
        errorNode.textContent = "";
        errorNode.hidden = true;
      }

      const username = form.elements.username?.value?.trim() ?? "";
      const password = form.elements.password?.value ?? "";

      if (!username || !password) {
        if (errorNode) {
          errorNode.textContent = "Enter both your username and password.";
          errorNode.hidden = false;
        }
        return;
      }

      setBusy(submitButton, true, "Signing in…");
      try {
        const session = await signIn(username, password);
        if (!session) throw new Error("Sign-in failed. Please try again.");

        if (adminOnly && session.profile.role !== "admin") {
          await signOut();
          showGate("This page is for administrators. Sign in with an admin account.");
          return;
        }

        form.reset();
        paintIdentity(session.profile);
        showShell();
        toast(`Welcome back, ${session.profile.username}.`, { type: "success" });
        await onReady?.(session);
      } catch (error) {
        if (errorNode) {
          errorNode.textContent = error.message;
          errorNode.hidden = false;
        }
        qs("input[name=password]", form)?.focus();
      } finally {
        setBusy(submitButton, false);
      }
    });
  }

  /** Sign-out buttons. */
  qsa("[data-signout]").forEach((button) => {
    button.addEventListener("click", async () => {
      setBusy(button, true, "");
      try {
        await signOut();
      } finally {
        window.location.href = "index.html";
      }
    });
  });

  if (!isConfigured) {
    showConfigBanner();
    showGate();
    return null;
  }

  // Registered up front (not only after a successful page-load session) so a
  // refresh failure or a sign-out in another tab also returns a user who signed
  // in through the form on this page to the gate.
  onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") {
      paintIdentity(null);
      showGate("Your session ended. Please sign in again.");
    }
  });

  let session = null;
  try {
    session = await getCurrentUser();
  } catch (error) {
    showGate(error.message);
    return null;
  }

  if (!session) {
    showGate();
    return null;
  }

  if (adminOnly && session.profile.role !== "admin") {
    showGate("This page is for administrators. Ask an admin to upgrade your account, or go back to the records page.");
    const back = el("a", { class: "btn btn-primary", href: "index.html", text: "Back to records" });
    qs("[data-gate-message]")?.after(back);
    return null;
  }

  paintIdentity(session.profile);
  showShell();
  await onReady?.(session);

  return session;
}

/** Small helper used by the sign-in card footer. */
export function guestNote(text) {
  return el("p", { class: "hint", text });
}

export { icon };
