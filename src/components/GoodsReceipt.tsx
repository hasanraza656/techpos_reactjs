import { forwardRef, useRef, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { PackageCheck, Printer, Tags, Wallet } from "lucide-react";
import { json, useClient } from "../lib/api";
import { attemptKey, methodLabel, ops } from "../lib/operations";
import type {
  CollectionMethod,
  OpsSetup,
  SerialTracking,
} from "../lib/operations";
import { formatted } from "../lib/decimal";
import { entryTime, money, scaledOr0, useOnline } from "../lib/ledger";
import { printElement } from "../lib/printing";
import {
  buildLines,
  draftLineTotal,
  branchOf,
  warehouseOf,
  qty,
  unwrap,
  withSerialQuantity,
} from "../lib/purchasing";
import type {
  DraftLine,
  GoodsReceipt,
  GoodsReceiptPayload,
  PurchaseOrder,
} from "../lib/purchasing";
import { LinesEditor, SupplierPicker } from "./PurchaseLines";
import { serialEntryError } from "../lib/serials";
import type { SupplierChoice } from "./PurchaseLines";
import { ErrorBox, Loading } from "./ui";
import { useI18n } from "../i18n/core";
import { dateText } from "../lib/expiry";

type Business = { name: string; currency: string; timezone: string };
type Attempt = { fingerprint: string; key: string } | null;

/** Printable goods receipt (GRN): what came in, its cost, and the supplier balance effect. */
export const GoodsReceiptDocument = forwardRef<
  HTMLDivElement,
  { receipt: GoodsReceipt; setup: OpsSetup; business: Business }
>(({ receipt, setup, business }, ref) => {
  const { t, locale } = useI18n();
  const branch = branchOf(receipt, setup.branches).name;
  const warehouse = receipt.warehouse
    ? warehouseOf(receipt, setup.warehouses).name
    : null;
  return (
    <div className="grn-document" ref={ref}>
      <h2>{business.name}</h2>
      <p>
        <strong>GOODS RECEIPT</strong> · {receipt.number}
        <br />
        <small>
          {entryTime(receipt.created_at, business.timezone)} · {branch}
          {warehouse ? ` · ${warehouse}` : ""}
        </small>
      </p>
      <p>
        Supplier: <strong>{receipt.supplier.name}</strong>
        {receipt.purchase_order && (
          <>
            <br />
            Against order {receipt.purchase_order.number}
          </>
        )}
        {(receipt.supplier_invoice_reference ||
          receipt.supplier_invoice_date) && (
          <>
            <br />
            Supplier bill:{" "}
            {[receipt.supplier_invoice_reference, receipt.supplier_invoice_date]
              .filter(Boolean)
              .join(" · ")}
          </>
        )}
      </p>
      <div className="responsive-table">
        <table className="khata-table">
          <thead>
            <tr>
              <th>Product</th>
              <th className="num">Quantity</th>
              <th className="num">Unit cost</th>
              <th className="num">Total</th>
            </tr>
          </thead>
          <tbody>
            {receipt.lines.map((l, i) => (
              <tr key={`${l.product.public_id}-${i}`}>
                <td className="wrap">
                  {l.product.name}
                  <small>
                    {l.product.sku}
                    {l.expiry_date &&
                      ` · ${t("grn.expiresOn", { date: dateText(l.expiry_date, locale) })}`}
                  </small>
                  {!!l.serials?.length && (
                    <small className="grn-serials">
                      {t("grn.serialsDoc", { list: "" })}
                      <bdi dir="ltr">{l.serials.join(", ")}</bdi>
                    </small>
                  )}
                </td>
                <td className="num">{qty(l.quantity)}</td>
                <td className="num">{l.unit_cost}</td>
                <td className="num">{l.line_total}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="receipt-rule" />
      <p className="receipt-total">
        TOTAL {business.currency} {receipt.total}
      </p>
      {receipt.payment && (
        <p>
          Paid now: {business.currency} {receipt.payment.amount} ·{" "}
          {methodLabel(receipt.payment.method)}
          {receipt.payment.reference && ` · Ref ${receipt.payment.reference}`}
        </p>
      )}
      <p className="receipt-khata">
        Owed to supplier before: {receipt.supplier.balance_before}
        <br />
        <strong>Owed to supplier now: {receipt.supplier.balance_after}</strong>
      </p>
      {receipt.note && (
        <p>
          <small>Note: {receipt.note}</small>
        </p>
      )}
      <p>
        <small>Stock was added when this receipt was posted.</small>
      </p>
    </div>
  );
});

/** A posted goods receipt with a print button. Pass `receipt` directly or let it load by id. */
export function GoodsReceiptView({
  id,
  receipt: given,
  setup,
  business,
  onDone,
}: {
  id?: string;
  receipt?: GoodsReceipt;
  setup: OpsSetup;
  business: Business;
  onDone?: () => void;
}) {
  const { t } = useI18n();
  const tenant = useClient((s) => s.tenant);
  const docRef = useRef<HTMLDivElement>(null);
  const [printError, setPrintError] = useState<unknown>();
  const loaded = useQuery({
    queryKey: ["goods-receipt", tenant, id],
    queryFn: async ({ signal }) =>
      unwrap<GoodsReceipt>(
        await ops<unknown>(`goods-receipts/${id}`, { signal }),
        "goods_receipt",
      ),
    enabled: !given && !!id,
  });
  const receipt = given ?? loaded.data;
  return (
    <section aria-label="Goods receipt">
      <ErrorBox error={loaded.error ?? printError} />
      {!receipt ? (
        loaded.isPending && <Loading message="Loading goods receipt…" />
      ) : (
        <>
          <GoodsReceiptDocument
            ref={docRef}
            receipt={receipt}
            setup={setup}
            business={business}
          />
          <div className="row mt">
            <button
              type="button"
              className="button secondary"
              onClick={() => {
                setPrintError(undefined);
                try {
                  printElement(docRef.current, "a4");
                } catch (e) {
                  setPrintError(e);
                }
              }}
            >
              <Printer size={16} />
              Print goods receipt
            </button>
            <Link
              className="button secondary"
              to={`/barcode-labels?receipt=${encodeURIComponent(receipt.public_id)}`}
            >
              <Tags size={16} />
              {t("grn.printLabels")}
            </Link>
            {onDone && (
              <button type="button" className="button" onClick={onDone}>
                Done
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function initialLines(order?: PurchaseOrder): DraftLine[] {
  if (!order) return [];
  return order.lines.flatMap((l) => {
    const remaining =
      scaledOr0(l.quantity_ordered, 3) - scaledOr0(l.quantity_received, 3);
    if (remaining <= 0n) return [];
    return [
      {
        key: crypto.randomUUID(),
        product: l.product,
        quantity: qty(remaining),
        unit_cost: l.unit_cost,
        purchase_order_line: l.public_id,
        ordered: l.quantity_ordered,
        received: l.quantity_received,
      },
    ];
  });
}

/**
 * Record goods received ("maal wasool"): adds stock immediately and what we owe the supplier.
 * With `order`, supplier and branch come from the purchase order and lines default to what
 * is still outstanding (editable; receiving more than ordered is allowed).
 */
export function GoodsReceiptForm({
  setup,
  business,
  branches,
  order,
  onPosted,
}: {
  setup: OpsSetup;
  business: Business;
  /** Branches where the user holds `purchases.receive`. */
  branches: { public_id: string; name: string }[];
  order?: PurchaseOrder;
  onPosted: (receipt: GoodsReceipt) => void;
}) {
  const { t } = useI18n();
  const online = useOnline();
  const orderBranch = order ? branchOf(order, setup.branches).id : "";
  const [supplier, setSupplier] = useState<SupplierChoice | null>(
    order ? order.supplier : null,
  );
  const [branch, setBranch] = useState(() => {
    if (order) return orderBranch;
    const shiftBranch = setup.shift?.branch;
    return branches.some((b) => b.public_id === shiftBranch)
      ? shiftBranch!
      : (branches[0]?.public_id ?? "");
  });
  const firstWarehouse = (b: string) =>
    setup.warehouses.find((w) => w.branch === b)?.public_id ?? "";
  const [warehouse, setWarehouse] = useState(() => {
    const fromOrder = order ? warehouseOf(order, setup.warehouses).id : "";
    return setup.warehouses.some(
      (w) => w.public_id === fromOrder && w.branch === branch,
    )
      ? fromOrder
      : firstWarehouse(branch);
  });
  const [invoiceRef, setInvoiceRef] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<DraftLine[]>(() => initialLines(order));
  const [paidNow, setPaidNow] = useState(false);
  const [method, setMethod] = useState<CollectionMethod>("cash");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const attempt = useRef<Attempt>(null);
  const lock = useRef(false);
  const shift = setup.shift?.branch === branch ? setup.shift : null;
  const branchName =
    setup.branches.find((b) => b.public_id === branch)?.name ?? "this branch";
  // Purchase-order lines don't say whether the product tracks IMEI / serials: look it up.
  const tenant = useClient((s) => s.tenant);
  const unknown = [
    ...new Set(
      lines
        .filter((l) => l.product.serial_tracking === undefined)
        .map((l) => l.product.public_id),
    ),
  ];
  const lookups = useQueries({
    queries: unknown.map((id) => ({
      queryKey: ["product-serial-tracking", tenant, id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        ops<{ serial_tracking?: SerialTracking | null }>(`products/${id}`, {
          signal,
        }),
      staleTime: 60_000,
    })),
  });
  const serialMode = (l: { product: DraftLine["product"] }) => {
    if (l.product.serial_tracking !== undefined) return l.product.serial_tracking;
    const i = unknown.indexOf(l.product.public_id);
    return lookups[i]?.data?.serial_tracking ?? undefined;
  };
  const trackingFailed = lines.filter((l) => {
    const i = unknown.indexOf(l.product.public_id);
    return i >= 0 && !!lookups[i]?.error;
  });
  const effective = lines.map((l) => withSerialQuantity(l, serialMode(l)));
  const total = effective.reduce((s, l) => s + (draftLineTotal(l) ?? 0n), 0n);
  async function submit() {
    if (lock.current) return;
    setError(undefined);
    try {
      if (!online) throw new Error("Posting a goods receipt needs a connection.");
      if (!supplier) throw new Error("Choose the supplier.");
      if (!branch)
        throw new Error(
          order
            ? "This order's branch isn't one you can receive goods in."
            : "Choose a branch.",
        );
      if (!warehouse) throw new Error("Choose the stockroom the goods go into.");
      for (const l of effective) {
        const mode = serialMode(l);
        if (mode !== "serial" && mode !== "imei") continue;
        if (!l.serials?.length)
          throw new Error(`${l.product.name}: ${t("adjust.serialNeeded")}`);
        const problem = serialEntryError(t, mode, l.serials, l.product.name);
        if (problem) throw new Error(problem);
      }
      const built = buildLines(effective, !!order);
      const body: GoodsReceiptPayload = {
        supplier: supplier.public_id,
        branch,
        warehouse,
        ...(order ? { purchase_order: order.public_id } : {}),
        ...(invoiceRef.trim()
          ? { supplier_invoice_reference: invoiceRef.trim() }
          : {}),
        ...(invoiceDate ? { supplier_invoice_date: invoiceDate } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        lines: built.lines,
      };
      if (paidNow) {
        const value = money(amount, "Amount paid");
        if (value <= 0n)
          throw new Error("Enter the amount paid, or untick “Paid now”.");
        if (value > built.total)
          throw new Error(
            `The amount paid is more than this receipt's total (${business.currency} ${formatted(built.total)}).`,
          );
        if (method === "cash" && !shift)
          throw new Error(
            `Cash comes out of your register drawer. Open your shift for ${branchName} in Cashier first, or pay by bank or card.`,
          );
        const ref = reference.trim();
        if (method !== "cash" && (ref.length < 4 || ref.length > 120))
          throw new Error(
            "Enter the bank or card transaction reference (4–120 characters).",
          );
        body.payment = {
          method,
          amount: formatted(value),
          // Cash leaves the receiver's own open shift in this branch; the server also finds it.
          ...(method === "cash" ? { shift: shift!.public_id } : { reference: ref }),
        };
      }
      lock.current = true;
      setBusy(true);
      const result = await ops<unknown>(
        "goods-receipts",
        json("POST", { ...body, idempotency_key: attemptKey(attempt, body) }),
      );
      attempt.current = null;
      onPosted(unwrap<GoodsReceipt>(result, "goods_receipt"));
    } catch (e) {
      setError(e);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <form
      aria-label="Goods receipt"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {!online && (
        <div className="alert warn compact" role="status">
          Posting a goods receipt needs a connection.
        </div>
      )}
      {order && (
        <div className="alert compact" role="status">
          Receiving against order {order.number}. Quantities start at what is
          still outstanding — change or remove lines to match what actually
          arrived.
        </div>
      )}
      <div className="form-grid">
        <div className="span-two">
          <SupplierPicker
            value={supplier}
            onChange={setSupplier}
            disabled={!!order}
          />
        </div>
        <label>
          Branch
          <select
            value={branch}
            disabled={!!order}
            onChange={(e) => {
              setBranch(e.target.value);
              setWarehouse(firstWarehouse(e.target.value));
            }}
          >
            {order && !branch && <option value="">Not available to you</option>}
            {(order
              ? setup.branches.filter((b) => b.public_id === branch)
              : branches
            ).map((b) => (
              <option key={b.public_id} value={b.public_id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Stockroom (goods go into)
          <select
            value={warehouse}
            onChange={(e) => setWarehouse(e.target.value)}
          >
            {setup.warehouses
              .filter((w) => w.branch === branch)
              .map((w) => (
                <option key={w.public_id} value={w.public_id}>
                  {w.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Supplier bill number (optional)
          <input
            maxLength={120}
            value={invoiceRef}
            onChange={(e) => setInvoiceRef(e.target.value)}
          />
        </label>
        <label>
          Supplier bill date (optional)
          <input
            type="date"
            value={invoiceDate}
            onChange={(e) => setInvoiceDate(e.target.value)}
          />
        </label>
      </div>
      <LinesEditor
        lines={lines}
        setLines={setLines}
        supplier={supplier?.public_id ?? ""}
        branch={branch}
        warehouse={warehouse}
        currency={business.currency}
        receiving={!!order}
        expiry
        serialMode={serialMode}
      />
      {trackingFailed.map((l) => (
        <div className="alert warn compact" role="status" key={l.key}>
          {t("grn.serialCheckFailed", { name: l.product.name })}
        </div>
      ))}
      {lines.some((l) => l.product.track_expiry && !l.expiry_date) && (
        <div className="alert warn compact" role="status">
          {t("grn.expiryMissing")}
        </div>
      )}
      <label>
        Note (optional)
        <input
          maxLength={1000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <fieldset className="paid-now">
        <legend className="sr-only">Payment</legend>
        <label className="check-label">
          <input
            type="checkbox"
            checked={paidNow}
            onChange={(e) => setPaidNow(e.target.checked)}
          />
          Paid the supplier now (all or part of it)
        </label>
        {paidNow && (
          <>
            <div className="form-grid">
              <label>
                Payment method
                <select
                  value={method}
                  onChange={(e) =>
                    setMethod(e.target.value as CollectionMethod)
                  }
                >
                  <option value="cash">Cash (from the register)</option>
                  <option value="bank_transfer">Bank transfer</option>
                  <option value="external_card">Card (external terminal)</option>
                </select>
              </label>
              <label>
                Amount paid
                <input
                  inputMode="decimal"
                  value={amount}
                  placeholder={`Up to ${formatted(total)}`}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
            </div>
            {method === "cash" && !shift && (
              <div className="alert warn compact" role="status">
                <Wallet size={18} />
                <span>
                  Cash paid on delivery comes out of your own open register
                  shift for {branchName}.{" "}
                  <Link to="/pos">Open a shift in Cashier</Link>, choose bank
                  transfer or card, or leave it unpaid and pay later from the
                  supplier’s ledger.
                </span>
              </div>
            )}
            {method !== "cash" && (
              <label>
                Transaction reference
                <input
                  minLength={4}
                  maxLength={120}
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                />
              </label>
            )}
            <button
              type="button"
              className="text-button"
              disabled={total <= 0n}
              onClick={() => setAmount(formatted(total))}
            >
              Paid in full ({business.currency} {formatted(total)})
            </button>
          </>
        )}
      </fieldset>
      <ErrorBox error={error} />
      <button
        className="button full mt"
        disabled={
          busy ||
          !online ||
          !lines.length ||
          lookups.some((q) => q.isPending) ||
          (paidNow && method === "cash" && !shift)
        }
      >
        <PackageCheck size={17} />
        {busy ? "Posting…" : "Post goods receipt"}
      </button>
      <p className="muted small-print">
        Posting adds the stock now and adds the unpaid amount to what you owe{" "}
        {supplier?.name ?? "the supplier"}. A posted receipt can’t be edited.
      </p>
    </form>
  );
}
