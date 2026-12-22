// Repair tickets (job cards) for the repair counter: types, API calls and small helpers.
// Money stays in decimal strings / scaled BigInt (decimal.ts); never floats.
import { api, json } from "./api";
import { ops, query } from "./operations";
import type { ReceiptHeader } from "./operations";
import { formatted, scaled } from "./decimal";

export const REPAIR_OPEN = [
  "received",
  "diagnosing",
  "waiting_parts",
  "in_repair",
  "ready",
] as const;
export type RepairOpenStatus = (typeof REPAIR_OPEN)[number];
export type RepairStatus =
  | RepairOpenStatus
  | "delivered"
  | "cancelled"
  | "unrepairable";
export const REPAIR_STATUSES: RepairStatus[] = [
  ...REPAIR_OPEN,
  "unrepairable",
  "delivered",
  "cancelled",
];
export type RepairCounts = Record<RepairOpenStatus, number>;

export type RepairRow = {
  public_id: string;
  number: string;
  status: RepairStatus;
  customer: { public_id: string | null; name: string; phone: string };
  device: { type: string; brand: string; model: string; serial: string | null };
  problem: string;
  estimate: string | null;
  deposits_total: string;
  assigned_to: { public_id: string; name: string } | null;
  promised_at: string | null;
  under_warranty: boolean;
  created_at: string;
  updated_at: string;
};
export type RepairList = {
  data: RepairRow[];
  current_page: number;
  last_page: number;
  total: number;
  counts: RepairCounts;
};
export type RepairEvent = {
  type: "created" | "status" | "note" | "assigned" | "deposit" | "sale" | "updated" | string;
  from_status: string | null;
  to_status: string | null;
  note: string | null;
  user: { name: string | null };
  created_at: string;
};
export type RepairDeposit = {
  public_id: string;
  amount: string;
  method: string;
  reference: string | null;
  created_at: string;
};
export type RepairTicket = {
  public_id: string;
  number: string;
  status: RepairStatus;
  branch: { public_id: string; name: string };
  customer: {
    public_id: string | null;
    name: string;
    phone: string;
    /** Khata balance; negative = store credit. Null for walk-in tickets. */
    balance: string | null;
  };
  device: { type: string; brand: string; model: string; serial: string | null };
  accessories: string | null;
  condition_note: string | null;
  problem: string;
  estimate: string | null;
  promised_at: string | null;
  assigned_to: { public_id: string; name: string } | null;
  created_by: { public_id: string; name: string } | null;
  under_warranty: boolean;
  warranty: {
    product_serial: boolean;
    ends_at: string | null;
    under_warranty: boolean;
    sale: { public_id: string; receipt_number: string } | null;
  };
  deposits: RepairDeposit[];
  deposits_total: string;
  sale: { public_id: string; receipt_number: string; total: string } | null;
  delivered_at: string | null;
  events: RepairEvent[];
  version: number;
  created_at: string;
  updated_at: string;
  /** Branch receipt header (current settings) plus the job card terms. */
  job_card: Partial<ReceiptHeader> & { terms_text: string };
  replayed?: boolean;
};
export type WarrantyCheck = {
  found: boolean;
  product: { name: string } | null;
  sale: { public_id: string; receipt_number: string; finalized_at: string } | null;
  warranty_ends_at: string | null;
  under_warranty: boolean;
};
/** Editable ticket fields (POST / PUT). */
export type RepairFields = {
  customer_name?: string | null;
  customer_phone?: string | null;
  device_type: string;
  brand: string;
  model: string;
  serial?: string | null;
  accessories?: string | null;
  condition_note?: string | null;
  problem: string;
  estimate?: string | null;
  promised_at?: string | null;
  assigned_to?: string | null;
};
export type DepositMethod = "cash" | "bank_transfer" | "wallet";
/** `GET members` row (needs business-wide employees.view). */
export type Member = {
  public_id: string;
  name: string;
  is_owner: boolean | number;
  assignments: { branch: string | null }[];
};

export const repairKeys = {
  list: "repairs",
  ticket: "repair",
  ready: "repairs-ready",
} as const;

export const listRepairs = (
  p: { branch: string; status: string; q?: string; page?: number },
  signal?: AbortSignal,
) => ops<RepairList>("repairs?" + query(p), { signal });
export const getRepair = (id: string, signal?: AbortSignal) =>
  ops<RepairTicket>(`repairs/${id}`, { signal });
