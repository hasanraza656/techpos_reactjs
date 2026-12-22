// IMEI / serial numbers and warranty: API types, client-side normalization (mirrors the
// server's SerialNumbers::normalize) and display helpers.
import { ops, query } from "./operations";
import type { SerialTracking } from "./operations";
import type { MessageKey, Translate } from "../i18n/core";

export type AvailableSerial = {
  public_id: string;
  serial: string;
  received_at: string | null;
  product: {
    public_id: string;
    name: string;
    sku: string;
    serial_tracking: SerialTracking;
    warranty_months: number | null;
    warranty_note: string | null;
  };
};
export type SerialStatus = "in_stock" | "sold" | "written_off";
export type SerialEventType = "received" | "sold" | "returned" | "written_off";
export type SerialLookupRow = {
  public_id: string;
  serial: string;
  product: {
    public_id: string;
    name: string;
    sku: string;
    serial_tracking: SerialTracking;
  };
  status: SerialStatus;
  warehouse: string | null;
  sale: {
    public_id: string;
    receipt_number: string;
    finalized_at: string;
    customer: string | null;
    cashier: string | null;
  } | null;
  warranty: {
    months: number | null;
    note: string | null;
    ends_at: string | null;
    status: "active" | "expired" | "none";
    days_left: number | null;
  };
  events: {
    type: SerialEventType;
    at: string;
    source_type: string | null;
    source_id: string | null;
    reference: string | null;
    warehouse: string | null;
    user: string | null;
    note: string | null;
  }[];
};

/** Most serials one line may carry (server limit). */
export const MAX_SERIALS = 500;

/** Luhn check (IMEI check digit). */
export function luhn(digits: string) {
  if (!/^\d+$/.test(digits)) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}
/** Canonical form: digits only for IMEI; otherwise trimmed, single-spaced, upper case. */
export function cleanSerial(mode: SerialTracking | undefined, raw: string) {
  return mode === "imei"
    ? raw.replace(/\D+/g, "")
    : raw.replace(/\s+/g, " ").trim().toUpperCase();
}
/** Why a (cleaned) serial is not acceptable for the mode, or null when it is valid. */
export function serialProblem(
  mode: SerialTracking | undefined,
  value: string,
): "invalidImei" | "badCheckDigit" | "invalidSerial" | null {
  if (mode === "imei") {
    if (!/^\d{15}$/.test(value)) return "invalidImei";
    return luhn(value) ? null : "badCheckDigit";
  }
  return /^[A-Z0-9/\- ]{3,60}$/.test(value) && /[A-Z0-9]/.test(value)
    ? null
    : "invalidSerial";
}
export function serialProblemText(
  t: Translate,
  problem: NonNullable<ReturnType<typeof serialProblem>> | "duplicate",
  value: string,
) {
  return t(`serial.${problem}` as MessageKey, { value });
}
/** Split pasted text into entries (newlines, tabs, commas, semicolons). */
export function splitSerials(text: string) {
  return text
    .split(/[\r\n\t,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}
/** Problems per entry (index → message) for an entered list, including duplicates. */
export function serialIssues(
  t: Translate,
  mode: SerialTracking | undefined,
  values: string[],
) {
  const issues = new Map<number, string>();
  const seen = new Map<string, number>();
  values.forEach((v, i) => {
    const problem = serialProblem(mode, v);
    if (problem) {
      issues.set(i, serialProblemText(t, problem, v));
      return;
    }
    const first = seen.get(v);
    if (first !== undefined) issues.set(i, serialProblemText(t, "duplicate", v));
    else seen.set(v, i);
  });
  return issues;
}
/**
 * Receipts and sale documents do not carry the tracking mode: a list of only 15-digit
 * numbers is printed as IMEI, anything else as a serial number.
 */
export const looksLikeImei = (serials: string[]) =>
  serials.length > 0 && serials.every((s) => /^\d{15}$/.test(s));

/**
 * Why a list of new serials can't be posted yet (bad format, duplicate, wrong count), or
 * null. `expected` = units on the line when the quantity is fixed elsewhere.
 */
export function serialEntryError(
  t: Translate,
  mode: SerialTracking | undefined,
  values: string[],
  name: string,
  expected?: number,
) {
  if (values.length > MAX_SERIALS) return t("serial.tooMany");
  if (serialIssues(t, mode, values).size) return `${name}: ${t("serial.fixErrors")}`;
  if (expected !== undefined && values.length !== expected)
    return t("serial.countMismatch", {
      name,
      quantity: expected,
      count: values.length,
    });
  return null;
}

/** In-stock units of a warehouse (optionally one product, optionally containing `q`). */
export function availableSerials(
  params: { warehouse: string; product?: string; q?: string },
  signal?: AbortSignal,
) {
  return ops<{ data: AvailableSerial[] }>(
    "serials/available?" + query(params),
    { signal },
  ).then((r) => r.data);
}
export function lookupSerials(q: string, signal?: AbortSignal) {
  return ops<{ data: SerialLookupRow[] }>(
    "serials/lookup?" + query({ q }),
    { signal },
  ).then((r) => r.data);
}
/**
 * The in-stock unit whose serial equals `code` (IMEI digits or upper-cased serial), when
 * the scanned text names exactly one unit in this warehouse. Partial matches don't count.
 */
export async function findAvailableSerial(
  warehouse: string,
  code: string,
  signal?: AbortSignal,
): Promise<AvailableSerial | null> {
  const text = code.replace(/\s+/g, " ").trim().toUpperCase();
  const digits = text.replace(/\D+/g, "");
  if (text.length < 3) return null;
  const rows = await availableSerials({ warehouse, q: text }, signal);
  const exact = rows.filter(
    (r) =>
      r.serial === text ||
      (r.product.serial_tracking === "imei" && digits.length === 15 && r.serial === digits),
  );
  return exact.length === 1 ? exact[0] : null;
}

/** Today's date (Y-m-d) in a time zone. */
export function businessDate(timeZone: string, now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const part = (key: string) => parts.find((p) => p.type === key)?.value;
    return `${part("year")}-${part("month")}-${part("day")}`;
  } catch {
    return now.toISOString().slice(0, 10);
  }
}
/**
 * Warranty end (Y-m-d) = start + months without overflowing into the next month
 * (31 Jan + 1 month → 28/29 Feb), like the server. Null for no warranty.
 */
export function warrantyEnd(months: number | null | undefined, start: string) {
  if (!months) return null;
  const [y, m, d] = start.split("-").map(Number);
  if (!y || !m || !d) return null;
  const total = y * 12 + (m - 1) + months;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(d, last);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
/** "22 Dec 2027" — fixed, LTR-friendly date for receipts (Western digits). */
export function receiptDate(iso: string) {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(d);
}
