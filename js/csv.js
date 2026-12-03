/**
 * Growtech Nurseries — CSV export/import.
 *
 * Export: every field is quoted and escaped correctly, and values that a
 * spreadsheet could execute (=, +, -, @) are neutralised to stop CSV/formula
 * injection.
 *
 * Import: parses quoted fields including embedded commas and newlines,
 * validates every row with the shared rules, then the caller inserts the valid
 * rows in ONE batch and reports which file rows failed.
 */
import { validateRecord } from "./validate.js";

export const EXPORT_COLUMNS = [
  "id",
  "customer_name",
  "phone",
  "variety",
  "location",
  "date_taken",
  "trays_taken",
  "date_returned",
  "trays_damaged",
  "created_by_username",
  "created_at",
];

/** Header aliases so files exported by the legacy app still import. */
const HEADER_ALIASES = {
  customer_name: "customer_name",
  name: "customer_name",
  customername: "customer_name",
  phone: "phone",
  variety: "variety",
  location: "location",
  date_taken: "date_taken",
  datetaken: "date_taken",
  trays_taken: "trays_taken",
  traystaken: "trays_taken",
  date_returned: "date_returned",
  datereturned: "date_returned",
  trays_damaged: "trays_damaged",
  traysdamaged: "trays_damaged",
};

export const MAX_IMPORT_ROWS = 2000;

/* -------------------------------------------------------------------- write */

/** Guards against spreadsheet formula injection. Numbers are left alone. */
function guardFormula(value) {
  if (typeof value === "number") return String(value);
  const text = value === null || value === undefined ? "" : String(value);
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

function escapeCell(value) {
  const safe = guardFormula(value);
  // Quote whenever the cell contains a delimiter, quote, newline or edge space.
  if (/[",\r\n]/.test(safe) || safe !== safe.trim()) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function toCsv(records) {
  const lines = [EXPORT_COLUMNS.join(",")];
  for (const record of records) {
    const cells = [
      record.id,
      record.customerName,
      record.phone,
      record.variety,
      record.location,
      record.dateTaken,
      record.traysTaken,
      record.dateReturned ?? "",
      record.traysDamaged,
      record.createdByUsername,
      record.createdAt,
    ].map(escapeCell);
    lines.push(cells.join(","));
  }
  // Leading BOM keeps Excel from mangling accented names.
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/** Triggers a download in the browser. */
export function downloadCsv(records, filename = `growtech-records-${new Date().toISOString().slice(0, 10)}.csv`) {
  const blob = new Blob([toCsv(records)], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the browser a tick to start the download before revoking.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* --------------------------------------------------------------------- read */

/** RFC 4180 parser: handles quotes, escaped quotes, CRLF and embedded newlines. */
export function parseCsv(text) {
  const input = String(text ?? "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];

    if (inQuotes) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\r") {
      if (input[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }

  // last field / row (only if the file did not end with a newline)
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => String(cell).trim() !== ""));
}

/**
 * Parses and validates a CSV file.
 * @returns {{
 *   valid: Array<{ rowNumber: number, values: object }>,
 *   failures: Array<{ rowNumber: number, messages: string[] }>,
 *   headerError?: string,
 *   total: number
 * }}
 */
export function parseAndValidateCsv(text) {
  const rows = parseCsv(text);
  const result = { valid: [], failures: [], total: 0 };

  if (rows.length === 0) {
    result.headerError = "The file is empty.";
    return result;
  }

  const header = rows[0].map((cell) => String(cell).trim().toLowerCase());
  const indexByField = {};
  header.forEach((name, index) => {
    const field = HEADER_ALIASES[name];
    if (field && indexByField[field] === undefined) indexByField[field] = index;
  });

  const required = ["customer_name", "phone", "variety", "date_taken", "trays_taken"];
  const missing = required.filter((field) => indexByField[field] === undefined);
  if (missing.length > 0) {
    result.headerError = `The file is missing these columns: ${missing.join(", ")}. Download a CSV export first to get the correct header row.`;
    return result;
  }

  const dataRows = rows.slice(1);
  result.total = dataRows.length;
  if (dataRows.length > MAX_IMPORT_ROWS) {
    result.headerError = `Too many rows (${dataRows.length}). Import at most ${MAX_IMPORT_ROWS} at a time.`;
    return result;
  }

  dataRows.forEach((cells, index) => {
    // +2: 1 for the header row, 1 to make it 1-based like a spreadsheet
    const rowNumber = index + 2;
    const pick = (field) => {
      const at = indexByField[field];
      return at === undefined ? "" : String(cells[at] ?? "").trim();
    };

    const { valid, errors, values } = validateRecord({
      customerName: pick("customer_name"),
      phone: pick("phone"),
      variety: pick("variety"),
      location: pick("location"),
      dateTaken: pick("date_taken"),
      traysTaken: pick("trays_taken"),
      dateReturned: pick("date_returned"),
      traysDamaged: pick("trays_damaged"),
    });

    if (valid) result.valid.push({ rowNumber, values });
    else {
      result.failures.push({
        rowNumber,
        messages: Object.entries(errors).map(([field, message]) => `${labelFor(field)}: ${message}`),
      });
    }
  });

  return result;
}

const FIELD_LABELS = {
  customerName: "Customer name",
  phone: "Phone",
  variety: "Variety",
  location: "Location",
  dateTaken: "Date taken",
  traysTaken: "Trays taken",
  dateReturned: "Date returned",
  traysDamaged: "Trays damaged",
};

export function labelFor(field) {
  return FIELD_LABELS[field] ?? field;
}
