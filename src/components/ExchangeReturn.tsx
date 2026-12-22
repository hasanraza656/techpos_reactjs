import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Printer, Repeat, X } from "lucide-react";
import { ApiError } from "../lib/api";
import { scaled } from "../lib/decimal";
import { ops, query } from "../lib/operations";
import type { Page, PaperWidth, ReturnResult, SaleDocument } from "../lib/operations";
import {
  draftsFrom,
  exchangeNet,
  refundBlocker,
  splitErrors,
  suggestedMix,
  wireRefunds,
} from "../lib/refunds";
import type {
  ExchangeCredit,
  RefundDraft,
  WireRefund,
} from "../lib/refunds";
import { businessDate } from "../lib/serials";
import { printElement } from "../lib/printing";
import { useI18n } from "../i18n/core";
import { ErrorBox, Loading, Modal } from "./ui";
import { ReturnLines } from "./ReturnLines";
import { initialReturnValues, returnPayload, tryReturnPayload } from "../lib/returnLines";
import { useReturnPreview } from "../hooks/useReturnPreview";
import { RefundRowsEditor } from "./RefundMethods";
import { ReturnReceipt } from "./Receipt";

type SaleRow = Pick<
  SaleDocument,
  "public_id" | "receipt_number" | "total" | "currency" | "finalized_at"
>;

