import { Fragment, forwardRef } from "react";
import type { ReactNode } from "react";
import type {
  CustomerPayment,
  ReceiptHeader,
  ReturnResult,
  SaleDocument,
} from "../lib/operations";
import { headerForBranch, useReceiptBranding } from "../hooks/useReceiptBranding";
import { message, receiptLanguage } from "../i18n/core";
import type { MessageKey, ReceiptLanguage } from "../i18n/core";
import { looksLikeImei, receiptDate } from "../lib/serials";
import type { RepairTicket } from "../lib/repairs";
import { decimalText } from "../lib/refunds";
import type { RefundRow } from "../lib/refunds";
import { formatted, scaled } from "../lib/decimal";
// Server rows are UTC "YYYY-MM-DD HH:MM:SS"; Safari rejects the space form.
function receiptTime(value: string) {
  const iso = value.includes("T") ? value : value.replace(" ", "T");
  const date = new Date(/(Z|[+-]\d\d:?\d\d)$/.test(iso) ? iso : iso + "Z");
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}
// Printed receipts can be handed on; show only the last 4 phone digits.
function shortPhone(phone?: string | null) {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 4 ? `···${digits.slice(-4)}` : "";
}
/** Numbers, amounts, codes: always left-to-right, even inside Urdu text. */
function V({ children }: { children: ReactNode }) {
  return <bdi dir="ltr">{children}</bdi>;
}
type Labels = {
  lang: ReceiptLanguage;
  /** Short label; `both` → "English / اردو" on one line. */
  l: (key: MessageKey, vars?: Record<string, ReactNode>) => ReactNode;
  /** Sentence; `both` → English line, then the Urdu line. */
  s: (key: MessageKey, vars?: Record<string, ReactNode>) => ReactNode;
};
function fillNodes(template: string, vars?: Record<string, ReactNode>) {
  if (!vars) return template;
  return template
    .split(/\{(\w+)\}/)
    .map((part, i) =>
      i % 2 ? <Fragment key={i}>{vars[part] ?? `{${part}}`}</Fragment> : part,
    );
}
/**
 * Receipt text follows the RECEIPT language snapshotted on the document (business
 * setting), never the cashier's screen language.
 */
function receiptLabels(lang: ReceiptLanguage): Labels {
  const en = (key: MessageKey, vars?: Record<string, ReactNode>) =>
    fillNodes(message("en", key), vars);
  const ur = (key: MessageKey, vars?: Record<string, ReactNode>) =>
    fillNodes(message("ur", key), vars);
  const same = (key: MessageKey) => message("en", key) === message("ur", key);
  return {
    lang,
    l: (key, vars) =>
      lang === "en" ? (
        en(key, vars)
      ) : lang === "ur" ? (
        ur(key, vars)
      ) : same(key) ? (
        en(key, vars)
      ) : (
        <>
          {en(key, vars)} /{" "}
          <bdi lang="ur" dir="rtl" className="receipt-ur">
            {ur(key, vars)}
          </bdi>
        </>
      ),
    s: (key, vars) =>
      lang === "en" ? (
        en(key, vars)
      ) : lang === "ur" ? (
        ur(key, vars)
      ) : same(key) ? (
        en(key, vars)
      ) : (
        <>
          <span className="receipt-text-line">{en(key, vars)}</span>
          <span
            className="receipt-text-line receipt-ur"
            lang="ur"
            dir="rtl"
          >
            {ur(key, vars)}
          </span>
        </>
      ),
  };
}
const methodKey = (method: string): MessageKey | null =>
  (
    ["cash", "credit", "external_card", "bank_transfer", "exchange_credit"] as const
  ).includes(method as "cash")
    ? (`method.${method}` as MessageKey)
    : null;
const refundKey = (method: string): MessageKey | null =>
  (
    ["cash", "card", "bank_transfer", "wallet", "credit", "exchange"] as const
  ).includes(method as "cash")
    ? (`refund.m.${method}` as MessageKey)
    : null;
