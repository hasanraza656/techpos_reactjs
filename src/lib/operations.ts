import { api } from "./api";
import { scaled } from "./decimal";
import type { RefundRow } from "./refunds";
export type Page<T> = {
  data: T[];
  current_page: number;
  last_page: number;
  total: number;
};
export type OpsBranch = {
  public_id: string;
  name: string;
  permissions: string[];
  /** Receipt address for this branch; null/absent → business receipt address. */
  address?: string | null;
  /** Receipt phone for this branch; null/absent → business receipt phone. */
  phone?: string | null;
};
export type PaperWidth = "58" | "80" | "a4";
/** Resolved receipt header (server `ReceiptSettings`), as printed on documents. */
export type ReceiptHeader = {
  display_name: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  tax_label: string;
  /** Null when the tax line is switched off or no registration number exists. */
  tax_number: string | null;
  header_note: string | null;
  policy: string | null;
  footer_message: string | null;
  show_logo: boolean;
  show_customer: boolean;
  /**
   * Printed language: `en`, `ur` or `both` (bilingual labels). Snapshotted with each
   * document; a snapshot without it is English.
   */
  language?: "en" | "ur" | "both";
};
/** Editable receipt settings (`GET/PUT settings/receipt`). */
export type ReceiptSettings = {
  show_logo: boolean;
  display_name: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  show_tax_number: boolean;
  header_note: string | null;
  policy: string | null;
  footer_message: string | null;
  show_customer: boolean;
  default_paper: PaperWidth;
  /** Absent on servers that predate receipt language (= English). */
  language?: "en" | "ur" | "both";
  updated_at?: string | null;
};
export type OpsSetup = {
  branches: OpsBranch[];
  warehouses: { public_id: string; name: string; branch: string }[];
  registers: { public_id: string; name: string; branch: string }[];
  shift: {
    public_id: string;
    branch: string;
    register: string;
    opening_float: string;
    expected_cash: string;
    opened_at: string;
  } | null;
  currency: string;
  timezone: string;
  /** Business-level receipt header. Absent on servers that predate receipt settings. */
  receipt?: ReceiptHeader;
  /** Current business logo descriptor (always current, never snapshotted). */
  logo?: { public_id: string; url: string } | null;
  /** Paper used when a device has no saved paper preference. */
  default_paper?: PaperWidth;
  modules: {
    pos: boolean;
    inventory: boolean;
    offline_basic: boolean;
    /** Customer credit (khata). Absent on servers that predate the feature. */
    customer_credit?: boolean;
    /** Supplier directory, payables, payments. Absent on servers that predate the feature. */
    suppliers?: boolean;
    /** Purchase orders and goods receipts (needs suppliers + inventory). */
    purchases?: boolean;
    /** Returns and exchanges. Absent on servers that predate it. */
    returns?: boolean;
    /** Repair tickets. Absent on servers that predate it. */
    repairs?: boolean;
  };
  /** Expiry warning window. Absent on servers that predate expiry tracking. */
  inventory_settings?: { expiry_warning_days: number };
};
export type Product = {
  image?: import("../components/ProductImage").MediaImage | null;
  public_id: string;
  name: string;
  alternate_name: string | null;
  sku: string;
  brand: string | null;
  type: "standard" | "weighted" | "service";
  unit: string;
  selling_price: string;
  wholesale_price: string | null;
  cost_price?: string;
  tax_rate: string;
  tax_inclusive: boolean;
  track_stock: boolean;
  active: boolean;
  reorder_level: string;
  stock_quantity: string;
  version: number;
  category: string | null;
  category_name: string | null;
  barcodes: { barcode: string; quantity: string }[];
  /** Scale PLU (1–99999) of a weighted product; absent on servers/caches that predate it. */
  plu?: number | null;
  /** Expiry dates are recorded for this product (basic expiry tracking). */
  track_expiry?: boolean;
  /** IMEI / serial-number tracking; absent on servers/caches that predate it (= none). */
  serial_tracking?: SerialTracking;
  /** Warranty given with each unit sold (0–120 months; null = none). */
  warranty_months?: number | null;
  warranty_note?: string | null;
  /**
   * Variant products: their product group (name and options). Null/absent for ordinary
   * products and on servers/caches that predate variants.
   */
  group?: ProductGroupSummary | null;
  /** Option values of a variant in the group's option order, e.g. {Colour: "Black"}. */
  variant_values?: Record<string, string> | null;
};
export type VariantOption = { name: string; values: string[] };
export type ProductGroupSummary = {
  public_id: string;
  name: string;
  options: VariantOption[];
};
export type SerialTracking = "none" | "serial" | "imei";
/** Whether a product needs an IMEI / serial number per unit. */
export const isSerialized = (p?: { serial_tracking?: string | null } | null) =>
  p?.serial_tracking === "serial" || p?.serial_tracking === "imei";
