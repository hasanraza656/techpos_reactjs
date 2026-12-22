import { forwardRef, useRef, useState } from "react";
import type { Ref } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Printer, Wallet } from "lucide-react";
import { json, useClient } from "../lib/api";
import { attemptKey, methodLabel, ops, query } from "../lib/operations";
import type { CollectionMethod, OpsSetup } from "../lib/operations";
import { supplierLedgerLabels } from "../lib/purchasing";
import type {
  Supplier,
  SupplierLedgerEntry,
  SupplierPayment,
  SupplierStatement,
} from "../lib/purchasing";
import { formatted, scaled } from "../lib/decimal";
import {
  addDays,
  businessToday,
  entryTime,
  money,
  scaledOr0,
  signed,
  useOnline,
} from "../lib/ledger";
import { printElement } from "../lib/printing";
import { ErrorBox, Loading } from "./ui";

type Business = { name: string; currency: string; timezone: string };
type Attempt = { fingerprint: string; key: string } | null;

/** Payables ledger for one supplier: statement, payments made, opening balance/adjustments. */
export function SupplierLedger({
  supplier,
  setup,
  business,
  canPay,
  onChanged,
}: {
  supplier: Supplier;
  setup: OpsSetup;
  business: Business;
  /** `purchases.pay`: statement, payments and adjustments. */
  canPay: boolean;
  onChanged: () => void;
}) {
  const tenant = useClient((s) => s.tenant);
  const [tab, setTab] = useState<"statement" | "pay" | "adjust">("statement");
  const [to, setTo] = useState(() => businessToday(business.timezone));
  const [from, setFrom] = useState(() => addDays(to, -29));
  const [page, setPage] = useState(1);
  const statementRef = useRef<HTMLDivElement>(null);
  const [printError, setPrintError] = useState<unknown>();
  // The server accepts at most 366 days per statement (same rule as the customer khata).
  const rangeOk = !!from && !!to && from <= to && addDays(from, 365) >= to;
  const statement = useQuery({
    queryKey: ["supplier-ledger", tenant, supplier.public_id, from, to, page],
    queryFn: ({ signal }) =>
      ops<SupplierStatement>(
        `suppliers/${supplier.public_id}/ledger?` + query({ from, to, page }),
        { signal },
      ),
    enabled: rangeOk && canPay,
    placeholderData: (previous) => previous,
  });
  const balance =
    statement.data?.supplier.balance ?? supplier.balance ?? "0.00";
  // Opening balance only before the first ledger entry; the server enforces it too.
  const looksUnused =
    !!statement.data &&
    !statement.data.entries.length &&
    scaledOr0(statement.data.opening_balance) === 0n &&
    scaledOr0(balance) === 0n;
  const tabs = [
    ["statement", "Statement"],
    ...(canPay
      ? [
          ["pay", "Make payment"],
          ["adjust", "Opening balance & adjustments"],
        ]
      : []),
  ] as [typeof tab, string][];
  return (
    <>
      <div className="khata-summary khata-summary-two">
        <article className="stat">
          <span>Balance we owe</span>
          <strong className="stat-small">
            {business.currency} {balance}
          </strong>
        </article>
        <article className="stat">
          <span>Contact</span>
          <strong className="stat-small stat-contact">
            {[supplier.phone, supplier.email].filter(Boolean).join(" · ") ||
              "—"}
          </strong>
        </article>
      </div>
      <div className="tabs" role="tablist" aria-label="Supplier ledger sections">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            className={tab === key ? "active" : ""}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "statement" &&
        (!canPay ? (
          <div className="alert compact" role="status">
            Viewing a supplier statement needs the “Supplier payments”
            (purchases.pay) permission.
          </div>
        ) : (
          <section aria-label="Statement">
            <div className="khata-filters">
              <label>
                From date
                <input
                  type="date"
                  value={from}
                  max={to}
                  onChange={(e) => {
                    setFrom(e.target.value);
                    setPage(1);
                  }}
                />
              </label>
              <label>
                Through date
                <input
                  type="date"
                  value={to}
                  min={from}
                  onChange={(e) => {
                    setTo(e.target.value);
                    setPage(1);
                  }}
                />
              </label>
              <button
                type="button"
                className="button secondary"
                disabled={!statement.data}
                onClick={() => {
                  setPrintError(undefined);
                  try {
                    printElement(statementRef.current, "a4");
                  } catch (e) {
                    setPrintError(e);
                  }
                }}
              >
                <Printer size={16} />
                Print statement
              </button>
            </div>
            {!rangeOk && (
              <div className="alert warn compact" role="status">
                Choose a start date on or before the end date, at most 366 days
                apart.
              </div>
            )}
            <ErrorBox error={statement.error ?? printError} />
            {statement.isPending ? (
              rangeOk && <Loading message="Loading statement…" />
            ) : (
              statement.data && (
                <Statement
                  ref={statementRef}
                  data={statement.data}
                  business={business}
                />
              )
            )}
            {statement.data && statement.data.last_page > 1 && (
              <div className="pagination">
                <button
                  className="button secondary"
                  disabled={page <= 1 || statement.isFetching}
                  onClick={() => setPage(page - 1)}
                >
                  Previous
                </button>
                <span>
                  Page {statement.data.current_page} of{" "}
                  {statement.data.last_page}
                </span>
                <button
                  className="button secondary"
                  disabled={
                    page >= statement.data.last_page || statement.isFetching
                  }
                  onClick={() => setPage(page + 1)}
                >
                  Next
                </button>
              </div>
            )}
          </section>
        ))}
      {tab === "pay" && canPay && (
        <PayForm
          key={supplier.public_id}
          supplier={supplier}
          balance={balance}
          setup={setup}
          business={business}
          onSaved={onChanged}
        />
      )}
      {tab === "adjust" && canPay && (
        <AdjustForm
          supplier={supplier}
          balance={balance}
          allowOpening={looksUnused}
          checking={statement.isPending && rangeOk}
          onSaved={onChanged}
        />
      )}
    </>
  );
}

