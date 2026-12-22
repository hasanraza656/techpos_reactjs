import { useEffect, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Printer } from "lucide-react";
import { useOperations } from "../hooks/useOperations";
import { ops, query } from "../lib/operations";
import type { Page, ReturnResult, SaleDocument } from "../lib/operations";
import type { Module } from "../lib/types";
import { api, json } from "../lib/api";
import { scaled, formatted } from "../lib/decimal";
import { printElement } from "../lib/printing";
import { ErrorBox, Loading, Modal, PageTitle } from "../components/ui";
import { OperationLocation } from "../components/OperationLocation";
import { Receipt, ReturnReceipt } from "../components/Receipt";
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
            canReturn={o.permissions.includes("sales.refund")}
          />
        )}
      </Modal>
    </>
  );
}
function SaleDetail({
  id,
  shift,
  canReturn,
}: {
  id: string;
  shift?: string;
  canReturn: boolean;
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
  // Cash and khata credit tenders are refundable; external card/bank tenders are not yet.
  const cashOnly = document.payments.every(
    (p) => p.method === "cash" || p.method === "credit",
  );
  const onCredit = document.payments.some((p) => p.method === "credit");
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
          {t("sales.creditNoteDone", {
            number: credit.receipt_number,
            currency: document.currency,
            total: credit.total,
          })}
          {(credit.credit_amount !== undefined ||
            credit.cash_amount !== undefined) && (
            <>
              <br />
              {t("sales.creditSplit", {
                credit: credit.credit_amount ?? "0.00",
                cash: credit.cash_amount ?? credit.total,
              })}
            </>
          )}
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
      {canReturn && (
        <section className="mt">
          <h3>{onCredit ? t("sales.return") : t("sales.cashReturn")}</h3>
          <ErrorBox error={modules.error} />
          {!cashOnly ? (
            <p className="muted">{t("sales.externalNoRefund")}</p>
          ) : !modules.data?.find((m) => m.key === "returns")?.enabled ? (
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
              onCredit={onCredit}
              onSaved={async (r) => {
                setReturning(false);
                setCredit(r);
                await Promise.all([
                  client.invalidateQueries({ queryKey: ["sale-document", id] }),
                  client.invalidateQueries({
                    queryKey: ["operations-bootstrap"],
                  }),
                  client.invalidateQueries({ queryKey: ["report-summary"] }),
                  client.invalidateQueries({ queryKey: ["products"] }),
                  client.invalidateQueries({ queryKey: ["pos-products"] }),
                  client.invalidateQueries({ queryKey: ["customers"] }),
                  client.invalidateQueries({ queryKey: ["customer-ledger"] }),
                ]);
              }}
            />
          ) : (
            <button
              className="button secondary full mt"
              onClick={() => setReturning(true)}
            >
              {onCredit ? t("sales.recordReturn") : t("sales.recordCashReturn")}
            </button>
          )}
        </section>
      )}
    </>
  );
}
function ReturnForm({
  sale,
  shift,
  onCredit,
  onSaved,
}: {
  sale: SaleDocument;
  shift: string;
  onCredit: boolean;
  onSaved: (r: ReturnResult) => void;
}) {
  const { t } = useI18n();
  const [key] = useState(crypto.randomUUID());
  const [reason, setReason] = useState("");
  const [values, setValues] = useState(() =>
    sale.lines.map(() => ({
      quantity: "0.000",
      restock: true,
      serials: [] as string[],
    })),
  );
  // IMEI / serial lines: the units still with the customer, picked one by one.
  const sold = sale.lines.map((l) =>
    (l.serials ?? []).filter((s) => !(l.returned_serials ?? []).includes(s)),
  );
  const serialLine = (i: number) => !!sale.lines[i].serials?.length;
  const quantityOf = (i: number) =>
    serialLine(i)
      ? formatted(BigInt(values[i].serials.length) * 1000n, 3)
      : values[i].quantity;
  const [localError, setLocalError] = useState<unknown>();
  const save = useMutation({
    mutationFn: async () => {
      const lines = sale.lines.flatMap((l, i) =>
        scaled(quantityOf(i), 3) > 0n
          ? [
              {
                product: l.product,
                quantity: quantityOf(i),
                restock: values[i].restock,
                ...(serialLine(i) ? { serials: values[i].serials } : {}),
              },
            ]
          : [],
      );
      return ops<ReturnResult>(
        `sales/${sale.public_id}/returns`,
        json("POST", { idempotency_key: key, shift, reason, lines }),
      );
    },
    onSuccess: onSaved,
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setLocalError(undefined);
        try {
          const quantities = values.map((_, i) => scaled(quantityOf(i), 3));
          if (!quantities.some((q) => q > 0n))
            throw new Error(t("sales.enterQuantity"));
          save.mutate();
        } catch (err) {
          setLocalError(err);
        }
      }}
    >
      <ErrorBox error={save.error ?? localError} />
      {sale.lines.map((l, i) => (
        <div className="tender-row" key={l.product ?? i}>
          {serialLine(i) ? (
            <fieldset className="serial-return">
              <legend>
                <bdi>{l.name}</bdi> ·{" "}
                {t("sales.serialsToReturn", { count: values[i].serials.length })}
              </legend>
              <small className="muted">{t("sales.serialsHint")}</small>
              <ul className="serial-list">
                {(l.serials ?? []).map((serial) => {
                  const back = !sold[i].includes(serial);
                  return (
                    <li key={serial}>
                      <label className="check-label serial-option">
                        <input
                          type="checkbox"
                          disabled={back}
                          checked={values[i].serials.includes(serial)}
                          onChange={(e) =>
                            setValues((items) =>
                              items.map((v, j) =>
                                j !== i
                                  ? v
                                  : {
                                      ...v,
                                      serials: e.target.checked
                                        ? [...v.serials, serial]
                                        : v.serials.filter((x) => x !== serial),
                                    },
                              ),
                            )
                          }
                        />
                        <bdi dir="ltr" className="serial-text">
                          {serial}
                        </bdi>
                        {back && (
                          <small className="muted">
                            {t("sales.serialReturned")}
                          </small>
                        )}
                      </label>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          ) : (
          <label>
            {t("sales.returnQuantity", { name: l.name })}
            <input
              aria-label={t("sales.returnQuantityFor", { name: l.name })}
              inputMode="decimal"
              dir="ltr"
              required
              value={values[i].quantity}
              onChange={(e) =>
                setValues((items) =>
                  items.map((v, j) =>
                    j === i ? { ...v, quantity: e.target.value } : v,
                  ),
                )
              }
            />
            <small className="muted">
              {t("sales.unreturned", {
                quantity: formatted(
                  scaled(l.quantity, 3) -
                    scaled(l.returned_quantity ?? "0", 3),
                  3,
                ),
              })}
            </small>
          </label>
          )}
          {!!l.stock_tracked && (
            <label className="check-label">
              <input
                type="checkbox"
                checked={values[i].restock}
                onChange={(e) =>
                  setValues((items) =>
                    items.map((v, j) =>
                      j === i ? { ...v, restock: e.target.checked } : v,
                    ),
                  )
                }
              />
              {t("sales.restock")}
            </label>
          )}
          {serialLine(i) && !values[i].restock && !!values[i].serials.length && (
            <small className="muted">{t("sales.serialWriteOff")}</small>
          )}
        </div>
      ))}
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
      <p className="muted">
        {t("sales.serverCalculates")}{" "}
        {onCredit ? t("sales.creditRefundNote") : t("sales.cashRefundNote")}
      </p>
      <button className="button full mt" disabled={save.isPending}>
        {save.isPending
          ? t("sales.recording")
          : onCredit
            ? t("sales.confirmReturn")
            : t("sales.confirmCashRefund")}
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
              <p className="muted mt">{r.note}</p>
            </section>
          </>
        )
      )}
    </>
  );
}