export type Customer = {
  public_id: string;
  name: string;
  phone: string | null;
  email: string | null;
  price_tier: "retail" | "wholesale";
  /** Khata balance the customer owes (decimal string), when credit is supported. */
  balance?: string;
  /** "0.00" means credit is off for this customer. */
  credit_limit?: string;
  marketing_consent?: boolean;
};
export type CartLine = {
  product: Product;
  quantity: string;
  discount: string;
  /** Serialized products: one IMEI / serial per unit (quantity = serials.length). */
  serials?: string[];
  /**
   * Price typed at the counter for a non-stock service line (e.g. repair charges); sent as
   * `price_override` (the server needs products.change_price). Absent = catalog price.
   */
  price?: string;
};
export type PaymentMethod =
  | "cash"
  | "external_card"
  | "bank_transfer"
  | "credit";
export type SalePayload = {
  idempotency_key: string;
  branch: string;
  warehouse: string;
  shift: string;
  customer?: string | null;
  lines: {
    product: string;
    quantity: string;
    discount: string;
    expected_unit_price: string;
    /** Required (one per unit) for serial-tracked products; omitted otherwise. */
    serials?: string[];
    /** Counter price of a service line (needs products.change_price). */
    price_override?: string;
  }[];
  cart_discount: string;
  expected_total: string;
  payments: {
    method: PaymentMethod;
    amount: string;
    reference?: string;
  }[];
  /** Over-limit credit sale approved by a `customers.credit_manage` holder (5–500 chars). */
  credit_override_reason?: string;
  /** Repair ticket this sale delivers (online only). */
  repair_ticket?: string;
  channel?: "online" | "offline";
  device_identifier?: string;
  cashier?: string;
  local_sequence?: number;
  payload_version?: 1;
  client_occurred_at?: string;
};
export type SaleDocument = {
  public_id: string;
  receipt_number: string;
  business_name: string;
  branch_name: string;
  currency: string;
  finalized_at: string;
  subtotal: string;
  line_discount: string;
  cart_discount: string;
  tax_total: string;
  total: string;
  change_due: string;
  amount_tendered: string;
  cost_total?: string;
  channel: string;
  /** Header snapshot taken at finalize; absent on documents cached before the feature. */
  receipt_header?: ReceiptHeader | null;
  /** Name of the cashier who rang up the sale. */
  cashier_name?: string | null;
  /** Null/absent for walk-in sales. Local offline receipts may carry it too. */
  customer?: {
    public_id?: string;
    name: string;
    phone?: string | null;
    /** Khata balance around this sale; only set when it had a credit tender. */
    balance_before?: string | null;
    balance_after?: string | null;
  } | null;
  lines: {
    name: string;
    product?: string;
    returned_quantity?: string;
    stock_tracked?: boolean;
    sku: string;
    quantity: string;
    unit_price: string;
    total: string;
    tax: string;
    line_discount: string;
    cart_discount: string;
    /** IMEI / serial numbers sold on this line (servers with serial tracking). */
    serials?: string[];
    /** Serials of this line already brought back by returns. */
    returned_serials?: string[];
    warranty_months?: number | null;
    warranty_note?: string | null;
    /** Y-m-d, tenant business date + months; null without warranty. */
    warranty_ends_at?: string | null;
  }[];
  payments: {
    method: string;
    amount: string;
    reference: string | null;
    verification: string;
  }[];
  /** Returns already recorded against this sale (servers with refund methods). */
  returns?: {
    public_id: string;
    receipt_number: string;
    total: string;
    created_at: string;
    refunds: RefundRow[];
    /** Exchange this return was part of. */
    exchange: string | null;
  }[];
  /** Repair ticket delivered by this sale (servers with repair tickets). */
  repair_ticket?: { public_id: string; number: string } | null;
  /** Set when this sale is the new sale of an exchange: the returned items it replaced. */
  exchange?: {
    public_id: string;
    return_value: string;
    new_total: string;
    net: string;
    direction: "pay" | "refund" | "even";
    created_at: string;
    return: {
      public_id: string;
      receipt_number: string;
      total: string;
      tax_total: string;
      sale: { public_id: string; receipt_number: string };
      refunds: RefundRow[];
      lines: {
        name: string;
        quantity: string | number;
        total: string | number;
        tax: string | number;
        restocked?: boolean | number;
        serials?: string[];
      }[];
    };
  } | null;
};
export type LedgerType =
  | "opening_balance"
  | "credit_sale"
  | "payment"
  | "credit_return"
  | "adjustment";
