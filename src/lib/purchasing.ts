// Suppliers & purchasing (kharidari): API types and helpers.
// Sign convention on the supplier ledger: + we owe the supplier more, − we owe less.
import { formatted, roundRatio, scaled } from "./decimal";
import type { CollectionMethod, OpsSetup, SerialTracking } from "./operations";

export type Supplier = {
  public_id: string;
  name: string;
  phone: string | null;
  email: string | null;
  /** What we owe this supplier (decimal string). */
  balance: string;
  /** Only present if the server includes them; the list contract does not. */
  address?: string | null;
  notes?: string | null;
};
export type SupplierLedgerType =
  | "opening_balance"
  | "purchase"
  | "payment"
  | "adjustment";
export type SupplierLedgerEntry = {
  public_id: string;
  type: SupplierLedgerType;
  /** Signed: + we owe more (a purchase), − we owe less (a payment). */
  amount: string;
  balance_after: string;
  method: CollectionMethod | null;
  reference: string | null;
  note: string | null;
  goods_receipt: { public_id: string; number: string } | null;
  branch: string | null;
  actor: string | null;
  created_at: string;
};
export type SupplierStatement = {
  supplier: {
    public_id: string;
    name: string;
    phone: string | null;
    balance: string;
  };
  from: string;
  to: string;
  opening_balance: string;
  closing_balance: string;
  entries: SupplierLedgerEntry[];
  current_page: number;
  last_page: number;
  per_page?: number;
  total?: number;
};
export type SupplierPayment = {
  public_id: string;
  amount: string;
  method: CollectionMethod;
  reference: string | null;
  note?: string | null;
  created_at: string;
  balance_before: string;
  balance_after: string;
  supplier: { public_id: string; name: string; phone: string | null };
  branch: string | null;
  /** Payment voucher number (TP-SPAY-…). Deliberately not `receipt_number`. */
  number: string;
};
export type PurchaseOrderStatus =
  | "draft"
  | "ordered"
  | "partially_received"
  | "received"
  | "cancelled";
/** The contract leaves header `branch`/`warehouse` loosely typed: a name, an id, or {public_id,name}. */
export type PlaceRef = string | { public_id: string; name?: string } | null;
export type PurchaseOrderRow = {
  public_id: string;
  number: string;
  status: PurchaseOrderStatus;
  supplier: { public_id: string; name: string };
  /** Branch name; `branch_public_id` is the uuid to send back. */
  branch: PlaceRef;
  branch_public_id?: string | null;
  expected_date: string | null;
  reference: string | null;
  lines_count: number;
  total_ordered: string;
  total_received_value: string;
  created_at: string;
};
export type PurchaseOrderLine = {
  public_id: string;
  product: { public_id: string; name: string; sku: string };
  quantity_ordered: string;
  unit_cost: string;
  quantity_received: string;
  line_total: string;
};
export type PurchaseOrder = Omit<PurchaseOrderRow, "supplier"> & {
  supplier: { public_id: string; name: string; phone?: string | null };
  warehouse: PlaceRef;
  warehouse_public_id?: string | null;
  created_by?: string | null;
  updated_at?: string;
  note: string | null;
  version: number;
  cancel_reason?: string | null;
  cancelled_at?: string | null;
  lines: PurchaseOrderLine[];
  goods_receipts: { public_id: string; number: string; created_at: string }[];
};
export type GoodsReceiptRow = {
  public_id: string;
  number: string;
  supplier: { public_id: string; name: string };
  branch: PlaceRef;
  branch_public_id?: string | null;
  purchase_order: {
    public_id: string;
    number: string;
    status?: PurchaseOrderStatus;
  } | null;
  supplier_invoice_reference?: string | null;
  total: string;
  created_at: string;
};
export type GoodsReceipt = Omit<GoodsReceiptRow, "supplier"> & {
  warehouse?: PlaceRef;
  warehouse_public_id?: string | null;
  received_by?: string | null;
  supplier: {
    public_id: string;
    name: string;
    phone?: string | null;
    balance_before: string;
    balance_after: string;
  };
  supplier_invoice_reference: string | null;
  supplier_invoice_date: string | null;
  note: string | null;
  lines: {
    product: { public_id: string; name: string; sku: string };
    quantity: string;
    unit_cost: string;
    line_total: string;
    purchase_order_line: string | { public_id: string } | null;
    /** Expiry date recorded with this line (servers with expiry tracking). */
    expiry_date?: string | null;
    /** IMEI / serial numbers received on this line. */
    serials?: string[];
  }[];
  payment: {
    public_id?: string;
    method: CollectionMethod;
    amount: string;
    reference: string | null;
  } | null;
};
export type GoodsReceiptPayload = {
  supplier: string;
  branch: string;
  warehouse: string;
  purchase_order?: string;
  supplier_invoice_reference?: string;
  supplier_invoice_date?: string;
  note?: string;
  lines: {
    product: string;
    quantity: string;
    unit_cost: string;
    purchase_order_line?: string;
    /** Y-m-d; creates an expiry lot for this line's quantity. */
    expiry_date?: string;
    /** One IMEI / serial per unit (serial-tracked products only). */
    serials?: string[];
  }[];
  /** Cash comes from the receiver's own open shift in that branch (`shift` optional; the server finds it). */
  payment?: {
    method: CollectionMethod;
    amount: string;
    reference?: string;
    shift?: string;
  };
};