export const createRepair = (
  body: RepairFields & { idempotency_key: string; branch: string; customer?: string | null },
) => ops<RepairTicket>("repairs", json("POST", body));
export const updateRepair = (
  id: string,
  body: Partial<RepairFields> & { version: number },
) => ops<RepairTicket>(`repairs/${id}`, json("PUT", body));
export const changeRepairStatus = (id: string, status: RepairStatus, note?: string) =>
  ops<RepairTicket>(
    `repairs/${id}/status`,
    json("POST", note ? { status, note } : { status }),
  );
export const addRepairNote = (id: string, note: string) =>
  ops<RepairTicket>(`repairs/${id}/notes`, json("POST", { note }));
export const addRepairDeposit = (
  id: string,
  body: {
    idempotency_key: string;
    shift?: string | null;
    amount: string;
    method: DepositMethod;
    reference?: string | null;
  },
) => ops<RepairTicket>(`repairs/${id}/deposits`, json("POST", body));
export const checkWarranty = (serial: string, signal?: AbortSignal) =>
  ops<WarrantyCheck>(
    "repairs/warranty-check?" + query({ serial }),
    { signal },
  );
export const listMembers = () => api<Member[]>("members");

/** Statuses an open/unrepairable ticket may be moved to by hand (not through a sale). */
export function nextStatuses(status: RepairStatus): RepairStatus[] {
  if (status === "delivered" || status === "cancelled") return [];
  if (status === "unrepairable") return ["delivered"];
  return [
    ...REPAIR_OPEN.filter((s) => s !== status),
    "unrepairable",
    ...(status === "ready" ? (["delivered"] as const) : []),
    "cancelled",
  ];
}
/** A reason (≥ 3 characters) is required for these moves. */
export const needsReason = (to: RepairStatus) =>
  to === "cancelled" || to === "unrepairable" || to === "delivered";
/** Ready / unrepairable tickets are delivered through a POS sale. */
export const deliverable = (status: RepairStatus) =>
  status === "ready" || status === "unrepairable";
export const isOpen = (status: RepairStatus) =>
  (REPAIR_OPEN as readonly string[]).includes(status);

/** Whole days between two instants (never negative). */
export function ageDays(createdAt: string, now: number) {
  const created = Date.parse(createdAt);
  if (Number.isNaN(created) || !now) return 0;
  return Math.max(0, Math.floor((now - created) / 86400000));
}
/** Estimate minus advance, or null when there is no estimate. */
export function balanceDue(estimate: string | null, deposits: string) {
  if (estimate === null) return null;
  try {
    return formatted(scaled(estimate) - scaled(deposits || "0"));
  } catch {
    return null;
  }
}
/** Pakistani mobile number in WhatsApp's international form (92…), or null. */
export function whatsappNumber(phone: string | null | undefined) {
  let digits = (phone ?? "").replace(/\D/g, "");
  if (digits.startsWith("0092")) digits = digits.slice(2);
  if (digits.startsWith("92") && digits.length === 12) return digits;
  if (digits.startsWith("0") && digits.length === 11) return "92" + digits.slice(1);
  if (digits.startsWith("3") && digits.length === 10) return "92" + digits;
  return digits.length >= 10 && digits.length <= 15 && !digits.startsWith("0")
    ? digits
    : null;
}
export const whatsappLink = (phone: string, text: string) =>
  `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
/** "Samsung A15" — brand and model without repeating the brand. */
export function deviceName(d: { type?: string; brand: string; model: string }) {
  const model = d.model.trim();
  const brand = d.brand.trim();
  return model.toLowerCase().startsWith(brand.toLowerCase())
    ? model
    : `${brand} ${model}`.trim();
}
/** Optional text field for the wire: trimmed, empty → null. */
export const optional = (value: string) => value.trim() || null;
/** Business-date (YYYY-MM-DD) of an instant in ms; "" when unknown. */
export function todayAt(ms: number, timeZone: string) {
  if (!ms) return "";
  try {
    const parts = new Intl.DateTimeFormat("en", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(ms);
    const part = (key: string) => parts.find((p) => p.type === key)?.value;
    return `${part("year")}-${part("month")}-${part("day")}`;
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}
