// Stock count (physical inventory count): API types and helpers.
// Quantities are 3-dp decimal strings; all arithmetic goes through decimal.ts (scaled BigInt).
import { formatted, roundRatio, scaled } from "./decimal";
import { json } from "./api";
import { ops, query } from "./operations";
import type { OpsSetup, Page } from "./operations";
import { unwrap } from "./purchasing";

export type StockCountStatus = "in_progress" | "completed" | "cancelled";
export type StockCountScope = "all" | "category" | "products";
export type LineFilter = "all" | "counted" | "uncounted" | "variance";

type Ref = { public_id: string; name: string };

export type StockCountRow = {
  public_id: string;
  number: string;
  status: StockCountStatus;
  scope: StockCountScope;
  category: Ref | null;
  blind: boolean;
  warehouse: Ref | null;
  note: string | null;
  /** Name of the manager who started the count. */
  created_by: string | null;
  created_at: string;
  completed_at: string | null;
  cancelled_at: string | null;
  progress: { total: number; counted: number };
};
export type StockCountSummary = {
  total: number;
  counted: number;
  uncounted: number;
  /** The fields below are absent for a blind count viewed by a counter. */
  with_variance?: number;
  surplus_quantity?: string;
  shortage_quantity?: string;
  /** Money fields are null without `products.view_cost`. */
  surplus_value?: string | null;
  shortage_value?: string | null;
  net_value?: string | null;
};
export type StockCountDetail = StockCountRow & {
  branch: Ref;
  completion_note: string | null;
  cancel_reason: string | null;
  completed_by: string | null;
  cancelled_by: string | null;
  can: {
    /** May enter counted quantities. */
    count: boolean;
    /** May complete or cancel (`inventory.adjust`). */
    manage: boolean;
    view_cost: boolean;
    /** False only for a blind count seen by someone without `inventory.adjust`. */
    see_expected: boolean;
  };
  summary: StockCountSummary | null;
  /** Set on an idempotent replay of start/complete. */
  replayed?: boolean;
};
export type StockCountProduct = {
  public_id: string;
  name: string;
  sku: string;
  type: "standard" | "weighted" | "service" | string;
  unit?: string;
  barcode: string | null;
  category: string | null;
  /** IMEI / serial tracking ("none" | "serial" | "imei"); absent on older servers. */
  serial_tracking?: string;
};
export type StockCountLine = {
  product: StockCountProduct;
  /** Snapshotted when the line is first counted; null before that (and when hidden). */
  expected_quantity: string | null;
  /** Live warehouse stock while the count is open; null when hidden or closed. */
  current_quantity: string | null;
  counted_quantity: string | null;
  counted_by: string | null;
  counted_at: string | null;
  variance_quantity: string | null;
  unit_cost: string | null;
  variance_value: string | null;
  note: string | null;
};
export type LookupResult = {
  line: StockCountLine | null;
  product: {
    public_id: string;
    name: string;
    sku: string;
    type: string;
    track_stock: boolean;
  } | null;
};
export type LineChange = {
  product: string;
  counted_quantity: string | null;
  note?: string | null;
};
export type SaveLinesResult = {
  lines: StockCountLine[];
  progress: { total: number; counted: number };
};
export type StartCountPayload = {
  branch: string;
  warehouse: string;
  scope: StockCountScope;
  category?: string;
  products?: string[];
  blind?: boolean;
  note?: string | null;
};

export const COUNT_KEYS = ["inventory.count", "inventory.adjust"] as const;
export const MAX_SCOPE_PRODUCTS = 5000;
export const SAVE_BATCH = 500;
export const LINES_PER_PAGE = 100;
/** Largest counted quantity the server accepts (9999999999.999), as scaled 3-dp. */
const MAX_COUNTED = 9999999999999n;

export const countStatusLabels: Record<StockCountStatus, string> = {
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
};
export const scopeLabels: Record<StockCountScope, string> = {
  all: "Whole stockroom",
  category: "One category",
  products: "Selected products",
};
export const filterLabels: Record<LineFilter, string> = {
  all: "All",
  uncounted: "Not counted",
  counted: "Counted",
  variance: "Differences",
};

/** Who may use stock counts, per branch (from the operations bootstrap). */
export function stockCountAccess(setup: OpsSetup | undefined) {
  const feature = !!setup?.modules.inventory;
  const branches = setup?.branches ?? [];
  const readable = branches.filter((b) =>
    COUNT_KEYS.some((k) => b.permissions.includes(k)),
  );
  const manageable = branches.filter((b) =>
    b.permissions.includes("inventory.adjust"),
  );
  return {
    feature,
    readable,
    manageable,
    read: feature && readable.length > 0,
    start: feature && manageable.length > 0,
  };
}

// ───────────── API ─────────────

export const countKeys = {
  list: "stock-counts",
  detail: "stock-count",
  lines: "stock-count-lines",
} as const;

