import { ApiError } from "./api";
import { formatted, scaled } from "./decimal";
import type { ReturnResult, SaleDocument } from "./operations";
import type { MessageKey, Translate } from "../i18n/core";

/** How money goes back to the customer on a return (server `ReturnService::REFUND_METHODS`). */
export type RefundMethod = "cash" | "card" | "bank_transfer" | "wallet" | "credit";
export const refundMethods: RefundMethod[] = [
  "cash",
  "card",
  "bank_transfer",
  "wallet",
  "credit",
];
/** A refund row as the server reports it; `exchange` = value applied to an exchange's new sale. */
export type RefundRow = {
  method: RefundMethod | "exchange";
  amount: string;
  reference: string | null;
};
/** A row the cashier is editing (amount as typed). */
export type RefundDraft = { method: RefundMethod; amount: string; reference: string };
/** Refund rows as sent to the server. */
export type WireRefund = { method: RefundMethod; amount: string; reference?: string };
/** `POST sales/{sale}/returns/preview`. */
export type RefundPreview = {
  total: string;
  tax_total: string;
  /** The server's default mix for the whole return. */
  refunds: RefundRow[];
  /** What each tender can still take back (advisory; the server does not cap explicit rows). */
  refundable: Partial<Record<"cash" | "card" | "bank_transfer" | "wallet", string>>;
  customer: null | {
    public_id: string;
    name: string;
    balance: string;
    open_credit: string;
  };
  lines: {
    product: string;
    name: string;
    quantity: string;
    total: string;
    tax: string;
  }[];
};
export type ExchangeSummary = {
  public_id: string;
  return_value: string;
  new_total: string;
  /** Always positive: the amount paid (pay) or refunded (refund). */
  net: string;
  direction: "pay" | "refund" | "even";
  created_at: string;
};
/** `POST exchanges` / `GET exchanges/{id}`. */
export type ExchangeResult = {
  return: ReturnResult;
  sale: SaleDocument;
  exchange: ExchangeSummary;
};
/** One line coming back, as both the return and exchange endpoints take it. */
export type ReturnLinePayload = {
  product: string;
  quantity: string;
  restock: boolean;
  serials?: string[];
};

/** Card / bank / wallet refunds name the card slip or transfer (≥ 3 characters). */
export const needsReference = (method: string) =>
  method === "card" || method === "bank_transfer" || method === "wallet";

/** Server amounts may arrive as numbers (`100`) or strings (`"100.00"`); show them as decimals. */
export function decimalText(value: string | number | null | undefined, precision = 2) {
  if (value === null || value === undefined || value === "") return "";
  const text = String(value);
  try {
    return formatted(scaled(text, precision), precision);
  } catch {
    return text;
  }
}

export const draftsFrom = (rows: RefundRow[]): RefundDraft[] =>
  rows
    .filter((r): r is RefundRow & { method: RefundMethod } => r.method !== "exchange")
    .map((r) => ({ method: r.method, amount: r.amount, reference: r.reference ?? "" }));

/** Sum of the rows in cents, or null while any amount is not a valid decimal. */
export function draftSum(rows: RefundDraft[]): bigint | null {
  try {
    return rows.reduce((a, r) => a + scaled(r.amount || "0"), 0n);
  } catch {
    return null;
  }
}

export type DraftProblem = "amount" | "reference" | null;
/** Row-level problem the cashier must fix before the server will accept it. */
export function rowProblem(row: RefundDraft): DraftProblem {
  try {
    if (scaled(row.amount || "0") <= 0n) return "amount";
  } catch {
    return "amount";
  }
  if (needsReference(row.method) && row.reference.trim().length < 3) return "reference";
  return null;
}

/** Canonical rows for the wire; throws on bad input (callers validate first). */
export function wireRefunds(rows: RefundDraft[]): WireRefund[] {
  return rows.map((r) => {
    const amount = formatted(scaled(r.amount), 2);
    const reference = r.reference.trim();
    return needsReference(r.method)
      ? { method: r.method, amount, reference }
      : { method: r.method, amount };
  });
}

/**
 * Client copy of the server's default refund mix (`ReturnService::defaultMix`) for an amount
 * smaller than the whole return (an exchange's refunded difference): khata still owed first,
 * then the sale's own tenders in proportion to what each received, each capped at what it can
 * still take back, anything left in cash.
 */