/** Refund rows of a return: "Cash: 500.00", "Card: 1500.00 · 4421". */
function RefundLines({
  refunds,
  t,
  skipExchange = false,
}: {
  refunds: RefundRow[];
  t: Labels;
  skipExchange?: boolean;
}) {
  const rows = refunds.filter((r) => !skipExchange || r.method !== "exchange");
  if (!rows.length) return null;
  return (
    <p className="receipt-refunds">
      {t.l("receipt.refundedBy")}:
      {rows.map((r, i) => {
        const key = refundKey(r.method);
        return (
          <span key={i} className="receipt-text-line">
            {key ? t.l(key) : r.method.replaceAll("_", " ")}: <V>{r.amount}</V>
            {r.reference && (
              <>
                {" "}
                · {t.l("receipt.reference")}: <V>{r.reference}</V>
              </>
            )}
          </span>
        );
      })}
    </p>
  );
}
/** IMEI / serial numbers under an item, one per line (always LTR). */
function SerialLines({ serials, t }: { serials?: string[]; t: Labels }) {
  if (!serials?.length) return null;
  const label = looksLikeImei(serials)
    ? t.l("receipt.imei")
    : t.l("receipt.serialNo");
  return (
    <small className="receipt-serials">
      {serials.map((s) => (
        <span key={s} className="receipt-text-line">
          {label}: <V>{s}</V>
        </span>
      ))}
    </small>
  );
}
/** "Warranty: 12 months — till 22 Dec 2027" (or the note) under a sold item. */
function WarrantyLine({
  months,
  note,
  endsAt,
  t,
}: {
  months?: number | null;
  note?: string | null;
  endsAt?: string | null;
  t: Labels;
}) {
  const text = note ? <span dir="auto">{note}</span> : null;
  const vars = {
    months: <V>{months}</V>,
    note: text,
    date: endsAt ? <V>{receiptDate(endsAt)}</V> : null,
  };
  const key: MessageKey | null =
    months && endsAt
      ? note
        ? "receipt.warrantyMonthsNote"
        : "receipt.warrantyMonths"
      : months
        ? "receipt.warrantyMonthsOnly"
        : note
          ? "receipt.warrantyNote"
          : null;
  return key ? (
    <small className="receipt-warranty receipt-text-line">{t.s(key, vars)}</small>
  ) : null;
}
function MethodName({ method, t }: { method: string; t: Labels }) {
  const key = methodKey(method);
  return <>{key ? t.l(key) : method.replaceAll("_", " ")}</>;
}
/** Root attributes: Urdu receipts are RTL; bilingual stays LTR with Urdu parts isolated. */
function paperProps(lang: ReceiptLanguage) {
  return {
    lang: lang === "ur" ? "ur" : "en",
    dir: lang === "ur" ? ("rtl" as const) : ("ltr" as const),
    "data-receipt-language": lang,
  };
}
function CustomerLine({
  customer,
  t,
}: {
  customer?: { name: string; phone?: string | null } | null;
  t: Labels;
}) {
  return customer?.name ? (
    <p className="receipt-customer">
      {t.l("receipt.customer")}: <span dir="auto">{customer.name}</span>
      {shortPhone(customer.phone) && (
        <>
          <br />
          <small>
            {t.l("receipt.phone")}: <V>{shortPhone(customer.phone)}</V>
          </small>
        </>
      )}
    </p>
  ) : null;
}
/**
 * Free text (any Unicode). Each line gets its own direction so an Urdu line and an
 * English line in the same block both read correctly.
 */
function TextBlock({
  text,
  className,
  small = false,
}: {
  text: string;
  className: string;
  small?: boolean;
}) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const body = lines.map((line, i) => (
    <span key={i} dir="auto" className="receipt-text-line">
      {line}
    </span>
  ));
  return <p className={`receipt-text ${className}`}>{small ? <small>{body}</small> : body}</p>;
}
/**
 * Business block, in standard order: logo → name → header note → address →
 * phone/email → tax line. `header` null = a document from before receipt settings.
 */