function Statement({
  ref,
  data,
  business,
}: {
  ref: Ref<HTMLDivElement>;
  data: SupplierStatement;
  business: Business;
}) {
  return (
    <div className="khata-statement" ref={ref}>
      <h2>{business.name} · Supplier statement</h2>
      <p className="muted">
        {data.supplier.name}
        {data.supplier.phone ? ` · ${data.supplier.phone}` : ""} · {data.from}{" "}
        to {data.to}
      </p>
      <div className="khata-statement-totals">
        <span>
          Opening balance (we owe): {business.currency} {data.opening_balance}
        </span>
        <span>
          Closing balance (we owe): {business.currency} {data.closing_balance}
        </span>
      </div>
      {!data.entries.length ? (
        <p className="empty">No entries in this date range.</p>
      ) : (
        <div className="responsive-table">
          <table className="khata-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Type</th>
                <th>Reference</th>
                <th className="num">Amount</th>
                <th className="num">Balance</th>
              </tr>
            </thead>
            <tbody>
              {data.entries.map((e) => (
                <tr key={e.public_id}>
                  <td>{entryTime(e.created_at, business.timezone)}</td>
                  <td>
                    {supplierLedgerLabels[e.type] ?? e.type}
                    {e.method && <small>{methodLabel(e.method)}</small>}
                  </td>
                  <td className="wrap">
                    {entryReference(e)}
                    {(e.note || e.branch || e.actor) && (
                      <small>
                        {[e.note, e.branch, e.actor]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    )}
                  </td>
                  <td
                    className={`num ${scaledOr0(e.amount) > 0n ? "amount-up" : "amount-down"}`}
                  >
                    {signed(e.amount)}
                  </td>
                  <td className="num">{e.balance_after}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted khata-legend">
        + we owe the supplier more (goods received) · − we owe less (payment
        made)
      </p>
    </div>
  );
}
function entryReference(e: SupplierLedgerEntry) {
  if (e.goods_receipt) {
    const ref = `Goods receipt ${e.goods_receipt.number}`;
    return e.reference && e.type === "payment"
      ? `${ref} · ${e.reference}`
      : ref;
  }
  return e.reference ?? "—";
}

/** Printable proof of a payment made to a supplier (number TP-SPAY-…). */
export const SupplierPaymentVoucher = forwardRef<
  HTMLDivElement,
  { payment: SupplierPayment; business: Business }
>(({ payment, business }, ref) => (
  <div className="receipt receipt-paper" ref={ref}>
    <h2>{business.name}</h2>
    <p>
      {payment.branch ?? "Back office"}
      <br />
      <small>
        SUPPLIER PAYMENT
        <br />
        {payment.number}
        <br />
        {entryTime(payment.created_at, business.timezone)}
      </small>
    </p>
    <p className="receipt-customer">Paid to: {payment.supplier.name}</p>
    <div className="receipt-rule" />
    <p className="receipt-total">
      PAID {business.currency} {payment.amount}
    </p>
    <p>
      Method: {methodLabel(payment.method)}
      {payment.reference && (
        <>
          <br />
          Reference: {payment.reference}
        </>
      )}
      {payment.note && (
        <>
          <br />
          <small>Note: {payment.note}</small>
        </>
      )}
    </p>
    <div className="receipt-rule" />
    <p className="receipt-khata">
      Owed before: {payment.balance_before}
      <br />
      Paid: −{payment.amount}
      <br />
      <strong>Still owed: {payment.balance_after}</strong>
    </p>
    <div className="receipt-rule" />
    <p>
      <small>Internal payment voucher. Keep with the supplier’s bill.</small>
    </p>
  </div>
));

function PayForm({
  supplier,
  balance,
  setup,
  business,
  onSaved,
}: {
  supplier: Supplier;
  balance: string;
  setup: OpsSetup;
  business: Business;
  onSaved: () => void;
}) {
  const online = useOnline();
  const [method, setMethod] = useState<CollectionMethod>("cash");
  // Cash leaves a register drawer: default to the branch of the user's own open shift.
  const [branch, setBranch] = useState(
    () => setup.shift?.branch ?? setup.branches[0]?.public_id ?? "",
  );
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [voucher, setVoucher] = useState<SupplierPayment | null>(null);
  const attempt = useRef<Attempt>(null);
  const lock = useRef(false);
  const voucherRef = useRef<HTMLDivElement>(null);
  const shift = setup.shift?.branch === branch ? setup.shift : null;
  const owed = scaledOr0(balance);
  const branchName =
    setup.branches.find((b) => b.public_id === branch)?.name ?? "this branch";
  async function submit() {
    if (lock.current) return;
    setError(undefined);
    try {
      if (!online) throw new Error("Recording a payment needs a connection.");
      const value = money(amount, "Amount");
      if (value <= 0n) throw new Error("Enter an amount greater than zero.");
      if (value > owed)
        throw new Error(
          `The amount is more than what you owe this supplier (${business.currency} ${formatted(owed)}). Advances are not recorded on the ledger.`,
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
      // Branch + shift only for cash (the drawer it leaves); bank/card are back-office payments.
      const body = {
        ...(method === "cash" ? { branch, shift: shift!.public_id } : {}),
        method,
        amount: formatted(value),
        ...(method !== "cash" ? { reference: ref } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      };
      lock.current = true;
      setBusy(true);
      const result = await ops<{ payment: SupplierPayment }>(
        `suppliers/${supplier.public_id}/payments`,
        json("POST", { ...body, idempotency_key: attemptKey(attempt, body) }),
      );
      attempt.current = null;
      setVoucher(result.payment);
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  if (voucher)
    return (
      <section aria-label="Payment voucher">
        <div className="alert compact" role="status">
          Payment recorded. You now owe {business.currency}{" "}
          {voucher.balance_after}.
        </div>
        <ErrorBox error={error} />
        <SupplierPaymentVoucher
          ref={voucherRef}
          payment={voucher}
          business={business}
        />
        <div className="row mt">
          <button
            className="button secondary"
            onClick={() => {
              try {
                printElement(voucherRef.current, "80");
              } catch (e) {
                setError(e);
              }
            }}
          >
            <Printer size={16} />
            Print payment voucher
          </button>
          <button
            className="button"
            onClick={() => {
              setVoucher(null);
              setAmount("");
              setReference("");
              setNote("");
              setError(undefined);
            }}
          >
            Done
          </button>
        </div>
      </section>
    );
  return (
    <form
      aria-label="Make payment"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <ErrorBox error={error} />
      {owed <= 0n && (
        <div className="alert compact" role="status">
          You don’t owe this supplier anything right now.
        </div>
      )}
      {!online && (
        <div className="alert warn compact" role="status">
          Recording a payment needs a connection.
        </div>
      )}
      <div className="form-grid">
        <label>
          Payment method
          <select
            value={method}
            onChange={(e) => setMethod(e.target.value as CollectionMethod)}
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
            required
            value={amount}
            placeholder={`Up to ${formatted(owed)}`}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        {method === "cash" && (
          <label className="span-two">
            Paid from the drawer of
            <select value={branch} onChange={(e) => setBranch(e.target.value)}>
              {setup.branches.map((b) => (
                <option key={b.public_id} value={b.public_id}>
                  {b.name}
                  {setup.shift?.branch === b.public_id
                    ? " (your open shift)"
                    : ""}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {method === "cash" && !shift && (
        <div className="alert warn compact" role="status">
          <Wallet size={18} />
          <span>
            Cash paid to a supplier comes out of your own open register shift
            for {branchName}. <Link to="/pos">Open a shift in Cashier</Link>,
            or choose bank transfer or card.
          </span>
        </div>
      )}
      {method !== "cash" && (
        <label>
          Transaction reference
          <input
            required
            minLength={4}
            maxLength={120}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
          <small className="muted">
            The bank transfer or card slip number, so you can match it later.
          </small>
        </label>
      )}
      <label>
        Note (optional)
        <input
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <div className="row mt">
        <button
          type="button"
          className="button secondary"
          disabled={owed <= 0n}
          onClick={() => setAmount(formatted(owed))}
        >
          Full balance
        </button>
        <button
          className="button"
          disabled={
            busy || !online || owed <= 0n || (method === "cash" && !shift)
          }
        >
          {busy ? "Recording…" : "Record payment"}
        </button>
      </div>
    </form>
  );
}

function AdjustForm({
  supplier,
  balance,
  allowOpening,
  checking,
  onSaved,
}: {
  supplier: Supplier;
  balance: string;
  allowOpening: boolean;
  checking: boolean;
  onSaved: () => void;
}) {
  const client = useQueryClient();
  const notify = useClient((s) => s.notify);
  const [kind, setKind] = useState<"adjustment" | "opening_balance">(
    "adjustment",
  );
  const [direction, setDirection] = useState<"up" | "down">("up");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [localError, setLocalError] = useState<unknown>();
  const attempt = useRef<Attempt>(null);
  const entry = useMutation({
    mutationFn: (body: {
      type: "opening_balance" | "adjustment";
      amount: string;
      note: string;
    }) =>
      ops<{ balance: string }>(
        `suppliers/${supplier.public_id}/ledger-adjustments`,
        json("POST", { ...body, idempotency_key: attemptKey(attempt, body) }),
      ),
    onSuccess: (r) => {
      attempt.current = null;
      setAmount("");
      setNote("");
      notify(`Supplier ledger updated. You now owe ${r.balance}.`);
      client.invalidateQueries({ queryKey: ["supplier-ledger"] });
      onSaved();
    },
  });
  const opening = allowOpening && kind === "opening_balance";
  return (
    <form
      aria-label="Ledger entry"
      onSubmit={(e) => {
        e.preventDefault();
        if (entry.isPending) return;
        setLocalError(undefined);
        try {
          const value = money(amount, "Amount");
          if (value <= 0n) throw new Error("Enter an amount greater than zero.");
          const text = note.trim();
          if (text.length < 5 || text.length > 500)
            throw new Error("Write a note of 5–500 characters.");
          let signedValue = value;
          if (!opening && direction === "down") {
            signedValue = -value;
            if (scaled(balance) + signedValue < 0n)
              throw new Error(
                `A decrease cannot exceed what you owe (${balance}). The balance can’t go below zero.`,
              );
          }
          entry.mutate({
            type: opening ? "opening_balance" : "adjustment",
            amount: formatted(signedValue),
            note: text,
          });
        } catch (err) {
          setLocalError(err);
        }
      }}
    >
      <h3>{opening ? "Opening balance" : "Adjust balance"}</h3>
      <p className="muted">
        {opening
          ? "What you already owed this supplier before you started using Tech POS. Allowed once, before any other entry."
          : "Entries are permanent and audited. Correct a mistake with another adjustment."}
      </p>
      <ErrorBox error={entry.error ?? localError} />
      {checking && <Loading message="Checking ledger history…" />}
      <div className="form-grid">
        {allowOpening && (
          <label>
            Entry type
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as typeof kind)}
            >
              <option value="adjustment">Adjustment</option>
              <option value="opening_balance">
                Opening balance (first entry only)
              </option>
            </select>
          </label>
        )}
        {!opening && (
          <label>
            Direction
            <select
              value={direction}
              onChange={(e) => setDirection(e.target.value as typeof direction)}
            >
              <option value="up">We owe more (+)</option>
              <option value="down">We owe less (−)</option>
            </select>
          </label>
        )}
        <label>
          Amount
          <input
            inputMode="decimal"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
      </div>
      <label>
        {opening ? "Note" : "Reason for adjustment"}
        <input
          required
          minLength={5}
          maxLength={500}
          value={note}
          placeholder={
            opening ? "Balance carried over from the old register" : ""
          }
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <button className="button full mt" disabled={entry.isPending}>
        {entry.isPending
          ? "Saving…"
          : opening
            ? "Record opening balance"
            : "Record adjustment"}
      </button>
    </form>
  );
}