export const supplierLedgerLabels: Record<SupplierLedgerType, string> = {
  opening_balance: "Opening balance",
  purchase: "Goods received",
  payment: "Payment made",
  adjustment: "Adjustment",
};
export const poStatusLabels: Record<PurchaseOrderStatus, string> = {
  draft: "Draft",
  ordered: "Ordered",
  partially_received: "Partly received",
  received: "Received",
  cancelled: "Cancelled",
};

export const SUPPLIER_KEYS = [
  "suppliers.view",
  "suppliers.manage",
  "purchases.create",
  "purchases.receive",
  "purchases.pay",
] as const;
export type PurchasingPermission = (typeof SUPPLIER_KEYS)[number];

/**
 * Who may do what. Supplier records and payables are business-wide (the server checks a
 * tenant-wide grant: `business.permissions`); purchase orders and goods receipts act on a
 * branch, so a branch grant from the operations bootstrap is enough there.
 */
export function purchasingAccess(
  setup: OpsSetup | undefined,
  businessPermissions: string[],
) {
  const suppliers = !!setup?.modules.suppliers;
  const purchases = suppliers && !!setup?.modules.purchases;
  const tenantWide = (key: PurchasingPermission) =>
    businessPermissions.includes(key);
  const anyBranch = (key: PurchasingPermission) =>
    tenantWide(key) ||
    !!setup?.branches.some((b) => b.permissions.includes(key));
  const branchesFor = (key: PurchasingPermission) =>
    (setup?.branches ?? []).filter((b) => b.permissions.includes(key));
  return {
    suppliers,
    purchases,
    branchesFor,
    /** Directory is visible to anyone who needs to pick a supplier. */
    list: suppliers && SUPPLIER_KEYS.some(anyBranch),
    manage: suppliers && tenantWide("suppliers.manage"),
    pay: suppliers && tenantWide("purchases.pay"),
    create: purchases && anyBranch("purchases.create"),
    receive: purchases && anyBranch("purchases.receive"),
  };
}

/** Decimal input with a fixed scale (3 for quantity, 4 for unit cost), canonicalized for the wire. */
export function decimalInput(
  value: string,
  label: string,
  precision: number,
  { positive = false }: { positive?: boolean } = {},
) {
  const text = value.trim();
  let v: bigint;
  try {
    v = scaled(text || "x", precision);
  } catch {
    throw new Error(
      `${label}: enter a number with at most ${precision} decimal places.`,
    );
  }
  if (v < 0n) throw new Error(`${label} cannot be negative.`);
  if (positive && v === 0n) throw new Error(`${label} must be more than zero.`);
  if (v >= 10n ** BigInt(10 + precision))
    throw new Error(`${label} is too large.`);
  return v;
}
/** Server rule: line_total = round_half_up(quantity × unit_cost, 2). Quantity scale 3, cost scale 4. */
export function lineTotal(quantity: bigint, unitCost: bigint) {
  return roundRatio(quantity * unitCost, 100000n);
}
/** Display a 3-dp quantity without trailing zeros ("12.500" → "12.5"). */
export function qty(value: string | bigint) {
  const text = typeof value === "bigint" ? formatted(value, 3) : value;
  return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
}
/** Resolve a loosely-typed branch/warehouse reference to an id (if knowable) and a label. */
export function place(
  value: PlaceRef | undefined,
  known: { public_id: string; name: string }[],
) {
  if (!value) return { id: "", name: "—" };
  if (typeof value === "object")
    return {
      id: value.public_id,
      name:
        value.name ??
        known.find((k) => k.public_id === value.public_id)?.name ??
        "—",
    };
  const byId = known.find((k) => k.public_id === value);
  if (byId) return { id: byId.public_id, name: byId.name };
  const byName = known.filter((k) => k.name === value);
  return { id: byName.length === 1 ? byName[0].public_id : "", name: value };
}
/** Branch of a PO/receipt document: prefers `branch_public_id`; `branch` is the name. */
export function branchOf(
  doc: { branch: PlaceRef; branch_public_id?: string | null },
  known: { public_id: string; name: string }[],
) {
  return place(
    doc.branch_public_id
      ? {
          public_id: doc.branch_public_id,
          name: typeof doc.branch === "string" ? doc.branch : undefined,
        }
      : doc.branch,
    known,
  );
}
/** Warehouse (stockroom) of a PO/receipt document, same rules as branchOf. */
export function warehouseOf(
  doc: { warehouse?: PlaceRef; warehouse_public_id?: string | null },
  known: { public_id: string; name: string }[],
) {
  return place(
    doc.warehouse_public_id
      ? {
          public_id: doc.warehouse_public_id,
          name: typeof doc.warehouse === "string" ? doc.warehouse : undefined,
        }
      : doc.warehouse,
    known,
  );
}
/** Single-document responses may arrive bare or wrapped ({data}/{purchase_order}/{goods_receipt}). */
export function unwrap<T>(response: unknown, key: string): T {
  if (response && typeof response === "object" && !("public_id" in response)) {
    const r = response as Record<string, unknown>;
    if (r[key] && typeof r[key] === "object") return r[key] as T;
    if (r.data && typeof r.data === "object") return r.data as T;
  }
  return response as T;
}