function ReceiptHead({
  header,
  fallbackName,
  logo,
  t,
}: {
  header: ReceiptHeader | null;
  fallbackName: string;
  logo: string | null;
  t: Labels;
}) {
  const name = header?.display_name || fallbackName;
  const contact = [header?.phone, header?.email].filter(Boolean).join(" · ");
  return (
    <div className="receipt-head">
      {header?.show_logo !== false && logo && (
        <img className="receipt-logo" src={logo} alt={`${name} logo`} />
      )}
      <h2 dir="auto">{name}</h2>
      {header?.header_note && (
        <TextBlock text={header.header_note} className="receipt-note" />
      )}
      {header?.address && (
        <TextBlock text={header.address} className="receipt-address" />
      )}
      {contact && (
        <p>
          <bdi dir="auto">{contact}</bdi>
        </p>
      )}
      {header?.tax_number && (
        <p>
          {header.tax_label ? (
            <bdi dir="auto">{header.tax_label}</bdi>
          ) : (
            t.l("receipt.taxNo")
          )}
          : <V>{header.tax_number}</V>
        </p>
      )}
    </div>
  );
}
/** Policy → footer message → FBR disclaimer. */
function ReceiptFoot({
  header,
  legacy,
  disclaimer,
  t,
}: {
  header: ReceiptHeader | null;
  legacy: MessageKey;
  disclaimer: MessageKey;
  t: Labels;
}) {
  return (
    <>
      <div className="receipt-rule" />
      {header?.policy && (
        <TextBlock text={header.policy} className="receipt-policy" small />
      )}
      {header ? (
        header.footer_message && (
          <TextBlock text={header.footer_message} className="receipt-thanks" />
        )
      ) : (
        <p>
          <small>{t.s(legacy)}</small>
        </p>
      )}
      <p>
        <small>{t.s(disclaimer)}</small>
      </p>
    </>
  );
}
export const Receipt = forwardRef<
  HTMLDivElement,
  { sale: SaleDocument; pending?: boolean }
