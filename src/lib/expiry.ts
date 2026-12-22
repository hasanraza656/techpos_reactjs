// Expiry dates (basic): API types, cashier alert cache, and display helpers.
// Remaining quantities are derived on the server (FEFO from on-hand); the client only shows them.
import { api, ApiError } from "./api";
import { businessStore } from "./offline";
import { ops, query } from "./operations";
import type { Page } from "./operations";
import { networkFailure } from "./sessionCache";
import type { Locale, Translate } from "../i18n/core";

export type ExpiryStatus = "expired" | "expiring" | "ok";
export type ExpiryRow = {
  product: {
    public_id: string;
    name: string;
    sku: string;
    unit: string;
    type: "standard" | "weighted" | "service";
  };
  warehouse: { public_id: string; name: string };
  lot: string;
  expiry_date: string;
  /** 0 = today, negative = expired that many days ago. */
  days_left: number;
  status: ExpiryStatus;
  remaining_quantity: string;
  /** Null without products.view_cost. */
  value: string | null;
};
export type ExpirySummary = {
  expired: number;
  expiring: number;
  warning_days: number;
};
export type ExpiryPage = Page<ExpiryRow> & {
  per_page?: number;
  summary: ExpirySummary;
};
export type ExpiryAlert = {
  product: string;
  status: "expired" | "expiring";
  expiry_date: string;
};
export type InventorySettings = {
  inventory: { expiry_warning_days: number; updated_at?: string | null };
  source: "defaults" | "saved";
};

export const expiryKeys = {
  list: "expiry",
  alerts: "expiry-alerts",
  settings: "inventory-settings",
} as const;

export function listExpiry(
  params: {
    branch: string;
    warehouse?: string;
    status: "expired" | "expiring" | "all";
    page?: number;
  },
  signal?: AbortSignal,
) {
  return ops<ExpiryPage>("expiry?" + query(params), { signal });
}
export const getInventorySettings = () =>
  api<InventorySettings>("settings/inventory");

/**
 * Cashier alert feed for one stockroom, cached on the device so badges still show
 * offline. A permission/module refusal means "no alerts", never a cashier error.
 */
export async function loadExpiryAlerts(
  tenant: string,
  user: string,
  warehouse: string,
  online: boolean,
): Promise<ExpiryAlert[]> {
  const key = `expiry-alerts:${warehouse}`;
  const cached = async () => {
    const db = businessStore(tenant, user);
    try {
      return (
        ((await db.metadata.get(key))?.value as ExpiryAlert[] | undefined) ?? []
      );
    } finally {
      db.close();
    }
  };
  if (!online) return cached();
  try {
    const rows = await ops<ExpiryAlert[]>(
      "expiry/alerts?" + query({ warehouse }),
    );
    const list = Array.isArray(rows) ? rows : [];
    const db = businessStore(tenant, user);
    try {
      await db.metadata.put({ key, value: list });
    } finally {
      db.close();
    }
    return list;
  } catch (e) {
    if (networkFailure(e)) return cached();
    if (e instanceof ApiError && e.status < 500) return [];
    throw e;
  }
}

/** "2027-01-05" → "05 Jan 2027" (Urdu month names in Urdu). Calendar date, no time zone shift. */
export function dateText(iso: string, locale: Locale) {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(locale === "ur" ? "ur-PK" : "en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
    numberingSystem: "latn",
  }).format(d);
}
/** Short numeric date for small labels: "2026-12-22" → "22-12-2026". */
export function shortDate(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return y && m && d ? `${d}-${m}-${y}` : iso;
}
export function daysLeftText(t: Translate, days: number) {
  if (days === 0) return t("expiry.today");
  if (days === 1) return t("expiry.tomorrow");
  if (days > 1) return t("expiry.inDays", { count: days });
  if (days === -1) return t("expiry.dayAgo");
  return t("expiry.daysAgo", { count: -days });
}
export function statusText(t: Translate, status: ExpiryStatus) {
  return status === "expired"
    ? t("expiry.statusExpired")
    : status === "expiring"
      ? t("expiry.statusExpiring")
      : t("expiry.statusOk");
}
