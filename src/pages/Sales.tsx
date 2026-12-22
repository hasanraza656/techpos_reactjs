import { useEffect, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Printer } from "lucide-react";
import { useOperations } from "../hooks/useOperations";
import { attemptKey, ops, query } from "../lib/operations";
import type {
  Customer,
  Page,
  ReturnResult,
  SaleDocument,
} from "../lib/operations";
import type { Module } from "../lib/types";
import { api, ApiError, json } from "../lib/api";
import {
  draftsFrom,
  refundBlocker,
  refundLabel,
  splitErrors,
  wireRefunds,
} from "../lib/refunds";
import type { RefundDraft } from "../lib/refunds";
import { printElement } from "../lib/printing";
import { ErrorBox, Loading, Modal, PageTitle } from "../components/ui";
import { OperationLocation } from "../components/OperationLocation";
import { Receipt, ReturnReceipt } from "../components/Receipt";
import { ReturnLines } from "../components/ReturnLines";
import {
  initialReturnValues,
  returnPayload,
  tryReturnPayload,
} from "../lib/returnLines";
import { useReturnPreview } from "../hooks/useReturnPreview";
import { RefundList, RefundRowsEditor } from "../components/RefundMethods";
import { CustomerLookup } from "../components/CustomerLookup";
import { useReceiptPaper } from "../hooks/useReceiptBranding";
import { methodText, useI18n } from "../i18n/core";
import type { MessageKey } from "../i18n/core";
import { Trans } from "../i18n/Trans";

