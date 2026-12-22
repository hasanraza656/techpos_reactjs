// Shared helpers for the two running-balance ledgers: customer khata (money owed to us)
// and supplier payables (money we owe). Money stays in scaled BigInt (see decimal.ts).
import { useSyncExternalStore } from "react";
import { formatted, scaled } from "./decimal";

function subscribeOnline(listener: () => void) {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}
export function useOnline() {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine);
}
/** Today's calendar date (YYYY-MM-DD) in the business time zone. */
export function businessToday(timeZone: string) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const part = (key: string) => parts.find((p) => p.type === key)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}
export function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
/** Server timestamps may be ISO or UTC "YYYY-MM-DD HH:MM:SS" (which Safari rejects). */
export function entryTime(value: string, timeZone: string) {
  const iso = value.includes("T") ? value : value.replace(" ", "T");
  const d = new Date(
    /^\d{4}-\d\d-\d\dT/.test(iso) && !/(Z|[+-]\d\d:?\d\d)$/.test(iso)
      ? iso + "Z"
      : iso,
  );
  return Number.isNaN(d.getTime())
    ? value
    : d.toLocaleString(undefined, {
        timeZone,
        dateStyle: "medium",
        timeStyle: "short",
      });
}
/** Canonical 2-dp amount for the wire, or a readable error. */
export function money(value: string, label: string, allowNegative = false) {
  const text = value.trim();
  let amount: bigint;
  try {
    amount = scaled(text || "x");
  } catch {
    throw new Error(`${label}: enter an amount like 1500 or 1500.50.`);
  }
  if (!allowNegative && amount < 0n)
    throw new Error(`${label} cannot be negative.`);
  if ((amount < 0n ? -amount : amount) >= 10n ** 14n)
    throw new Error(`${label} is outside the supported range.`);
  return amount;
}
/** Amount with an explicit sign for statements: +1,000.00 / −500.00. */
export function signed(amount: string) {
  try {
    const v = scaled(amount);
    return v > 0n ? `+${amount}` : v < 0n ? `−${formatted(-v)}` : amount;
  } catch {
    return amount;
  }
}
/** Scaled value, or 0 for missing/garbled input (display-only paths). */
export function scaledOr0(value: string | null | undefined, precision = 2) {
  try {
    return scaled(value ?? "0", precision);
  } catch {
    return 0n;
  }
}