export function suggestedMix(
  amount: string,
  preview: RefundPreview,
  sale: SaleDocument,
): RefundRow[] {
  const toMethod: Record<string, "cash" | "card" | "bank_transfer" | "wallet"> = {
    cash: "cash",
    external_card: "card",
    bank_transfer: "bank_transfer",
    wallet: "wallet",
    exchange_credit: "cash",
  };
  const order = ["cash", "card", "bank_transfer", "wallet"] as const;
  const min = (a: bigint, b: bigint) => (a < b ? a : b);
  const want = scaled(amount);
  let credit = 0n;
  const customer = preview.customer;
  if (customer && sale.customer?.public_id === customer.public_id) {
    const open = scaled(customer.open_credit);
    if (open > 0n) {
      credit = min(min(want, open), scaled(customer.balance));
      if (credit < 0n) credit = 0n;
    }
  }
  const rest = want - credit;
  const weights: Record<string, bigint> = {};
  const references: Record<string, string> = {};
  for (const p of sale.payments) {
    const method = toMethod[p.method];
    if (!method) continue;
    weights[method] = (weights[method] ?? 0n) + scaled(p.amount);
    if (p.reference && references[method] === undefined) references[method] = p.reference;
  }
  if (weights.cash !== undefined) weights.cash -= scaled(sale.change_due || "0");
  for (const m of Object.keys(weights)) if (weights[m] <= 0n) delete weights[m];
  const caps: Record<string, bigint> = {};
  for (const m of Object.keys(weights))
    caps[m] = scaled(preview.refundable[m as "cash"] ?? "0.00");
  const alloc: Record<string, bigint> = { cash: 0n, card: 0n, bank_transfer: 0n, wallet: 0n };
  const weight = Object.values(weights).reduce((a, b) => a + b, 0n);
  if (weight > 0n)
    for (const [m, w] of Object.entries(weights))
      alloc[m] = min((rest * w) / weight, caps[m]);
  let left = rest - Object.values(alloc).reduce((a, b) => a + b, 0n);
  for (const m of order) {
    if (left <= 0n) break;
    const room = (caps[m] ?? 0n) - alloc[m];
    if (room > 0n) {
      const take = min(room, left);
      alloc[m] += take;
      left -= take;
    }
  }
  if (left > 0n) alloc.cash += left;
  const rows: RefundRow[] =
    credit > 0n ? [{ method: "credit", amount: formatted(credit), reference: null }] : [];
  for (const m of order)
    if (alloc[m] > 0n)
      rows.push({
        method: m,
        amount: formatted(alloc[m]),
        reference: m === "cash" ? null : (references[m] ?? null),
      });
  return rows;
}

/**
 * Validation messages of one request, split by field: `refunds` (the whole set), each
 * `refunds.N.<field>`, other named fields, and the rest for a general error box.
 */
export function splitErrors(error: unknown, prefix: string, named: string[] = []) {
  const block: string[] = [];
  const rows: Record<number, Partial<Record<"method" | "amount" | "reference", string>>> = {};
  const fields: Record<string, string> = {};
  let rest: unknown = error;
  if (error instanceof ApiError && error.status === 422 && Object.keys(error.errors).length) {
    const others: Record<string, string[]> = {};
    for (const [key, messages] of Object.entries(error.errors)) {
      const text = messages.join(" ");
      if (key === prefix) block.push(text);
      else if (key.startsWith(prefix + ".")) {
        const [index, field] = key.slice(prefix.length + 1).split(".");
        const n = Number(index);
        if (Number.isInteger(n) && (field === "method" || field === "amount" || field === "reference"))
          rows[n] = { ...rows[n], [field]: text };
        else block.push(text);
      } else if (named.includes(key)) fields[key] = text;
      else others[key] = messages;
    }
    rest = Object.keys(others).length
      ? new ApiError(Object.values(others).flat().join(" "), 422, others)
      : undefined;
  }
  return { block, rows, fields, rest };
}
export type RefundErrors = ReturnType<typeof splitErrors>;

/** Short label of a refund method (lists, receipts, reports). */
export const refundLabel = (t: Translate, method: string) =>
  (refundMethods as string[]).includes(method) || method === "exchange"
    ? t(`refund.m.${method}` as MessageKey)
    : method.replaceAll("_", " ");

/**
 * The first reason the rows cannot be sent yet, or null. `total` null = the refund amount is
 * not known yet (preview still loading), so nothing can be checked.
 */
export function refundBlocker(
  rows: RefundDraft[],
  total: string | null,
  needsCustomer: boolean,
): MessageKey | null {
  if (!rows.length) return "refund.addMethod";
  if (rows.some((r) => rowProblem(r) === "amount")) return "refund.amountPositive";
  if (rows.some((r) => rowProblem(r) === "reference")) return "refund.needReference";
  if (rows.filter((r) => r.method === "credit").length > 1) return "refund.oneKhata";
  if (total !== null && draftSum(rows) !== scaled(total)) return "refund.sumMismatch";
  if (needsCustomer && rows.some((r) => r.method === "credit"))
    return "refund.khataNeedsCustomer";
  return null;
}


/** Items coming back in the cashier, shown as a credit block in the cart. */
export type ExchangeCredit = {
  /** The original sale. */
  sale: SaleDocument;
  lines: ReturnLinePayload[];
  /** Server amounts per returned line (preview). */
  items: RefundPreview["lines"];
  /** Return value (server preview total). */
  value: string;
  preview: RefundPreview;
  reason: string;
};

/** Net of the new items against the returned items: what the customer pays or gets back. */
export function exchangeNet(credit: { value: string }, newTotal: string) {
  const net = scaled(newTotal) - scaled(credit.value);
  return {
    direction: net > 0n ? ("pay" as const) : net < 0n ? ("refund" as const) : ("even" as const),
    amount: formatted(net < 0n ? -net : net),
  };
}
