/**
 * Growtech Nurseries — shared validation.
 *
 * The same rules are enforced by Postgres (CHECK constraints) and again by the
 * admin-users function for credentials; this module is the client-side pass so
 * people get an inline message instead of a failed request.
 *
 * Rules:
 *   - customer name, phone, variety: required
 *   - phone: Kenyan mobile — 07XXXXXXXX, 01XXXXXXXX, +2547XXXXXXXX, 2541XXXXXXXX
 *   - date taken: required, not in the future
 *   - trays taken: integer >= 1
 *   - date returned: optional, not before the date taken, not in the future
 *   - trays damaged: integer >= 0 and <= trays taken
 */
import { parseDate, todayISO } from "./dates.js";

export const PHONE_HELP = "Use 07XX XXX XXX, 01XX XXX XXX or +254 7XX XXX XXX.";

/** Normalises a Kenyan mobile number to local 0XXXXXXXXX form. */
export function normalizePhone(value) {
  const raw = String(value ?? "").trim();
  const compact = raw.replace(/[\s()\-.]/g, "");
  if (!compact) return { ok: false, normalized: "", error: "Phone number is required." };

  let local = "";
  if (/^0(7|1)\d{8}$/.test(compact)) local = compact;
  else if (/^\+254(7|1)\d{8}$/.test(compact)) local = `0${compact.slice(4)}`;
  else if (/^254(7|1)\d{8}$/.test(compact)) local = `0${compact.slice(3)}`;
  else return { ok: false, normalized: compact, error: PHONE_HELP };

  return { ok: true, normalized: local, error: "" };
}

/** Local 07XXXXXXXX → +2547XXXXXXXX for tel: links. */
export function toTelHref(phone) {
  const { ok, normalized } = normalizePhone(phone);
  return ok ? `+254${normalized.slice(1)}` : String(phone ?? "").replace(/[^\d+]/g, "");
}

function isPositiveInteger(value) {
  return /^\d+$/.test(String(value ?? "").trim());
}

/**
 * @returns {{ errors: Record<string,string>, values: object, valid: boolean }}
 */
export function validateRecord(input = {}) {
  const errors = {};
  const today = todayISO();

  const customerName = String(input.customerName ?? "").trim();
  if (!customerName) errors.customerName = "Customer name is required.";
  else if (customerName.length < 2) errors.customerName = "Enter at least 2 characters.";
  else if (customerName.length > 120) errors.customerName = "Keep it under 120 characters.";

  const phone = normalizePhone(input.phone);
  if (!phone.ok) errors.phone = phone.error;

  const variety = String(input.variety ?? "").trim();
  if (!variety) errors.variety = "Variety is required.";
  else if (variety.length > 120) errors.variety = "Keep it under 120 characters.";

  const location = String(input.location ?? "").trim();
  if (location.length > 120) errors.location = "Keep it under 120 characters.";

  const dateTaken = String(input.dateTaken ?? "").trim();
  if (!dateTaken) errors.dateTaken = "Date taken is required.";
  else if (!parseDate(dateTaken)) errors.dateTaken = "Enter a valid date.";
  else if (dateTaken > today) errors.dateTaken = "The date taken cannot be in the future.";

  const traysTakenRaw = String(input.traysTaken ?? "").trim();
  let traysTaken = null;
  if (!traysTakenRaw) errors.traysTaken = "Trays taken is required.";
  else if (!isPositiveInteger(traysTakenRaw) || Number(traysTakenRaw) < 1)
    errors.traysTaken = "Trays taken must be a whole number of 1 or more.";
  else traysTaken = Number(traysTakenRaw);

  const dateReturned = String(input.dateReturned ?? "").trim();
  if (dateReturned) {
    if (!parseDate(dateReturned)) errors.dateReturned = "Enter a valid date.";
    else if (dateReturned > today) errors.dateReturned = "The return date cannot be in the future.";
    else if (dateTaken && !errors.dateTaken && dateReturned < dateTaken)
      errors.dateReturned = "The return date cannot be before the date taken.";
  }

  const damagedRaw = String(input.traysDamaged ?? "").trim();
  let traysDamaged = 0;
  if (damagedRaw) {
    if (!isPositiveInteger(damagedRaw)) {
      errors.traysDamaged = "Damaged trays must be a whole number (0 or more).";
    } else {
      traysDamaged = Number(damagedRaw);
      if (traysTaken !== null && traysDamaged > traysTaken) {
        errors.traysDamaged = `Cannot exceed the ${traysTaken} trays taken.`;
      }
    }
  }

  const values = {
    customerName,
    phone: phone.ok ? phone.normalized : String(input.phone ?? "").trim(),
    variety,
    location,
    dateTaken,
    traysTaken,
    dateReturned: dateReturned || null,
    traysDamaged,
  };

  return { errors, values, valid: Object.keys(errors).length === 0 };
}

/* ------------------------------------------------------------ credentials */

const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
const BLOCKED_PASSWORDS = new Set([
  "admin123",
  "staff123",
  "password",
  "password123",
  "growtech",
  "12345678",
]);

export function validateUsername(value) {
  const username = String(value ?? "").trim().toLowerCase();
  if (!username) return { ok: false, value: username, error: "Username is required." };
  if (!USERNAME_RE.test(username))
    return {
      ok: false,
      value: username,
      error: "3–32 characters: a–z, 0–9, dot, underscore or dash.",
    };
  return { ok: true, value: username, error: "" };
}

export function validatePassword(value) {
  const password = String(value ?? "");
  if (!password) return { ok: false, error: "Password is required." };
  if (password.length < 12)
    return { ok: false, error: "Use at least 12 characters." };
  const lower = password.toLowerCase();
  // Blocks the legacy admin123/staff123 style passwords and any obvious variant
  // such as "admin12345678".
  if (BLOCKED_PASSWORDS.has(lower) || Array.from(BLOCKED_PASSWORDS).some((bad) => lower.includes(bad)))
    return { ok: false, error: "That password contains a well-known phrase. Choose another." };
  if (!/[a-zA-Z]/.test(password) || !/\d/.test(password))
    return { ok: false, error: "Include at least one letter and one number." };
  return { ok: true, error: "" };
}

/** Rough strength meter for the UI: 0–4. */
export function passwordStrength(value) {
  const password = String(value ?? "");
  let score = 0;
  if (password.length >= 12) score += 1;
  if (password.length >= 16) score += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
  if (/\d/.test(password) && /[^a-zA-Z0-9]/.test(password)) score += 1;
  return Math.min(score, 4);
}
