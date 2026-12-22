import { forwardRef } from "react";
import type {
  CustomerPayment,
  ReceiptHeader,
  ReturnResult,
  SaleDocument,
} from "../lib/operations";
import { methodLabel } from "../lib/operations";
import { headerForBranch, useReceiptBranding } from "../hooks/useReceiptBranding";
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
function CustomerLine({
  customer,
}: {
  customer?: { name: string; phone?: string | null } | null;
}) {
  return customer?.name ? (
    <p className="receipt-customer">
      Customer: <span dir="auto">{customer.name}</span>
      {shortPhone(customer.phone) && (
        <>
          <br />
          <small>Phone: {shortPhone(customer.phone)}</small>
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
}: {
  header: ReceiptHeader | null;
  fallbackName: string;
  logo: string | null;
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
      {contact && <p dir="auto">{contact}</p>}
      {header?.tax_number && (
        <p dir="auto">
          {header.tax_label || "Tax No"}: {header.tax_number}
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
}: {
  header: ReceiptHeader | null;
  legacy: string;
  disclaimer: string;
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
          <small>{legacy}</small>
        </p>
      )}
      <p>
        <small>{disclaimer}</small>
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
  const credit = sale.payments.some((p) => p.method === "credit");
  return (
    <div className="receipt receipt-paper" ref={ref}>
      <ReceiptHead
        header={header}
        fallbackName={sale.business_name}
        logo={logo}
      />
      <div className="receipt-rule" />
      <p className="receipt-meta">
        <small>
          Receipt: {sale.receipt_number}
          <br />
          {receiptTime(sale.finalized_at)}
          <br />
          Branch: <span dir="auto">{sale.branch_name}</span>
          {sale.cashier_name && (
            <>
              <br />
              Cashier: <span dir="auto">{sale.cashier_name}</span>
            </>
          )}
        </small>
      </p>
      {/* A khata sale always names who owes the balance. */}
      {(header?.show_customer !== false || credit) && (
        <CustomerLine customer={sale.customer} />
      )}
      {pending && (
        <p className="receipt-pending">
          LOCAL RECEIPT · PENDING SERVER SYNC
          <br />
          Prices, permissions and inventory still require server acceptance.
        </p>
      )}
      <div className="receipt-rule" />
      <table>
        <thead>
          <tr>
            <th>Item</th>
            <th>Qty</th>
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          {sale.lines.map((l, i) => (
            <tr key={i}>
              <td>
                <span dir="auto">{l.name}</span>
                <br />
                <small>{l.unit_price} each</small>
              </td>
              <td>{l.quantity}</td>
              <td>{l.total}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="receipt-rule" />
      <p>
        Marked subtotal: {sale.subtotal}
        <br />
        Item discounts: {sale.line_discount}
        <br />
        Cart discount: {sale.cart_discount}
        <br />
        Tax breakdown: {sale.tax_total}
      </p>
      <p className="receipt-total">
        TOTAL {sale.currency} {sale.total}
      </p>
      {sale.payments.map((p, i) => (
        <p key={i}>
          {methodLabel(p.method)}: {p.amount}
          {p.verification === "externally_recorded" && (
            <>
              <br />
              <small>
                External payment recorded; no terminal authorization by Tech
                POS.
              </small>
            </>
          )}
        </p>
      ))}
      <p>Change: {sale.change_due}</p>
      {credit && sale.customer?.balance_after != null && (
        <>
          <div className="receipt-rule" />
          <p className="receipt-khata">
            Previous balance: {sale.customer.balance_before ?? "—"}
            <br />
            <strong>New balance: {sale.customer.balance_after}</strong>
            <br />
            <small>
              Amount on credit is owed to{" "}
              <span dir="auto">{header?.display_name || sale.business_name}</span>.
            </small>
          </p>
        </>
      )}
      <ReceiptFoot
        header={header}
        legacy="Keep this receipt for your records."
        disclaimer="Not a fiscalized FBR invoice. No official submission has been made."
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
  return (
    <div className="receipt receipt-paper" ref={ref}>
      <ReceiptHead
        header={header}
        fallbackName={sale.business_name}
        logo={logo}
      />
      <div className="receipt-rule" />
      <p className="receipt-meta">
        <small>
          RETURN RECEIPT
          <br />
          Credit note: {result.receipt_number}
          {result.created_at && (
            <>
              <br />
              {receiptTime(result.created_at)}
            </>
          )}
          <br />
          Branch: <span dir="auto">{sale.branch_name}</span>
          <br />
          Original sale: {sale.receipt_number}
        </small>
      </p>
      {header?.show_customer !== false && (
        <CustomerLine customer={sale.customer} />
      )}
      {!!result.lines?.length && (
        <>
          <div className="receipt-rule" />
          <table>
            <thead>
              <tr>
                <th>Item returned</th>
                <th>Qty</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              {result.lines.map((l, i) => (
                <tr key={i}>
                  <td>
                    <span dir="auto">{l.name}</span>
                  </td>
                  <td>{l.quantity}</td>
                  <td>{l.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <div className="receipt-rule" />
      {result.tax_total !== undefined && <p>Tax included: {result.tax_total}</p>}
      <p className="receipt-total">
        REFUND {sale.currency} {result.total}
      </p>
      {(result.credit_amount !== undefined ||
        result.cash_amount !== undefined) && (
        <p className="receipt-khata">
          Taken off khata: {result.credit_amount ?? "0.00"}
          <br />
          Cash paid out: {result.cash_amount ?? result.total}
        </p>
      )}
      {result.reason && (
        <p>
          <small>
            Reason: <span dir="auto">{result.reason}</span>
          </small>
        </p>
      )}
      <ReceiptFoot
        header={header}
        legacy="Keep this credit note for your records."
        disclaimer="Not a fiscalized FBR credit note. No official submission has been made."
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
  return (
    <div className="receipt receipt-paper" ref={ref}>
      <ReceiptHead header={header} fallbackName={businessName} logo={logo} />
      <div className="receipt-rule" />
      <p className="receipt-meta">
        <small>
          PAYMENT RECEIPT
          <br />
          {payment.receipt_number}
          <br />
          {receiptTime(payment.created_at)}
          <br />
          Branch: <span dir="auto">{payment.branch}</span>
        </small>
      </p>
      {/* A payment acknowledgement always names the payer. */}
      <CustomerLine customer={payment.customer} />
      <div className="receipt-rule" />
      <p className="receipt-total">
        RECEIVED {currency} {payment.amount}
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
            <small>
              Note: <span dir="auto">{payment.note}</span>
            </small>
          </>
        )}
      </p>
      <div className="receipt-rule" />
      <p className="receipt-khata">
        Previous balance: {payment.balance_before}
        <br />
        Paid: −{payment.amount}
        <br />
        <strong>New balance: {payment.balance_after}</strong>
      </p>
      <ReceiptFoot
        header={header}
        legacy="Thank you."
        disclaimer="Keep this receipt as proof of payment. Not a fiscalized FBR invoice."
      />
    </div>
  );
});