>(({ sale, pending = false }, ref) => {
  const { setup, logo } = useReceiptBranding();
  // Issued receipts print their own snapshot; only old cached documents fall back.
  const header =
    sale.receipt_header ?? headerForBranch(setup, { name: sale.branch_name });
  const t = receiptLabels(receiptLanguage(header?.language));
  const credit = sale.payments.some((p) => p.method === "credit");
  // Exchange: the returned items it replaced and the part of their value used here.
  const exchange = sale.exchange?.return ? sale.exchange : null;
  let applied = "";
  if (exchange)
    try {
      const value = scaled(exchange.return_value);
      const total = scaled(exchange.new_total);
      applied = formatted(value < total ? value : total);
    } catch {
      applied = exchange.return_value;
    }
  return (
    <div className="receipt receipt-paper" ref={ref} {...paperProps(t.lang)}>
      <ReceiptHead
        header={header}
        fallbackName={sale.business_name}
        logo={logo}
        t={t}
      />
      <div className="receipt-rule" />
      <p className="receipt-meta">
        <small>
          {t.l("receipt.receiptNo")}: <V>{sale.receipt_number}</V>
          <br />
          <V>{receiptTime(sale.finalized_at)}</V>
          <br />
          {t.l("receipt.branch")}: <span dir="auto">{sale.branch_name}</span>
          {sale.cashier_name && (
            <>
              <br />
              {t.l("receipt.cashier")}:{" "}
              <span dir="auto">{sale.cashier_name}</span>
            </>
          )}
          {sale.repair_ticket && (
            <>
              <br />
              {t.l("repairs.jc.repairNo")}: <V>{sale.repair_ticket.number}</V>
            </>
          )}
        </small>
      </p>
      {/* A khata sale always names who owes the balance. */}
      {(header?.show_customer !== false || credit) && (
        <CustomerLine customer={sale.customer} t={t} />
      )}
      {pending && (
        <p className="receipt-pending">
          {t.l("receipt.pendingTitle")}
          <br />
          {t.s("receipt.pendingBody")}
        </p>
      )}
      <div className="receipt-rule" />
      {exchange && (
        <>
          <p className="receipt-section">
            <strong>{t.l("receipt.returnedItems")}</strong>
            <br />
            <small>
              {t.l("receipt.creditNote")}: <V>{exchange.return.receipt_number}</V>
              <br />
              {t.l("receipt.originalSale")}:{" "}
              <V>{exchange.return.sale.receipt_number}</V>
            </small>
          </p>
          <table className="receipt-returned">
            <thead>
              <tr>
                <th>{t.l("receipt.itemReturned")}</th>
                <th>{t.l("receipt.qty")}</th>
                <th>{t.l("receipt.amount")}</th>
              </tr>
            </thead>
            <tbody>
              {exchange.return.lines.map((l, i) => (
                <tr key={i}>
                  <td>
                    <span dir="auto">{l.name}</span>
                    <SerialLines serials={l.serials} t={t} />
                  </td>
                  <td>
                    <V>{decimalText(l.quantity, 3)}</V>
                  </td>
                  <td>
                    <V>−{decimalText(l.total)}</V>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            {t.l("receipt.returnedValue")}: <V>−{exchange.return_value}</V>
          </p>
          <div className="receipt-rule" />
          <p className="receipt-section">
            <strong>{t.l("receipt.newItems")}</strong>
          </p>
        </>
      )}
      <table>
        <thead>
          <tr>
            <th>{t.l("receipt.item")}</th>
            <th>{t.l("receipt.qty")}</th>
            <th>{t.l("receipt.amount")}</th>
          </tr>
        </thead>
        <tbody>
          {sale.lines.map((l, i) => (
            <tr key={i}>
              <td>
                <span dir="auto">{l.name}</span>
                <br />
                <small>
                  {t.lang === "ur" ? (
                    <>
                      {t.l("receipt.each")} <V>{l.unit_price}</V>
                    </>
                  ) : (
                    <>
                      <V>{l.unit_price}</V> {t.l("receipt.each")}
                    </>
                  )}
                </small>
                <SerialLines serials={l.serials} t={t} />
                <WarrantyLine
                  months={l.warranty_months}
                  note={l.warranty_note}
                  endsAt={l.warranty_ends_at}
                  t={t}
                />
              </td>
              <td>
                <V>{l.quantity}</V>
              </td>
              <td>
                <V>{l.total}</V>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="receipt-rule" />
      <p>
        {t.l("receipt.subtotal")}: <V>{sale.subtotal}</V>
        <br />
        {t.l("receipt.itemDiscounts")}: <V>{sale.line_discount}</V>
        <br />
        {t.l("receipt.cartDiscount")}: <V>{sale.cart_discount}</V>
        <br />
        {t.l("receipt.tax")}: <V>{sale.tax_total}</V>
      </p>
      <p className="receipt-total">
        {t.l("receipt.total")}{" "}
        <V>
          {sale.currency} {sale.total}
        </V>
      </p>
      {sale.payments.map((p, i) => (
        <p key={i}>
          <MethodName method={p.method} t={t} />: <V>{p.amount}</V>
          {p.verification === "externally_recorded" && (
            <>
              <br />
              <small>{t.s("receipt.externalNote")}</small>
            </>
          )}
        </p>
      ))}
      <p>
        {t.l("receipt.change")}: <V>{sale.change_due}</V>
      </p>
      {exchange && (
        <>
          <div className="receipt-rule" />
          <p className="receipt-exchange">
            {t.l("receipt.exchangeApplied")}: <V>−{applied}</V>
            <br />
            <strong>
              {exchange.direction === "refund"
                ? t.l("receipt.netRefunded")
                : t.l("receipt.netPaid")}
              :{" "}
              <V>
                {sale.currency} {exchange.direction === "even" ? "0.00" : exchange.net}
              </V>
            </strong>
          </p>
          {exchange.direction === "refund" && (
            <RefundLines refunds={exchange.return.refunds} t={t} skipExchange />
          )}
        </>
      )}
      {credit && sale.customer?.balance_after != null && (
        <>
          <div className="receipt-rule" />
          <p className="receipt-khata">
            {t.l("receipt.previousBalance")}:{" "}
            <V>{sale.customer.balance_before ?? "—"}</V>
            <br />
            <strong>
              {t.l("receipt.newBalance")}: <V>{sale.customer.balance_after}</V>
            </strong>
            <br />
            <small>
              {t.s("receipt.owedTo", {
                name: (
                  <span dir="auto">
                    {header?.display_name || sale.business_name}
                  </span>
                ),
              })}
            </small>
          </p>
        </>
      )}
      <ReceiptFoot
        header={header}
        legacy="receipt.keep"
        disclaimer="receipt.notFbr"
        t={t}
      />
    </div>
  );
});
/** Printable credit note for a recorded return (cash refund and/or khata reduction). */
export const ReturnReceipt = forwardRef<
  HTMLDivElement,
  { result: ReturnResult; sale: SaleDocument }
>(({ result, sale }, ref) => {
  const { setup, logo } = useReceiptBranding();
  const header =
    result.receipt_header ?? headerForBranch(setup, { name: sale.branch_name });
  const t = receiptLabels(receiptLanguage(header?.language));
  return (
    <div className="receipt receipt-paper" ref={ref} {...paperProps(t.lang)}>
      <ReceiptHead
        header={header}
        fallbackName={sale.business_name}
        logo={logo}
        t={t}
      />
      <div className="receipt-rule" />
      <p className="receipt-meta">
        <small>
          {t.l("receipt.returnTitle")}
          <br />
          {t.l("receipt.creditNote")}: <V>{result.receipt_number}</V>
          {result.created_at && (
            <>
              <br />
              <V>{receiptTime(result.created_at)}</V>
            </>
          )}
          <br />
          {t.l("receipt.branch")}: <span dir="auto">{sale.branch_name}</span>
          <br />
          {t.l("receipt.originalSale")}: <V>{sale.receipt_number}</V>
        </small>
      </p>
      {header?.show_customer !== false && (
        <CustomerLine customer={sale.customer} t={t} />
      )}
      {!!result.lines?.length && (
        <>
          <div className="receipt-rule" />
          <table>
            <thead>
              <tr>
                <th>{t.l("receipt.itemReturned")}</th>
                <th>{t.l("receipt.qty")}</th>
                <th>{t.l("receipt.amount")}</th>
              </tr>
            </thead>
            <tbody>
              {result.lines.map((l, i) => (
                <tr key={i}>
                  <td>
                    <span dir="auto">{l.name}</span>
                    <SerialLines serials={l.serials} t={t} />
                  </td>
                  <td>
                    <V>{decimalText(l.quantity, 3)}</V>
                  </td>
                  <td>
                    <V>{decimalText(l.total)}</V>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <div className="receipt-rule" />
      {result.tax_total !== undefined && (
        <p>
          {t.l("receipt.taxIncluded")}: <V>{result.tax_total}</V>
        </p>
      )}
      <p className="receipt-total">
        {t.l("receipt.refund")}{" "}
        <V>
          {sale.currency} {result.total}
        </V>
      </p>
      {result.refunds?.length ? (
        <RefundLines refunds={result.refunds} t={t} />
      ) : (
        (result.credit_amount !== undefined ||
          result.cash_amount !== undefined) && (
          <p className="receipt-khata">
            {t.l("receipt.offKhata")}: <V>{result.credit_amount ?? "0.00"}</V>
            <br />
            {t.l("receipt.cashPaidOut")}:{" "}
            <V>{result.cash_amount ?? result.total}</V>
          </p>
        )
      )}
      {result.exchange?.sale && (
        <p>
          <small>
            {t.l("receipt.exchangeSale")}: <V>{result.exchange.sale.receipt_number}</V>
          </small>
        </p>
      )}
      {result.reason && (
        <p>
          <small>
            {t.l("receipt.reason")}: <span dir="auto">{result.reason}</span>
          </small>
        </p>
      )}
      <ReceiptFoot
        header={header}
        legacy="receipt.keepCreditNote"
        disclaimer="receipt.notFbrCredit"
        t={t}
      />
    </div>
  );
});
/** Printable acknowledgement for a khata collection (wasooli). */
export const PaymentReceipt = forwardRef<
  HTMLDivElement,
  { payment: CustomerPayment; businessName: string; currency: string }
>(({ payment, businessName, currency }, ref) => {
  const { setup, logo } = useReceiptBranding();
  const header =
    payment.receipt_header ?? headerForBranch(setup, { name: payment.branch });
  const t = receiptLabels(receiptLanguage(header?.language));
  return (
    <div className="receipt receipt-paper" ref={ref} {...paperProps(t.lang)}>
      <ReceiptHead header={header} fallbackName={businessName} logo={logo} t={t} />
      <div className="receipt-rule" />
      <p className="receipt-meta">
        <small>
          {t.l("receipt.paymentTitle")}
          <br />
          <V>{payment.receipt_number}</V>
          <br />
          <V>{receiptTime(payment.created_at)}</V>
          <br />
          {t.l("receipt.branch")}: <span dir="auto">{payment.branch}</span>
        </small>
      </p>
      {/* A payment acknowledgement always names the payer. */}
      <CustomerLine customer={payment.customer} t={t} />
      <div className="receipt-rule" />
      <p className="receipt-total">
        {t.l("receipt.received")}{" "}
        <V>
          {currency} {payment.amount}
        </V>
      </p>
      <p>
        {t.l("receipt.method")}: <MethodName method={payment.method} t={t} />
        {payment.reference && (
          <>
            <br />
            {t.l("receipt.reference")}: <V>{payment.reference}</V>
          </>
        )}
        {payment.note && (
          <>
            <br />
            <small>
              {t.l("receipt.note")}: <span dir="auto">{payment.note}</span>
            </small>
          </>
        )}
      </p>
      <div className="receipt-rule" />
      <p className="receipt-khata">
        {t.l("receipt.previousBalance")}: <V>{payment.balance_before}</V>
        <br />
        {t.l("receipt.paid")}: <V>−{payment.amount}</V>
        <br />
        <strong>
          {t.l("receipt.newBalance")}: <V>{payment.balance_after}</V>
        </strong>
      </p>
      <ReceiptFoot
        header={header}
        legacy="receipt.thanks"
        disclaimer="receipt.proof"
        t={t}
      />
    </div>
  );
});
/**
 * Repair job card: two copies (customer + shop) on one print with a cut line between
 * them, in the business receipt language and the branch receipt header.
 */
export const JobCard = forwardRef<
  HTMLDivElement,
  { ticket: RepairTicket; businessName: string; currency: string }
>(({ ticket, businessName, currency }, ref) => {
  const { logo } = useReceiptBranding();
  const header: ReceiptHeader = {
    display_name: ticket.job_card.display_name || businessName,
    address: ticket.job_card.address ?? null,
    phone: ticket.job_card.phone ?? null,
    email: ticket.job_card.email ?? null,
    tax_label: ticket.job_card.tax_label ?? "",
    tax_number: null,
    header_note: ticket.job_card.header_note ?? null,
    policy: null,
    footer_message: null,
    show_logo: ticket.job_card.show_logo !== false,
    show_customer: true,
    language: ticket.job_card.language,
  };
  const t = receiptLabels(receiptLanguage(header.language));
  const d = ticket.device;
  const copy = (label: MessageKey) => (
    <div className="jobcard-copy">
      <ReceiptHead header={header} fallbackName={businessName} logo={logo} t={t} />
      <div className="receipt-rule" />
      <p className="jobcard-title">
        {t.l("repairs.jc.title")} · {t.l(label)}
      </p>
      <p className="jobcard-number">
        <V>{ticket.number}</V>
      </p>
      <p className="receipt-meta">
        <small>
          {t.l("repairs.jc.received")}: <V>{receiptTime(ticket.created_at)}</V>
          {ticket.promised_at && (
            <>
              <br />
              {t.l("repairs.jc.promised")}:{" "}
              <V>{receiptDate(ticket.promised_at)}</V>
            </>
          )}
          <br />
          {t.l("receipt.branch")}: <span dir="auto">{ticket.branch.name}</span>
        </small>
      </p>
      <div className="receipt-rule" />
      <p>
        {t.l("receipt.customer")}: <span dir="auto">{ticket.customer.name}</span>
        <br />
        {t.l("receipt.phone")}: <V>{ticket.customer.phone}</V>
      </p>
      <p>
        {t.l("repairs.jc.device")}: <span dir="auto">{d.type}</span> ·{" "}
        <span dir="auto">
          {d.brand} {d.model}
        </span>
        {d.serial && (
          <>
            <br />
            {t.l("repairs.jc.serial")}: <V>{d.serial}</V>
          </>
        )}
        {ticket.accessories && (
          <>
            <br />
            {t.l("repairs.jc.accessories")}:{" "}
            <span dir="auto">{ticket.accessories}</span>
          </>
        )}
        {ticket.condition_note && (
          <>
            <br />
            {t.l("repairs.jc.condition")}:{" "}
            <span dir="auto">{ticket.condition_note}</span>
          </>
        )}
      </p>
      <p>
        <strong>{t.l("repairs.jc.problem")}:</strong>
        <br />
        <span dir="auto">{ticket.problem}</span>
      </p>
      {ticket.warranty.under_warranty && ticket.warranty.ends_at && (
        <p>
          <strong>
            {t.l("repairs.jc.warrantyTill")}:{" "}
            <V>{receiptDate(ticket.warranty.ends_at)}</V>
          </strong>
        </p>
      )}
      <div className="receipt-rule" />
      <p>
        {t.l("repairs.jc.estimate")}:{" "}
        <V>{ticket.estimate ? `${currency} ${ticket.estimate}` : "—"}</V>
        {ticket.deposits_total !== "0.00" && (
          <>
            <br />
            {t.l("repairs.jc.advance")}:{" "}
            <V>
              {currency} {ticket.deposits_total}
            </V>
          </>
        )}
      </p>
      <TextBlock text={ticket.job_card.terms_text} className="receipt-policy" small />
      <p className="jobcard-sign">
        <small>{t.l("repairs.jc.signature")}</small>
      </p>
    </div>
  );
  return (
    <div className="receipt receipt-paper jobcard" ref={ref} {...paperProps(t.lang)}>
      {copy("repairs.jc.customerCopy")}
      <p className="jobcard-cut">
        <small>✂ {t.l("repairs.jc.cut")}</small>
      </p>
      {copy("repairs.jc.shopCopy")}
    </div>
  );
});