function localDate(timeZone: string) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const part = (key: string) => parts.find((p) => p.type === key)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}
export function SalesPage() {
  const { t } = useI18n();
  const o = useOperations();
  const [from, setFrom] = useState(() => localDate(o.business.tenant.timezone));
  const [to, setTo] = useState(from);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState("");
  // Receipt number, or an IMEI / serial sold on the sale (server matches both).
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setTerm(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const list = useQuery({
    queryKey: [
      "sale-history",
      o.business.tenant.public_id,
      o.branch,
      from,
      to,
      page,
      term,
    ],
    queryFn: () =>
      ops<
        Page<
          Pick<
            SaleDocument,
            | "public_id"
            | "receipt_number"
            | "total"
            | "currency"
            | "finalized_at"
          >
        >
      >("sales?" + query({ branch: o.branch, from, to, page, q: term })),
    enabled: o.ready,
  });
  if (o.setup.error) return <ErrorBox error={o.setup.error} />;
  if (o.setup.isPending) return <Loading />;
  return (
    <>
      <PageTitle
        title={t("sales.title")}
        description={t("sales.description")}
      />
      {o.setup.data && (
        <OperationLocation
          setup={o.setup.data}
          branch={o.branch}
          warehouse={o.warehouse}
          onBranch={o.setBranch}
          onWarehouse={o.setWarehouse}
        />
      )}
      <div className="form-grid">
        <label>
          {t("sales.from")}
          <input
            type="date"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              setPage(1);
            }}
          />
        </label>
        <label>
          {t("sales.through")}
          <input
            type="date"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setPage(1);
            }}
          />
        </label>
        <label>
          {t("sales.searchLabel")}
          <input
            type="search"
            dir="auto"
            maxLength={60}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </label>
      </div>
      <ErrorBox error={list.error} />
      <section className="panel mt">
        {list.isPending ? (
          <Loading />
        ) : !list.data?.data.length ? (
          <div className="empty">{t("sales.none")}</div>
        ) : (
          <>
            <div className="responsive-table">
              <table>
                <thead>
                  <tr>
                    <th>{t("sales.colReceipt")}</th>
                    <th>{t("sales.colPosted")}</th>
                    <th className="num">{t("sales.colTotal")}</th>
                    <th>{t("sales.colDetails")}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.data.map((s) => (
                    <tr key={s.public_id}>
                      <td>
                        <small>
                          <bdi>{s.receipt_number}</bdi>
                        </small>
                      </td>
                      <td>
                        <bdi>
                          {new Date(s.finalized_at + "Z").toLocaleString(
                            undefined,
                            { timeZone: o.business.tenant.timezone },
                          )}
                        </bdi>
                      </td>
                      <td className="num">
                        <bdi>
                          {s.currency} {s.total}
                        </bdi>
                      </td>
                      <td>
                        <button
                          className="text-button"
                          onClick={() => setSelected(s.public_id)}
                        >
                          {t("sales.view")}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="pagination">
              <button
                className="button secondary"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                {t("common.previous")}
              </button>
              <span>
                {t("common.pageOf", { page, total: list.data.last_page })}
              </span>
              <button
                className="button secondary"
                disabled={page >= list.data.last_page}
                onClick={() => setPage(page + 1)}
              >
                {t("common.next")}
              </button>
            </div>
          </>
        )}
      </section>
      <Modal
        open={!!selected}
        onOpenChange={(v) => {
          if (!v) setSelected("");
        }}
        title={t("sales.recordTitle")}
        description={t("sales.recordDesc")}
      >
        {selected && (
          <SaleDetail
            key={selected}
            id={selected}
            shift={
              o.setup.data?.shift?.branch === o.branch
                ? o.setup.data.shift.public_id
                : undefined
            }
            branch={o.branch}
            canReturn={o.permissions.includes("sales.refund")}
            creditEnabled={!!o.setup.data?.modules.customer_credit}
          />
        )}
      </Modal>
    </>
  );
}
function SaleDetail({
  id,
  shift,
  branch,
  canReturn,
  creditEnabled,
}: {
  id: string;
  shift?: string;
  branch: string;
  canReturn: boolean;
  /** Khata credit refunds (customer credit on the plan). */
  creditEnabled: boolean;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const sale = useQuery({
    queryKey: ["sale-document", id],
    queryFn: () => ops<SaleDocument>(`sales/${id}`),
  });
  const modules = useQuery({
    queryKey: ["return-entitlement"],
    queryFn: () => api<Module[]>("modules"),
    enabled: canReturn,
  });
  const ref = useRef<HTMLDivElement>(null);
  const returnRef = useRef<HTMLDivElement>(null);
  const paper = useReceiptPaper();
  const [error, setError] = useState<unknown>();
  const [returning, setReturning] = useState(false);
  const [credit, setCredit] = useState<ReturnResult | null>(null);
  if (sale.error) return <ErrorBox error={sale.error} />;
  if (!sale.data) return <Loading />;
  const document = sale.data;
  const allCash = document.payments.every((p) => p.method === "cash");
  return (
    <>
      <ErrorBox error={error} />
      <Receipt ref={ref} sale={document} />
      <button
        className="button secondary full mt"
        onClick={() => {
          try {
            printElement(ref.current, paper);
          } catch (e) {
            setError(e);
          }
        }}
      >
        <Printer size={16} />
        {t("sales.printOriginal")}
      </button>
      {credit && (
        <div className="alert mt" role="status">
          <div>
            {t("sales.creditNoteDone", {
              number: credit.receipt_number,
              currency: document.currency,
              total: credit.total,
            })}
            {credit.refunds?.length ? (
              <RefundList refunds={credit.refunds} currency={document.currency} />
            ) : (
              (credit.credit_amount !== undefined ||
                credit.cash_amount !== undefined) && (
                <>
                  <br />
                  {t("sales.creditSplit", {
                    credit: credit.credit_amount ?? "0.00",
                    cash: credit.cash_amount ?? credit.total,
                  })}
                </>
              )
            )}
          </div>
        </div>
      )}
      {credit && (
        <>
          <details className="return-receipt mt">
            <summary>{t("sales.showReturnReceipt")}</summary>
            <ReturnReceipt ref={returnRef} result={credit} sale={document} />
          </details>
          <button
            className="button secondary full mt"
            onClick={() => {
              try {
                printElement(returnRef.current, paper);
              } catch (e) {
                setError(e);
              }
            }}
          >
            <Printer size={16} />
            {t("sales.printReturn")}
          </button>
        </>
      )}
      {!!document.returns?.length && !credit && (
        <PriorReturns sale={document} />
      )}
      {canReturn && (
        <section className="mt">
          <h3>{t("sales.return")}</h3>
          <ErrorBox error={modules.error} />
          {!modules.data?.find((m) => m.key === "returns")?.enabled ? (
            <p className="muted">
              <Trans
                k="sales.enableReturns"
                vars={{ modules: <Link to="/modules">{t("nav.modules")}</Link> }}
              />
            </p>
          ) : !shift ? (
            <p className="muted">
              <Trans
                k="sales.openShift"
                vars={{ cashier: <Link to="/pos">{t("nav.cashier")}</Link> }}
              />
            </p>
          ) : returning ? (
            <ReturnForm
              sale={document}
              shift={shift}
              branch={branch}
              creditEnabled={creditEnabled}
              onSaved={async (r) => {
                setReturning(false);
                setCredit(r);
                await Promise.all([
                  client.invalidateQueries({ queryKey: ["sale-document", id] }),
                  client.invalidateQueries({ queryKey: ["sale-history"] }),
                  client.invalidateQueries({ queryKey: ["return-preview", id] }),
                  client.invalidateQueries({
                    queryKey: ["operations-bootstrap"],
                  }),
                  client.invalidateQueries({ queryKey: ["report-summary"] }),
                  client.invalidateQueries({ queryKey: ["overview-today"] }),
                  client.invalidateQueries({ queryKey: ["products"] }),
                  client.invalidateQueries({ queryKey: ["pos-products"] }),
                  client.invalidateQueries({ queryKey: ["customers"] }),
                  client.invalidateQueries({ queryKey: ["pos-customers"] }),
                  client.invalidateQueries({ queryKey: ["customer-ledger"] }),
                  client.invalidateQueries({ queryKey: ["serials-available"] }),
                ]);
              }}
            />
          ) : (
            <button
              className="button secondary full mt"
              onClick={() => setReturning(true)}
            >
              {allCash ? t("sales.recordCashReturn") : t("sales.recordReturn")}
            </button>
          )}
        </section>
      )}
    </>
  );
}
/** Earlier returns of this sale, with how each was refunded and a reprint. */
function PriorReturns({ sale }: { sale: SaleDocument }) {
  const { t } = useI18n();
  const [open, setOpen] = useState("");
  return (
    <section className="mt prior-returns">
      <h3>{t("sales.priorReturns")}</h3>
      {sale.returns!.map((r) => (
        <article className="prior-return" key={r.public_id}>
          <div className="row between">
            <strong>
              <bdi>{r.receipt_number}</bdi>
            </strong>
            <bdi>
              {sale.currency} {r.total}
            </bdi>
          </div>
          {r.exchange && <small className="muted">{t("sales.partOfExchange")}</small>}
          <RefundList refunds={r.refunds} currency={sale.currency} />
          <button
            type="button"
            className="text-button"
            aria-expanded={open === r.public_id}
            onClick={() => setOpen(open === r.public_id ? "" : r.public_id)}
          >
            {open === r.public_id ? t("sales.hideReturnReceipt") : t("sales.showReturnReceipt")}
          </button>
          {open === r.public_id && <ReturnDocument id={r.public_id} sale={sale} />}
        </article>
      ))}
    </section>
  );
}
function ReturnDocument({ id, sale }: { id: string; sale: SaleDocument }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const paper = useReceiptPaper();
  const [error, setError] = useState<unknown>();
  const doc = useQuery({
    queryKey: ["return-document", id],
    queryFn: () => ops<ReturnResult>(`returns/${id}`),
  });
  if (doc.error) return <ErrorBox error={doc.error} />;
  if (!doc.data) return <Loading />;
  return (
    <>
      <ErrorBox error={error} />
      <ReturnReceipt ref={ref} result={doc.data} sale={sale} />
      <button
        type="button"
        className="button secondary full mt"
        onClick={() => {
          try {
            printElement(ref.current, paper);
          } catch (e) {
            setError(e);
          }
        }}
      >
        <Printer size={16} />
        {t("sales.printReturn")}
      </button>
    </>
  );
}
function ReturnForm({
  sale,
  shift,
  branch,
  creditEnabled,
  onSaved,
}: {
  sale: SaleDocument;
  shift: string;
  branch: string;
  creditEnabled: boolean;
  onSaved: (r: ReturnResult) => void;
}) {
  const { t } = useI18n();
  // One idempotency key per unchanged attempt: a retry after a dropped connection replays.
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const [reason, setReason] = useState("");
  const [values, setValues] = useState(() => initialReturnValues(sale));
  // null = the server's suggested refund split (nothing extra is sent).
  const [draft, setDraft] = useState<RefundDraft[] | null>(null);
  // Walk-in sale refunded to khata: the customer who gets the store credit.
  const [khataCustomer, setKhataCustomer] = useState<Customer | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [localError, setLocalError] = useState<unknown>();
  const lines = tryReturnPayload(sale, values);
  const preview = useReturnPreview(sale.public_id, lines);
  const p = preview.data;
  const walkIn = !sale.customer?.public_id;
  const rows = draft ?? draftsFrom(p?.refunds ?? []);
  const khataRow = rows.some((r) => r.method === "credit");
  const blocker = draft
    ? refundBlocker(draft, preview.settled && p ? p.total : null, walkIn && !khataCustomer)
    : null;
  const save = useMutation({
    mutationFn: async () => {
      const chosen = lines ?? returnPayload(sale, values);
      const body = {
        shift,
        reason,
        lines: chosen,
        ...(draft ? { refunds: wireRefunds(draft) } : {}),
        ...(draft && khataRow && walkIn && khataCustomer
          ? { customer: khataCustomer.public_id }
          : {}),
      };
      return ops<ReturnResult>(
        `sales/${sale.public_id}/returns`,
        json("POST", { idempotency_key: attemptKey(attempt, body), ...body }),
      );
    },
    onSuccess: onSaved,
  });
  const errors = splitErrors(save.error ?? localError, "refunds", ["customer"]);
  const cashOnly = rows.length
    ? rows.every((r) => r.method === "cash")
    : sale.payments.every((r) => r.method === "cash");
  const previewFailed =
    preview.error && !(preview.error instanceof ApiError && preview.error.status === 422);
  const creditTarget = walkIn ? (
    khataCustomer && !choosing ? (
      <p className="refund-khata">
        {t("refund.khataTo", { name: khataCustomer.name })}{" "}
        <button type="button" className="text-button" onClick={() => setChoosing(true)}>
          {t("refund.changeCustomer")}
        </button>
      </p>
    ) : (
      <div className="refund-khata-chooser">
        <small className="muted">{t("refund.chooseKhataCustomer")}</small>
        <CustomerLookup
          branch={branch}
          online
          showCredit
          allowWalkIn={false}
          autoFocus={false}
          onChoose={(c) => {
            setKhataCustomer(c);
            setChoosing(false);
          }}
        />
        {errors.fields.customer && (
          <small className="field-error" role="alert">
            {errors.fields.customer}
          </small>
        )}
      </div>
    )
  ) : (
    <p className="refund-khata">
      {t("refund.khataTo", { name: p?.customer?.name ?? sale.customer?.name ?? "" })}
      {p?.customer && (
        <small className="muted">
          {" "}
          · {t("refund.khataBalance", { balance: `${sale.currency} ${p.customer.balance}` })}
        </small>
      )}
      {errors.fields.customer && (
        <small className="field-error" role="alert">
          {errors.fields.customer}
        </small>
      )}
    </p>
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setLocalError(undefined);
        try {
          const chosen = returnPayload(sale, values);
          if (!chosen.length) throw new Error(t("sales.enterQuantity"));
          if (blocker) throw new Error(t(blocker));
          save.mutate();
        } catch (err) {
          setLocalError(err);
        }
      }}
    >
      <ErrorBox error={errors.rest} />
      <ReturnLines sale={sale} values={values} onChange={setValues} />
      {preview.error && !previewFailed && <ErrorBox error={preview.error} />}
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
      {p ? (
        <RefundRowsEditor
          total={p.total}
          suggested={p.refunds}
          draft={draft}
          onDraft={setDraft}
          refundable={p.refundable}
          currency={sale.currency}
          creditAllowed={creditEnabled}
          creditTarget={creditTarget}
          errors={errors}
          disabled={save.isPending}
        />
      ) : previewFailed ? (
        <p className="muted">{t("refund.previewFailed")}</p>
      ) : (
        preview.fetching && <Loading message={t("refund.updating")} />
      )}
      {draft && blocker && (
        <p className="muted refund-blocker" role="status">
          {t(blocker)}
        </p>
      )}
      <p className="muted">{t("sales.serverCalculates")}</p>
      <button
        className="button full mt"
        disabled={save.isPending || (!!draft && (!!blocker || !preview.settled))}
      >
        {save.isPending
          ? t("sales.recording")
          : cashOnly
            ? t("sales.confirmCashRefund")
            : t("sales.confirmReturn")}
      </button>
    </form>
  );
}
type Summary = {
  currency: string;
  timezone: string;
  sales_count: number;
  returns_count: number;
  gross_receipts: string;
  cash_refunds: string;
  net_receipts: string;
  tax_net: string;
  revenue_ex_tax: string;
  sale_discounts: string;
  cost_of_goods_sold?: string;
  gross_profit?: string;
  payments_net: Record<string, string>;
  /** Customer credit (khata) fields; absent before the feature existed. */
  credit_sales?: string;
  credit_returns?: string;
  credit_collections?: string;
  credit_collections_cash?: string;
  /** Refund methods (servers with refund methods); `wallet` only when used. */
  refunds_by_method?: Record<string, string>;
  /** Return value moved into exchange sales (not new cash). */
  exchange_credit?: string;
  exchanges_count?: number;
  note: string;
};
export function ReportsPage() {
  const { t } = useI18n();
  const o = useOperations();
  const [from, setFrom] = useState(() => localDate(o.business.tenant.timezone));
  const [to, setTo] = useState(from);
  const summary = useQuery({
    queryKey: [
      "report-summary",
      o.business.tenant.public_id,
      o.branch,
      from,
      to,
    ],
    queryFn: () =>
      ops<Summary>("reports/summary?" + query({ branch: o.branch, from, to })),
    enabled: o.ready,
  });
  if (o.setup.error) return <ErrorBox error={o.setup.error} />;
  if (o.setup.isPending) return <Loading />;
  const r = summary.data;
  return (
    <>
      <PageTitle
        title={t("reports.title")}
        description={t("reports.description")}
      />
      {o.setup.data && (
        <OperationLocation
          setup={o.setup.data}
          branch={o.branch}
          warehouse={o.warehouse}
          onBranch={o.setBranch}
          onWarehouse={o.setWarehouse}
        />
      )}
      <div className="form-grid">
        <label>
          {t("sales.from")}
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label>
          {t("sales.through")}
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
      </div>
      <p className="muted">
        {t("reports.timezoneNote", { timezone: o.business.tenant.timezone })}
      </p>
      <ErrorBox error={summary.error} />
      {summary.isPending ? (
        <Loading />
      ) : (
        r && (
          <>
            <div className="stats-grid mt">
              {(
                [
                  ["reports.grossReceipts", r.gross_receipts],
                  ["reports.cashRefunds", r.cash_refunds],
                  ["reports.netReceipts", r.net_receipts],
                  ["reports.netTax", r.tax_net],
                  ["reports.revenueExTax", r.revenue_ex_tax],
                  ...(r.gross_profit !== undefined
                    ? [
                        ["reports.cogs", r.cost_of_goods_sold!],
                        ["reports.grossProfit", r.gross_profit],
                      ]
                    : []),
                  ...(r.credit_sales !== undefined
                    ? [["reports.creditSales", r.credit_sales]]
                    : []),
                  ...(r.credit_returns !== undefined
                    ? [["reports.creditReturns", r.credit_returns]]
                    : []),
                  ...(r.credit_collections !== undefined
                    ? [
                        [
                          "reports.collections",
                          r.credit_collections,
                          r.credit_collections_cash !== undefined
                            ? t("reports.cashIntoDrawers", {
                                amount: `${r.currency} ${r.credit_collections_cash}`,
                              })
                            : "",
                        ],
                      ]
                    : []),
                ] as [MessageKey, string, string?][]
              ).map(([label, value, hint]) => (
                <article className="stat" key={label}>
                  <span>{t(label)}</span>
                  <strong className="stat-small">
                    <bdi>
                      {r.currency} {value}
                    </bdi>
                  </strong>
                  {hint && <small>{hint}</small>}
                </article>
              ))}
            </div>
            <section className="panel mt">
              <h2>{t("reports.reconciliation")}</h2>
              <div className="detail-row">
                <span>{t("reports.finalizedSales")}</span>
                <strong>{r.sales_count}</strong>
              </div>
              <div className="detail-row">
                <span>{t("reports.cashCreditNotes")}</span>
                <strong>{r.returns_count}</strong>
              </div>
              <div className="detail-row">
                <span>{t("reports.discounts")}</span>
                <strong>
                  <bdi>{r.sale_discounts}</bdi>
                </strong>
              </div>
              {Object.entries(r.payments_net).map(([method, value]) => (
                <div className="detail-row" key={method}>
                  <span>
                    {t("reports.netRecorded", {
                      method: methodText(t, method),
                    })}
                  </span>
                  <strong>
                    <bdi>{value}</bdi>
                  </strong>
                </div>
              ))}
              {r.refunds_by_method &&
                Object.entries(r.refunds_by_method).map(([method, value]) => (
                  <div className="detail-row" key={`refund-${method}`}>
                    <span>
                      {t("reports.refundsBy", {
                        method: refundLabel(t, method),
                      })}
                    </span>
                    <strong>
                      <bdi>{value}</bdi>
                    </strong>
                  </div>
                ))}
              {r.exchange_credit !== undefined && (
                <div className="detail-row">
                  <div>
                    <span>{t("reports.exchangeCredit")}</span>
                    <small>{t("reports.exchangeCreditHint")}</small>
                  </div>
                  <strong>
                    <bdi>{r.exchange_credit}</bdi>
                  </strong>
                </div>
              )}
              {r.exchanges_count !== undefined && (
                <div className="detail-row">
                  <span>{t("reports.exchangesCount")}</span>
                  <strong>{r.exchanges_count}</strong>
                </div>
              )}
              <p className="muted mt">{r.note}</p>
            </section>
          </>
        )
      )}
    </>
  );
}