/** One editable line on a purchase order or goods receipt form. */
export type DraftLine = {
  key: string;
  product: {
    public_id: string;
    name: string;
    sku: string;
    type?: string;
    unit?: string;
    /** Unknown (undefined) for lines that came from a purchase order. */
    track_expiry?: boolean;
    /** Unknown (undefined) for lines that came from a purchase order. */
    serial_tracking?: SerialTracking;
  };
  quantity: string;
  unit_cost: string;
  /** Goods receipt against a PO: the order line this receives. */
  purchase_order_line?: string;
  /** Ordered/already-received figures from the PO, for the "remaining" hint. */
  ordered?: string;
  received?: string;
  /** Last cost paid to this supplier, when known. */
  last_cost?: { unit_cost: string; at: string | null } | null;
  /** Goods receipt only: expiry date (Y-m-d) of what arrived. */
  expiry_date?: string;
  /** Goods receipt only: IMEI / serials of what arrived (serial-tracked products). */
  serials?: string[];
};
/**
 * A serial-tracked line's quantity is the number of serials entered; use this copy of the
 * line for totals and posting.
 */
export function withSerialQuantity(
  l: DraftLine,
  mode: SerialTracking | undefined,
): DraftLine {
  return mode === "serial" || mode === "imei"
    ? { ...l, quantity: String(l.serials?.length ?? 0) }
    : l;
}
/** Validate draft lines and build the wire lines plus the server-equivalent total. */
export function buildLines(lines: DraftLine[], withOrderLine: boolean) {
  if (!lines.length) throw new Error("Add at least one product.");
  if (lines.length > 200) throw new Error("A document can have at most 200 lines.");
  const seen = new Set<string>();
  for (const l of lines) {
    if (seen.has(l.product.public_id))
      throw new Error(
        `${l.product.name} is on the list twice. Each product can appear only once — combine the quantities on one line.`,
      );
    seen.add(l.product.public_id);
  }
  let total = 0n;
  const wire = lines.map((l, i) => {
    const label = `Line ${i + 1} (${l.product.name})`;
    const q = decimalInput(l.quantity, `${label} quantity`, 3, { positive: true });
    if (l.product.type === "standard" && q % 1000n !== 0n)
      throw new Error(`${label}: this product is counted in whole units.`);
    const c = decimalInput(l.unit_cost, `${label} unit cost`, 4);
    total += lineTotal(q, c);
    const expiry = l.expiry_date?.trim() ?? "";
    if (expiry && !/^\d{4}-\d{2}-\d{2}$/.test(expiry))
      throw new Error(`${label}: choose a valid expiry date.`);
    return {
      product: l.product.public_id,
      quantity: formatted(q, 3),
      unit_cost: formatted(c, 4),
      ...(withOrderLine && l.purchase_order_line
        ? { purchase_order_line: l.purchase_order_line }
        : {}),
      ...(expiry ? { expiry_date: expiry } : {}),
      ...(l.serials?.length ? { serials: l.serials } : {}),
    };
  });
  return { lines: wire, total };
}
/** Line total for display, or null while the inputs are incomplete. */
export function draftLineTotal(l: DraftLine) {
  try {
    return lineTotal(scaled(l.quantity.trim(), 3), scaled(l.unit_cost.trim(), 4));
  } catch {
    return null;
  }
}