export type CollectionMethod = "cash" | "bank_transfer" | "external_card";
export type LedgerEntry = {
  public_id: string;
  type: LedgerType;
  /** Signed: + the customer owes more, − the customer owes less. */
  amount: string;
  balance_after: string;
  method: CollectionMethod | null;
  reference: string | null;
  note: string | null;
  /** Reason a credit manager gave for a sale above the credit limit. */
  override_reason?: string | null;
  sale: { public_id: string; receipt_number: string } | null;
  return: { public_id: string } | null;
  branch: string | null;
  actor: string | null;
  created_at: string;
};
export type CreditCustomer = {
  public_id: string;
  name: string;
  phone: string | null;
  balance: string;
  credit_limit: string;
  available: string;
};
export type CustomerStatement = {
  customer: CreditCustomer;
  from: string;
  to: string;
  opening_balance: string;
  closing_balance: string;
  entries: LedgerEntry[];
  current_page: number;
  last_page: number;
  per_page?: number;
  total?: number;
};
export type CustomerPayment = {
  public_id: string;
  amount: string;
  method: CollectionMethod;
  reference: string | null;
  note?: string | null;
  created_at: string;
  balance_before: string;
  balance_after: string;
  customer: { public_id: string; name: string; phone: string | null };
  branch: string;
  receipt_number: string;
  /** Current receipt header for the payment's branch (printed when created). */
  receipt_header?: ReceiptHeader | null;
};
/**
 * `POST sales/{uuid}/returns` result (the return document); the split appears for
 * sales that used credit. Older servers may omit the optional fields.
 */
export type ReturnResult = {
  public_id?: string;
  receipt_number: string;
  total: string;
  tax_total?: string;
  credit_amount?: string;
  cash_amount?: string;
  reason?: string;
  created_at?: string;
  /** Refund methods (servers with refund methods); `exchange` = applied to a new sale. */
  refunds?: RefundRow[];
  /** The sale this return belongs to. */
  sale?: { public_id: string; receipt_number: string };
  /** Exchange this return was part of, with its new sale. */
  exchange?: {
    public_id: string;
    return_value: string;
    new_total: string;
    net: string;
    direction: "pay" | "refund" | "even";
    created_at: string;
    sale: { public_id: string; receipt_number: string };
  } | null;
  lines?: {
    name: string;
    /** Decimal strings; exchange documents may send plain numbers. */
    quantity: string | number;
    total: string | number;
    tax?: string | number;
    restocked?: boolean | number;
    /** IMEI / serial numbers returned on this line. */
    serials?: string[];
  }[];
  /** Current receipt header for the return's branch (printed when created). */
  receipt_header?: ReceiptHeader | null;
};
export const ledgerLabels: Record<LedgerType, string> = {
  opening_balance: "Opening balance",
  credit_sale: "Credit sale",
  payment: "Payment received",
  credit_return: "Return to khata",
  adjustment: "Adjustment",
};
export const methodLabel = (method: string) =>
  method === "credit"
    ? "Credit (khata)"
    : method === "external_card"
      ? "Card (external terminal)"
      : method === "bank_transfer"
        ? "Bank transfer"
        : method === "cash"
          ? "Cash"
          : method.replaceAll("_", " ");
/** Limit, balance and available credit as scaled integers. Missing fields mean credit is off. */
export function creditState(
  c?: { balance?: string; credit_limit?: string } | null,
) {
  try {
    const limit = scaled(c?.credit_limit ?? "0");
    const balance = scaled(c?.balance ?? "0");
    return {
      limit,
      balance,
      available: limit > balance ? limit - balance : 0n,
      enabled: limit > 0n,
    };
  } catch {
    return { limit: 0n, balance: 0n, available: 0n, enabled: false };
  }
}
/**
 * One idempotency key per logical attempt: an unchanged retry (e.g. after a dropped
 * connection) reuses the key so the server replays the original result; any edit to the
 * body starts a new attempt with a fresh key instead of a 409 conflict.
 */
export function attemptKey(
  ref: { current: { fingerprint: string; key: string } | null },
  body: unknown,
) {
  const fingerprint = JSON.stringify(body);
  if (ref.current?.fingerprint !== fingerprint)
    ref.current = { fingerprint, key: crypto.randomUUID() };
  return ref.current.key;
}
/** Khata access for one branch: the plan entitlement plus that branch's grants. */
export function creditAccess(
  setup: OpsSetup | undefined,
  permissions: string[],
) {
  const feature = !!setup?.modules.customer_credit;
  return {
    feature,
    sell: feature && permissions.includes("customers.credit_sell"),
    collect: feature && permissions.includes("customers.collect"),
    manage: feature && permissions.includes("customers.credit_manage"),
  };
}
/** Statements and adjustments are business-level: a grant in any branch is enough. */
export function anyBranchGrant(setup: OpsSetup | undefined, permission: string) {
  return (
    !!setup?.modules.customer_credit &&
    setup.branches.some((b) => b.permissions.includes(permission))
  );
}
export const ops =<T>(path: string, init?: RequestInit) =>
  api<T>(`operations/${path}`, init);
export const query = (params: Record<string, string | number | undefined>) =>
  new URLSearchParams(
    Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== "")
      .map(([k, v]) => [k, String(v)]),
  ).toString();
