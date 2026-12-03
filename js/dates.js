/**
 * Growtech Nurseries — date helpers.
 * Dates from Postgres `date` columns arrive as "YYYY-MM-DD"; timestamps as ISO.
 * Everything is formatted readably (3 Aug 2026) instead of raw ISO.
 */

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const dayFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

const dateTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Parses "YYYY-MM-DD" as a local date (avoids the UTC off-by-one shift). */
export function parseDate(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const text = String(value).trim();
  if (!text) return null;
  const parsed = DATE_ONLY.test(text) ? new Date(`${text}T00:00:00`) : new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** "2026-08-03" → "3 Aug 2026". Empty/invalid → "—". */
export function formatDate(value) {
  const date = parseDate(value);
  return date ? dayFormatter.format(date) : "—";
}

/** Timestamp → "3 Aug 2026, 14:05". */
export function formatDateTime(value) {
  const date = parseDate(value);
  return date ? dateTimeFormatter.format(date) : "—";
}

/** Local "YYYY-MM-DD" for date inputs and comparisons. */
export function toISODate(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function todayISO() {
  return toISODate(new Date());
}

/** Whole days between two dates (b - a), ignoring the time of day. */
export function daysBetween(a, b = new Date()) {
  const start = parseDate(a);
  const end = parseDate(b);
  if (!start || !end) return null;
  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  const startUTC = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
  const endUTC = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
  return Math.round((endUTC - startUTC) / MS_PER_DAY);
}

/** True when a tray is still out and has been out longer than the threshold. */
export function isOverdue(record, afterDays = 14) {
  if (!record || record.dateReturned) return false;
  const age = daysBetween(record.dateTaken);
  return age !== null && age > afterDays;
}

export function daysOutLabel(record) {
  const age = daysBetween(record?.dateTaken);
  if (age === null) return "";
  if (age <= 0) return "today";
  return age === 1 ? "1 day out" : `${age} days out`;
}
