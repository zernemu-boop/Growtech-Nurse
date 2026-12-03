// =============================================================================
// Growtech Nurseries — admin-users Edge Function
//
// Only place the service-role key is used. It NEVER reaches the browser.
//
// Flow for every request:
//   1. Reject unless the Origin is in ALLOWED_ORIGINS (no wildcard CORS).
//   2. Verify the caller's JWT with the anon key.
//   3. Look up the caller's profiles row and require role = 'admin'.
//   4. Only then act with the service-role client.
//
// Actions (POST JSON { action, ... }):
//   create_user    { username, password, role }
//   set_role       { user_id, role }
//   reset_password { user_id, password }
//   delete_user    { user_id }
//
// Both auth.users.email and profiles.username use the synthetic address
// <username>@<USERNAME_EMAIL_DOMAIN> so staff can keep signing in by username.
// =============================================================================

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const USERNAME_EMAIL_DOMAIN =
  Deno.env.get("USERNAME_EMAIL_DOMAIN") ?? "growtech.local";

// Comma-separated list, e.g. "https://growtech.vercel.app,http://localhost:5173"
const ALLOWED_ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") ?? "")
  .split(",")
  .map((o) => o.trim().replace(/\/$/, ""))
  .filter(Boolean);

const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
const MIN_PASSWORD_LENGTH = 12;

// The passwords shipped in the legacy Flask app. Never allow them again.
const BLOCKED_PASSWORDS = new Set([
  "admin123",
  "staff123",
  "password",
  "password123",
  "growtech",
  "12345678",
]);

function corsHeaders(origin: string | null): Record<string, string> {
  const allowed = origin !== null && ALLOWED_ORIGINS.includes(origin);
  return {
    // No wildcard: when the origin is not allowlisted the header is simply
    // absent and the browser blocks the response.
    ...(allowed ? { "Access-Control-Allow-Origin": origin! } : {}),
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function json(
  body: unknown,
  status: number,
  origin: string | null,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), "Content-Type": "application/json" },
  });
}

function toEmail(username: string): string {
  return `${username}@${USERNAME_EMAIL_DOMAIN}`;
}

function validateUsername(value: unknown): string | null {
  if (typeof value !== "string") return "Username is required";
  const username = value.trim().toLowerCase();
  if (!USERNAME_RE.test(username)) {
    return "Username must be 3-32 characters: a-z, 0-9, dot, underscore or dash";
  }
  return null;
}

function validatePassword(value: unknown): string | null {
  if (typeof value !== "string") return "Password is required";
  if (value.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  }
  const lower = value.toLowerCase();
  if (
    BLOCKED_PASSWORDS.has(lower) ||
    Array.from(BLOCKED_PASSWORDS).some((bad) => lower.includes(bad))
  ) {
    return "That password contains a well-known phrase; choose a different one";
  }
  if (!/[a-zA-Z]/.test(value) || !/[0-9]/.test(value)) {
    return "Password must contain at least one letter and one number";
  }
  return null;
}

Deno.serve(async (req: Request): Promise<Response> => {
  const origin = req.headers.get("origin");

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405, origin);
  }
  if (ALLOWED_ORIGINS.length > 0 && !ALLOWED_ORIGINS.includes(origin ?? "")) {
    // Do not echo the origin; the browser will block this response.
    return json({ error: "Origin not allowed" }, 403, null);
  }
  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_ROLE_KEY) {
    return json({ error: "Function is not configured" }, 500, origin);
  }

  // ---- 1. authenticate the caller -----------------------------------------
  const authHeader = req.headers.get("Authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Missing bearer token" }, 401, origin);

  const callerClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } = await callerClient.auth.getUser();
  if (userError || !userData?.user) {
    return json({ error: "Invalid or expired session" }, 401, origin);
  }
  const caller = userData.user;

  // ---- 2. authorise: caller must be an admin --------------------------------
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: callerProfile, error: profileError } = await admin
    .from("profiles")
    .select("id, username, role")
    .eq("id", caller.id)
    .maybeSingle();

  if (profileError) return json({ error: "Could not verify your profile" }, 500, origin);
  if (!callerProfile || callerProfile.role !== "admin") {
    return json({ error: "Administrator access required" }, 403, origin);
  }

  // ---- 3. dispatch ---------------------------------------------------------
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400, origin);
  }

  const action = String(body.action ?? "");
  const role = body.role === undefined ? "staff" : String(body.role);
  const userId = body.user_id === undefined ? "" : String(body.user_id);

  if (!["admin", "staff"].includes(role)) {
    return json({ error: "role must be 'admin' or 'staff'" }, 400, origin);
  }

  try {
    switch (action) {
      // ---------------------------------------------------------------- create
      case "create_user": {
        const usernameError = validateUsername(body.username);
        if (usernameError) return json({ error: usernameError }, 400, origin);
        const passwordError = validatePassword(body.password);
        if (passwordError) return json({ error: passwordError }, 400, origin);

        const username = String(body.username).trim().toLowerCase();

        const { data: existing } = await admin
          .from("profiles")
          .select("id")
          .eq("username", username)
          .maybeSingle();
        if (existing) return json({ error: "That username is already taken" }, 409, origin);

        const { data: created, error: createError } = await admin.auth.admin.createUser({
          email: toEmail(username),
          password: String(body.password),
          email_confirm: true, // no SMTP needed for the synthetic address
          user_metadata: { username },
        });
        if (createError || !created.user) {
          return json({ error: createError?.message ?? "Could not create the user" }, 400, origin);
        }

        // The on_auth_user_created trigger always inserts role 'staff',
        // so promote here when an admin was requested.
        if (role === "admin") {
          const { error: promoteError } = await admin
            .from("profiles")
            .update({ role: "admin" })
            .eq("id", created.user.id);
          if (promoteError) {
            return json(
              { error: `User created but role update failed: ${promoteError.message}` },
              500,
              origin,
            );
          }
        }

        return json(
          { ok: true, user: { id: created.user.id, username, role, email: toEmail(username) } },
          201,
          origin,
        );
      }

      // -------------------------------------------------------------- set role
      case "set_role": {
        if (!userId) return json({ error: "user_id is required" }, 400, origin);
        if (userId === caller.id) {
          return json({ error: "You cannot change your own role" }, 400, origin);
        }
        const { error } = await admin.from("profiles").update({ role }).eq("id", userId);
        if (error) return json({ error: error.message }, 400, origin);
        return json({ ok: true, user_id: userId, role }, 200, origin);
      }

      // -------------------------------------------------------- reset password
      case "reset_password": {
        if (!userId) return json({ error: "user_id is required" }, 400, origin);
        const passwordError = validatePassword(body.password);
        if (passwordError) return json({ error: passwordError }, 400, origin);
        const { error } = await admin.auth.admin.updateUserById(userId, {
          password: String(body.password),
        });
        if (error) return json({ error: error.message }, 400, origin);
        return json({ ok: true, user_id: userId }, 200, origin);
      }

      // ----------------------------------------------------------- delete user
      case "delete_user": {
        if (!userId) return json({ error: "user_id is required" }, 400, origin);
        if (userId === caller.id) {
          return json({ error: "You cannot delete your own account" }, 400, origin);
        }
        const { error } = await admin.auth.admin.deleteUser(userId);
        if (error) return json({ error: error.message }, 400, origin);
        return json({ ok: true, user_id: userId }, 200, origin);
      }

      default:
        return json({ error: `Unknown action: ${action || "(none)"}` }, 400, origin);
    }
  } catch (err) {
    console.error("admin-users failure", err);
    return json({ error: "Unexpected server error" }, 500, origin);
  }
});