export function listCounts(
  params: { branch: string; warehouse?: string; status?: string; page: number },
  signal?: AbortSignal,
) {
  return ops<Page<StockCountRow>>("stock-counts?" + query(params), { signal });
}
export async function getCount(id: string, signal?: AbortSignal) {
  return unwrap<StockCountDetail>(
    await ops<unknown>(`stock-counts/${id}`, { signal }),
    "stock_count",
  );
}
export async function startCount(
  body: StartCountPayload & { idempotency_key: string },
) {
  return unwrap<StockCountDetail>(
    await ops<unknown>("stock-counts", json("POST", body)),
    "stock_count",
  );
}
export function getLines(
  id: string,
  params: {
    filter?: LineFilter;
    search?: string;
    category?: string;
    page?: number;
    per_page?: number;
  },
  signal?: AbortSignal,
) {
  return ops<Page<StockCountLine>>(
    `stock-counts/${id}/lines?` +
      query({ ...params, filter: params.filter === "all" ? undefined : params.filter }),
    { signal },
  );
}
/** Every line matching the filter, 500 per request (print sheets, review list). */
export async function allLines(
  id: string,
  params: { filter?: LineFilter; search?: string; category?: string } = {},
  signal?: AbortSignal,
) {
  const out: StockCountLine[] = [];
  for (let page = 1; ; page++) {
    const r = await getLines(id, { ...params, page, per_page: 500 }, signal);
    out.push(...r.data);
    if (page >= (r.last_page || 1) || page >= 100) break;
  }
  return out;
}
export function lookupCode(id: string, code: string, signal?: AbortSignal) {
  return ops<LookupResult>(
    `stock-counts/${id}/lookup?` + query({ code }),
    { signal },
  );
}
/** PUT in batches of ≤500 (set semantics, so a retry is safe). Returns the merged result. */
export async function saveLines(id: string, changes: LineChange[]) {
  const saved: StockCountLine[] = [];
  let progress: SaveLinesResult["progress"] | null = null;
  for (let i = 0; i < changes.length; i += SAVE_BATCH) {
    const r = await ops<SaveLinesResult>(
      `stock-counts/${id}/lines`,
      json("PUT", { lines: changes.slice(i, i + SAVE_BATCH) }),
    );
    saved.push(...(r.lines ?? []));
    progress = r.progress ?? progress;
  }
  return { lines: saved, progress };
}
export async function completeCount(
  id: string,
  body: { idempotency_key: string; note: string | null },
) {
  return unwrap<StockCountDetail>(
    await ops<unknown>(`stock-counts/${id}/complete`, json("POST", body)),
    "stock_count",
  );
}
export async function cancelCount(id: string, reason: string) {
  return unwrap<StockCountDetail>(
    await ops<unknown>(`stock-counts/${id}/cancel`, json("POST", { reason })),
    "stock_count",
  );
}

// ───────────── Quantity helpers (scaled 3-dp BigInt) ─────────────

const wholeOnly = (type: string | undefined) => type === "standard";

/**
 * Validate a typed counted quantity. Returns the canonical 3-dp wire string, or throws a
 * readable error. Standard products are counted in whole units; weighted allow 3 decimals.
 */
export function parseCounted(value: string, type: string | undefined): string {
  const text = value.trim().replace(/,/g, "");
  let v: bigint;
  try {
    v = scaled(text || "x", 3);
  } catch {
    throw new Error(
      wholeOnly(type)
        ? "Enter a whole number, like 12."
        : "Enter a number with at most 3 decimal places, like 2.5.",
    );
  }
  if (v < 0n) throw new Error("A count cannot be negative.");
  if (v > MAX_COUNTED) throw new Error("That number is too large.");
  if (wholeOnly(type) && v % 1000n !== 0n)
    throw new Error("This product is counted in whole units.");
  return formatted(v, 3);
}
/** counted + delta (scan = +1), never below zero. */
export function bumpCounted(current: string | null, delta: bigint = 1000n) {
  const base = (current === null ? null : safeScaled(current)) ?? 0n;
  const next = base + delta;
  return formatted(next < 0n ? 0n : next, 3);
}
function safeScaled(value: string | null | undefined, precision = 3) {
  if (value === null || value === undefined) return null;
  try {
    return scaled(value, precision);
  } catch {
    return null;
  }
}
/** counted − expected as scaled 3-dp, or null when either side is unknown. */
export function varianceOf(
  counted: string | null,
  expected: string | null,
): bigint | null {
  const c = safeScaled(counted);
  const e = safeScaled(expected);
  return c === null || e === null ? null : c - e;
}
/** variance (3 dp) × unit cost (4 dp), rounded half-up to 2 dp. */
export function varianceValue(variance: bigint, unitCost: string | null) {
  const c = safeScaled(unitCost, 4);
  return c === null ? null : roundRatio(variance * c, 100000n);
}
/** "12.500" → "12.5"; "8.000" → "8". */
export function qtyText(value: string | bigint | null | undefined) {
  if (value === null || value === undefined) return "";
  const text = typeof value === "bigint" ? formatted(value, 3) : value;
  return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
}
/** Signed quantity for differences: +2, −1.5, 0. */
export function signedQty(v: bigint | null) {
  if (v === null) return "—";
  if (v === 0n) return "0";
  return v > 0n ? `+${qtyText(v)}` : `−${qtyText(-v)}`;
}
/** Signed money (2 dp from a scaled value, or a server string of any precision). */
export function signedMoney(value: bigint | string | null | undefined) {
  if (value === null || value === undefined) return "—";
  let v: bigint;
  if (typeof value === "bigint") v = value;
  else {
    const four = safeScaled(value, 4);
    if (four === null) return value;
    v = roundRatio(four, 100n);
  }
  if (v === 0n) return "0.00";
  return v > 0n ? `+${formatted(v)}` : `−${formatted(-v)}`;
}
/** Comparable equality for two quantity strings ("8" vs "8.000"). */
export function sameQty(a: string | null, b: string | null) {
  if (a === null || b === null) return a === b;
  const x = safeScaled(a);
  const y = safeScaled(b);
  return x !== null && x === y;
}