/** Y-m-d `days` before a Y-m-d date. */
function daysBefore(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/** Recent sales of the branch (last 30 days, or what the plan's history allows). */
async function recentSales(branch: string, timezone: string, q: string) {
  const to = businessDate(timezone);
  const list = (from: string) =>
    ops<Page<SaleRow>>("sales?" + query({ branch, from, to, q }));
  try {
    return await list(daysBefore(to, 29));
  } catch (e) {
    // A plan with a shorter history window: fall back to today.
    if (e instanceof ApiError && e.status === 422 && e.errors.from) return list(to);
    throw e;
  }
}

/**
 * "Exchange / Return": find the original sale (scan or paste the receipt number, or pick a
 * recent sale), tick what comes back, and put it in the cart as a credit.
 */
export function FindSaleDialog({
  open,
  branch,
  timezone,
  onPick,
  onClose,
}: {
  open: boolean;
  branch: string;
  timezone: string;
  onPick: (credit: ExchangeCredit) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <Modal
      open={open}
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
      wide
      // The cashier goes back to the scan box, not the button that opened this.
      onCloseAutoFocus={(e) => e.preventDefault()}
      title={t("exchange.findTitle")}
      description={t("exchange.findDesc")}
    >
      {open && (
        <FindSale branch={branch} timezone={timezone} onPick={onPick} />
      )}
    </Modal>
  );
}

function FindSale({
  branch,
  timezone,
  onPick,
}: {
  branch: string;
  timezone: string;
  onPick: (credit: ExchangeCredit) => void;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [selected, setSelected] = useState("");
  const [error, setError] = useState<unknown>();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const key = (q: string) => ["exchange-sales", branch, q];
  const sales = useQuery({
    queryKey: key(term),
    queryFn: () => recentSales(branch, timezone, term),
    enabled: !selected,
    retry: false,
  });
  if (selected)
    return (
      <PickLines
        saleId={selected}
        onBack={() => setSelected("")}
        onPick={onPick}
      />
    );
  return (
    <>
      <form
        className="scanner-search exchange-search"
        onSubmit={async (e) => {
          // Scan / paste + Enter: one match opens straight away.
          e.preventDefault();
          if (timer.current) clearTimeout(timer.current);
          const q = search.trim();
          setTerm(q);
          setError(undefined);
          try {
            const rows = await client.fetchQuery({
              queryKey: key(q),
              queryFn: () => recentSales(branch, timezone, q),
            });
            if (q && rows.data.length === 1) setSelected(rows.data[0].public_id);
            else if (q && !rows.data.length) setError(new Error(t("exchange.none")));
          } catch (err) {
            setError(err);
          }
        }}
      >
        <input
          autoFocus
          aria-label={t("exchange.receiptSearch")}
          placeholder={t("exchange.receiptSearch")}
          dir="auto"
          maxLength={60}
          autoComplete="off"
          enterKeyHint="search"
          value={search}
          onChange={(e) => {
            const value = e.target.value;
            setSearch(value);
            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(() => setTerm(value.trim()), 300);
          }}
        />
        <button type="submit" className="button secondary">
          {t("pos.find")}
        </button>
      </form>
      <ErrorBox error={error ?? sales.error} />
      <h3 className="exchange-list-title">
        {term ? t("exchange.matches") : t("exchange.recent")}
      </h3>
      {sales.isPending ? (
        <Loading />
      ) : !sales.data?.data.length ? (
        <p className="empty">{t("exchange.none")}</p>
      ) : (
        <ul className="exchange-sales">
          {sales.data.data.map((s) => (
            <li key={s.public_id}>
              <button
                type="button"
                className="list-row"
                onClick={() => setSelected(s.public_id)}
              >
                <div>
                  <strong>
                    <bdi dir="ltr">{s.receipt_number}</bdi>
                  </strong>
                  <small>
                    <bdi>
                      {new Date(s.finalized_at.replace(" ", "T") + "Z").toLocaleString(
                        undefined,
                        { timeZone: timezone },
                      )}
                    </bdi>
                  </small>
                </div>
                <bdi>
                  {s.currency} {s.total}
                </bdi>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function PickLines({
  saleId,
  onBack,
  onPick,
}: {
  saleId: string;
  onBack: () => void;
  onPick: (credit: ExchangeCredit) => void;
}) {
  const sale = useQuery({
    queryKey: ["sale-document", saleId],
    queryFn: () => ops<SaleDocument>(`sales/${saleId}`),
  });
  if (sale.error)
    return (
      <>
        <ErrorBox error={sale.error} />
        <BackButton onBack={onBack} />
      </>
    );
  if (!sale.data) return <Loading />;
  return <PickLinesForm sale={sale.data} onBack={onBack} onPick={onPick} />;
}

function BackButton({ onBack }: { onBack: () => void }) {
  const { t } = useI18n();
  return (
    <button type="button" className="text-button" onClick={onBack}>
      <ArrowLeft size={15} className="flip-rtl" />
      {t("exchange.back")}
    </button>
  );
}

function PickLinesForm({
  sale,
  onBack,
  onPick,
}: {
  sale: SaleDocument;
  onBack: () => void;
  onPick: (credit: ExchangeCredit) => void;
}) {
  const { t } = useI18n();
  const [values, setValues] = useState(() => initialReturnValues(sale));
  const [reason, setReason] = useState(() => t("exchange.defaultReason"));
  const [error, setError] = useState<unknown>();
  const lines = tryReturnPayload(sale, values);
  const preview = useReturnPreview(sale.public_id, lines);
  const p = preview.data;
  const ready =
    !!lines?.length && preview.settled && !!p && reason.trim().length >= 3;
  return (
    <form
      className="exchange-pick"
      onSubmit={(e) => {
        e.preventDefault();
        setError(undefined);
        try {
          const chosen = returnPayload(sale, values);
          if (!chosen.length) throw new Error(t("sales.enterQuantity"));
          if (!p || !preview.settled) return;
          if (scaled(p.total) <= 0n) throw new Error(t("exchange.noValue"));
          onPick({
            sale,
            lines: chosen,
            items: p.lines,
            value: p.total,
            preview: p,
            reason: reason.trim(),
          });
        } catch (err) {
          setError(err);
        }
      }}
    >
      <BackButton onBack={onBack} />
      <p className="exchange-sale-head">
        <strong>
          <bdi dir="ltr">{sale.receipt_number}</bdi>
        </strong>
        <small className="muted">
          {" "}
          · {sale.currency} {sale.total}
          {sale.customer?.name && (
            <>
              {" "}
              · <bdi>{sale.customer.name}</bdi>
            </>
          )}
        </small>
      </p>
      <ErrorBox error={error ?? preview.error} />
      <h3>{t("exchange.linesTitle")}</h3>
      <ReturnLines sale={sale} values={values} onChange={setValues} autoFocus />
      <label>
        {t("sales.reason")}
        <input
          dir="auto"
          required
          minLength={3}
          maxLength={255}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      {p && !!lines?.length && (
        <ul className="exchange-items" aria-live="polite">
          {p.lines.map((l) => (
            <li key={l.product}>
              <bdi>{l.name}</bdi> × <bdi dir="ltr">{l.quantity}</bdi>
              <bdi dir="ltr">−{l.total}</bdi>
            </li>
          ))}
        </ul>
      )}
      <button className="button full mt" disabled={!ready}>
        <Repeat size={17} />
        {preview.fetching
          ? t("refund.updating")
          : p && lines?.length
            ? t("exchange.addCredit", { currency: sale.currency, amount: p.total })
            : t("exchange.addCreditEmpty")}
      </button>
    </form>
  );
}

/** The returned items in the cart: negative amounts, removable as a whole. */
export function ExchangeCreditBlock({
  credit,
  currency,
  onRemove,
}: {
  credit: ExchangeCredit;
  currency: string;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  return (
    <section className="exchange-credit" aria-label={t("exchange.creditTitle")}>
      <div className="row between">
        <strong>
          <Repeat size={15} /> {t("exchange.creditTitle")}
        </strong>
        <button
          type="button"
          className="icon-button"
          aria-label={t("exchange.removeCredit")}
          onClick={onRemove}
        >
          <X size={14} />
        </button>
      </div>
      <small>
        {t("exchange.fromReceipt", { number: credit.sale.receipt_number })}
      </small>
      <ul>
        {credit.items.map((l, i) => (
          <li key={l.product}>
            <span>
              <bdi>{l.name}</bdi> × <bdi dir="ltr">{l.quantity}</bdi>
              {!!credit.lines[i]?.serials?.length && (
                <small className="exchange-serials">
                  <bdi dir="ltr">{credit.lines[i].serials!.join(", ")}</bdi>
                </small>
              )}
            </span>
            <bdi dir="ltr">−{l.total}</bdi>
          </li>
        ))}
      </ul>
      <div className="row between exchange-credit-total">
        <span>{t("exchange.creditTotal")}</span>
        <strong>
          <bdi>
            {currency} −{credit.value}
          </bdi>
        </strong>
      </div>
    </section>
  );
}

/** Cart summary rows under the total while returned items are in the cart. */
export function ExchangeSummaryRows({
  credit,
  newTotal,
  currency,
}: {
  credit: ExchangeCredit;
  newTotal: string | null;
  currency: string;
}) {
  const { t } = useI18n();
  const net = newTotal !== null ? exchangeNet(credit, newTotal) : null;
  return (
    <div className="exchange-summary">
      <div className="summary-row">
        <span>{t("exchange.creditTotal")}</span>
        <bdi>−{credit.value}</bdi>
      </div>
      {net && (
        <div className={`summary-row exchange-net ${net.direction}`}>
          <strong>
            {net.direction === "pay"
              ? t("exchange.toPay")
              : net.direction === "refund"
                ? t("exchange.toRefund")
                : t("exchange.even")}
          </strong>
          <strong>
            <bdi>
              {currency} {net.amount}
            </bdi>
          </strong>
        </div>
      )}
    </div>
  );
}

/**
 * Settle an exchange (or a plain return when nothing new is taken): pay the difference with
 * the normal tenders (`payForm`), refund it by any method, or confirm an even exchange.
 */
export function ExchangeSettle({
  credit,
  newTotal,
  currency,
  busy,
  error,
  payForm,
  creditAllowed,
  creditTo,
  onRefund,
  onEven,
}: {
  credit: ExchangeCredit;
  /** Total of the new items; "0.00" (with no lines) = plain return. */
  newTotal: string;
  currency: string;
  busy: boolean;
  error: unknown;
  payForm: ReactNode;
  creditAllowed: boolean;
  /** Who a khata refund goes to (null = nobody; khata is not offered). */
  creditTo: string | null;
  onRefund: (refunds: WireRefund[] | undefined) => void;
  onEven: () => void;
}) {
  const { t } = useI18n();
  const returnOnly = scaled(newTotal) === 0n;
  const net = exchangeNet(credit, newTotal);
  const [draft, setDraft] = useState<RefundDraft[] | null>(null);
  // The whole return: the server's own preview mix; the difference: the same rule, here.
  const suggested = returnOnly
    ? credit.preview.refunds
    : net.direction === "refund"
      ? suggestedMix(net.amount, credit.preview, credit.sale)
      : [];
  const khata = creditAllowed && !!creditTo;
  const blocker = draft ? refundBlocker(draft, net.amount, false) : null;
  const errors = splitErrors(error, returnOnly ? "refunds" : "settlement.refunds");
  const rows = draft ?? draftsFrom(suggested);
  return (
    <div className="exchange-settle">
      <div className="exchange-totals">
        {!returnOnly && (
          <div className="summary-row">
            <span>{t("exchange.newItems")}</span>
            <bdi>
              {currency} {newTotal}
            </bdi>
          </div>
        )}
        <div className="summary-row">
          <span>{t("exchange.creditTotal")}</span>
          <bdi>
            {currency} −{credit.value}
          </bdi>
        </div>
        <div className={`summary-row exchange-net ${net.direction}`}>
          <strong>
            {net.direction === "pay"
              ? t("exchange.toPay")
              : net.direction === "refund"
                ? t("exchange.toRefund")
                : t("exchange.even")}
          </strong>
          <strong>
            <bdi>
              {currency} {net.amount}
            </bdi>
          </strong>
        </div>
      </div>
      {net.direction === "pay" ? (
        payForm
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (busy || blocker) return;
            if (net.direction === "even") onEven();
            else onRefund(draft ? wireRefunds(draft) : undefined);
          }}
        >
          <ErrorBox error={errors.rest} />
          {net.direction === "even" ? (
            <p className="muted">{t("exchange.evenNote")}</p>
          ) : (
            <>
              <RefundRowsEditor
                total={net.amount}
                suggested={suggested}
                draft={draft}
                onDraft={setDraft}
                refundable={credit.preview.refundable}
                currency={currency}
                creditAllowed={khata}
                creditTarget={
                  creditTo ? (
                    <p className="refund-khata">
                      {t("refund.khataTo", { name: creditTo })}
                    </p>
                  ) : null
                }
                errors={errors}
                disabled={busy}
              />
              {blocker && (
                <p className="muted refund-blocker" role="status">
                  {t(blocker)}
                </p>
              )}
            </>
          )}
          <button
            className="button full pay-button mt"
            autoFocus
            disabled={busy || !!blocker}
          >
            {busy
              ? t("pos.saving")
              : net.direction === "even"
                ? t("exchange.confirmEven")
                : returnOnly
                  ? rows.every((r) => r.method === "cash")
                    ? t("exchange.confirmCashReturn", { currency, amount: net.amount })
                    : t("exchange.confirmReturn", { currency, amount: net.amount })
                  : t("exchange.confirmRefund", { currency, amount: net.amount })}
          </button>
        </form>
      )}
    </div>
  );
}

/** Credit note after a plain return from the cashier, with print. */
export function ReturnDoneDialog({
  done,
  paper,
  onClose,
}: {
  done: { result: ReturnResult; sale: SaleDocument } | null;
  paper: PaperWidth;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<unknown>();
  return (
    <Modal
      open={!!done}
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
      onCloseAutoFocus={(e) => e.preventDefault()}
      title={t("exchange.returnDone")}
      description={t("pos.receiptDescSynced")}
    >
      {done && (
        <>
          <ErrorBox error={error} />
          <ReturnReceipt ref={ref} result={done.result} sale={done.sale} />
          <div className="row mt">
            <button
              type="button"
              className="button secondary"
              onClick={() => {
                try {
                  printElement(ref.current, paper);
                } catch (e) {
                  setError(e);
                }
              }}
            >
              <Printer size={17} />
              {t("sales.printReturn")}
            </button>
            <button type="button" className="button" onClick={onClose}>
              {t("pos.nextCustomer")}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
