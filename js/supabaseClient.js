/**
 * Growtech Nurseries — the only file that imports the Supabase SDK.
 * Pages import this through js/api.js and never talk to Supabase directly.
 *
 * Dependency: @supabase/supabase-js v2 (ESM build from esm.sh, pinned).
 * It is a plain <script type="module"> import, so the site stays static —
 * no bundler, no build step, no npm install at runtime.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const config = window.GROWTECH_CONFIG ?? {};

/** True when a real project URL/key has been configured. */
export const isConfigured =
  typeof config.SUPABASE_URL === "string" &&
  config.SUPABASE_URL.startsWith("https://") &&
  !config.SUPABASE_URL.includes("YOUR-PROJECT-REF") &&
  typeof config.SUPABASE_ANON_KEY === "string" &&
  config.SUPABASE_ANON_KEY.length > 20 &&
  !config.SUPABASE_ANON_KEY.includes("YOUR_");

export const supabaseConfig = {
  url: config.SUPABASE_URL ?? "",
  anonKey: config.SUPABASE_ANON_KEY ?? "",
  usernameEmailDomain: config.USERNAME_EMAIL_DOMAIN || "growtech.local",
  adminFunctionUrl:
    config.ADMIN_FUNCTION_URL ||
    `${(config.SUPABASE_URL ?? "").replace(/\/$/, "")}/functions/v1/admin-users`,
  overdueAfterDays: Number.isFinite(Number(config.OVERDUE_AFTER_DAYS))
    ? Number(config.OVERDUE_AFTER_DAYS)
    : 14,
};

/**
 * Single shared client. Sessions persist in localStorage and the auth token is
 * refreshed automatically, so the session carries between index.html and
 * admin.html — no more "Use Session" button.
 */
export const supabase = isConfigured
  ? createClient(supabaseConfig.url, supabaseConfig.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storageKey: "growtech-auth",
      },
      global: { headers: { "x-application-name": "growtech-nurseries" } },
    })
  : null;
