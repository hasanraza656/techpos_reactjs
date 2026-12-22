import { useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Download, Eye, FileText, Printer } from "lucide-react";
import { useWorkspace } from "../App";
import { useI18n } from "../i18n/core";
import type { MessageKey } from "../i18n/core";
import { apiBlob, saveBlob } from "../lib/downloads";
import { query } from "../lib/operations";
import type { Page } from "../lib/operations";
import { api, useClient } from "../lib/api";
import { ErrorBox, Loading, Modal } from "./ui";

type Status = "" | "issued" | "paid" | "void" | "overdue";
type Invoice = {
  public_id: string;
  number: string;
  status: "issued" | "paid" | "void";
  currency: string;
  amount: string;
  issued_on: string | null;
  due_on: string | null;
  paid_at: string | null;
  period_start: string | null;
  period_end: string | null;
  voided_at: string | null;
  plan_name: string | null;
  payment: string | null;
  payment_status: string | null;
  overdue: boolean;
};
const FILTERS: { value: Status; label: MessageKey }[] = [
  { value: "", label: "invoices.filterAll" },
  { value: "issued", label: "invoices.statusIssued" },
  { value: "overdue", label: "invoices.statusOverdue" },
  { value: "paid", label: "invoices.statusPaid" },
  { value: "void", label: "invoices.statusVoid" },
];
const PER_PAGE = 10;

/** The pill shown for an invoice: overdue is an issued invoice past its due date. */
function pill(inv: Invoice): { label: MessageKey; className: string } {
  if (inv.status === "void")
    return { label: "invoices.statusVoid", className: "neutral-pill" };
  if (inv.status === "paid")
    return { label: "invoices.statusPaid", className: "status-pill" };
  if (inv.overdue)
    return {
      label: "invoices.statusOverdue",
      className: "neutral-pill invoice-pill-overdue",
    };
  return {
    label: "invoices.statusIssued",
    className: "neutral-pill invoice-pill-issued",
  };
}
/** Date part of a server date or timestamp ("2026-12-01" / "2026-12-01 10:00:00"). */
const day = (value: string | null) => (value ? value.slice(0, 10) : "—");
const money = (currency: string, amount: string) =>
  `${currency} ${Number(amount).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
const fileName = (inv: Invoice) =>
  `invoice-${inv.number.replace(/[^\w.-]+/g, "-")}.html`;
/** The printable invoice (text/html) through the API helper: it needs the tenant header. */
const documentHtml = async (inv: Invoice) =>
  (
    await apiBlob(`billing/invoices/${inv.public_id}/document`, "text/html")
  ).text();
const saveHtml = (inv: Invoice, html: string) =>
  saveBlob(new Blob([html], { type: "text/html;charset=utf-8" }), fileName(inv));

/** Subscription page → Invoices: the platform's invoices for this business, read only. */
export function InvoicesPanel() {
  const { t } = useI18n();
  const { business } = useWorkspace();
  const [status, setStatus] = useState<Status>("");
  const [page, setPage] = useState(1);
  const [viewing, setViewing] = useState<Invoice | null>(null);
  const [downloading, setDownloading] = useState("");
  const [error, setError] = useState<unknown>();
  const allowed =
    business.permissions.includes("subscriptions.view") ||
    business.permissions.includes("subscriptions.manage");
  const list = useQuery({
    queryKey: ["billing-invoices", business.tenant.public_id, status, page],
    queryFn: () =>
      api<Page<Invoice>>(
        `billing/invoices?${query({ status, page, per_page: PER_PAGE })}`,
      ),
    placeholderData: keepPreviousData,
    enabled: allowed,
  });
  if (!allowed) return null;
  async function download(inv: Invoice) {
    setDownloading(inv.public_id);
    setError(undefined);
    try {
      saveHtml(inv, await documentHtml(inv));
    } catch (e) {
      setError(e);
    } finally {
      setDownloading("");
    }
  }
  const rows = list.data?.data ?? [];
  return (
    <section className="panel mt" aria-labelledby="invoices-title">
      <div className="section-heading">
        <div>
          <h2 id="invoices-title">{t("invoices.title")}</h2>
          <p className="muted">{t("invoices.subtitle")}</p>
        </div>
        <label className="invoice-filter">
          {t("invoices.filterLabel")}
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as Status);
              setPage(1);
            }}
          >
            {FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {t(f.label)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <ErrorBox error={list.error ?? error} />
      {list.isPending ? (
        <Loading />
      ) : !rows.length ? (
        <div className="empty">
          <FileText size={28} />
          <h3>
            {status ? t("invoices.noneFiltered") : t("invoices.noneTitle")}
          </h3>
          {!status && <p>{t("invoices.noneBody")}</p>}
        </div>
      ) : (
        <>
          <div className="responsive-table">
            <table className="invoice-table">
              <thead>
                <tr>
                  <th>{t("invoices.colNumber")}</th>
                  <th>{t("invoices.colPlan")}</th>
                  <th>{t("invoices.colPeriod")}</th>
                  <th className="num">{t("invoices.colAmount")}</th>
                  <th>{t("invoices.colStatus")}</th>
                  <th>{t("invoices.colIssued")}</th>
                  <th>{t("invoices.colDue")}</th>
                  <th>{t("invoices.colPaid")}</th>
                  <th>
                    <span className="sr-only">{t("invoices.colActions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((inv) => {
                  const p = pill(inv);
                  return (
                    <tr key={inv.public_id}>
                      <td>
                        <bdi dir="ltr">{inv.number}</bdi>
                      </td>
                      <td>{inv.plan_name ?? "—"}</td>
                      <td>
                        <bdi dir="ltr">
                          {inv.period_start || inv.period_end
                            ? `${day(inv.period_start)} – ${day(inv.period_end)}`
                            : "—"}
                        </bdi>
                      </td>
                      <td className="num">
                        <bdi dir="ltr">{money(inv.currency, inv.amount)}</bdi>
                      </td>
                      <td>
                        <span className={p.className}>{t(p.label)}</span>
                        {inv.status === "issued" &&
                          inv.payment_status === "pending_review" && (
                            <small className="table-subtext">
                              {t("invoices.proofInReview")}
                            </small>
                          )}
                      </td>
                      <td>
                        <bdi dir="ltr">{day(inv.issued_on)}</bdi>
                      </td>
                      <td>
                        <bdi dir="ltr">{day(inv.due_on)}</bdi>
                      </td>
                      <td>
                        <bdi dir="ltr">{day(inv.paid_at)}</bdi>
                      </td>
                      <td>
                        <div className="table-actions invoice-actions">
                          <button
                            type="button"
                            className="text-button"
                            aria-label={t("invoices.viewAria", {
                              number: inv.number,
                            })}
                            onClick={() => setViewing(inv)}
                          >
                            <Eye size={15} />
                            {t("invoices.view")}
                          </button>
                          <button
                            type="button"
                            className="text-button"
                            disabled={downloading === inv.public_id}
                            aria-label={t("invoices.downloadAria", {
                              number: inv.number,
                            })}
                            onClick={() => void download(inv)}
                          >
                            <Download size={15} />
                            {t("invoices.download")}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {list.data && list.data.last_page > 1 && (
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
          )}
        </>
      )}
      <Modal
        open={!!viewing}
        onOpenChange={(open) => {
          if (!open) setViewing(null);
        }}
        wide
        title={
          viewing
            ? t("invoices.viewTitle", { number: viewing.number })
            : t("invoices.title")
        }
        description={t("invoices.viewDesc")}
      >
        {viewing && <InvoiceDocument key={viewing.public_id} invoice={viewing} />}
      </Modal>
    </section>
  );
}

/**
 * The server's printable invoice in a sandboxed frame: no scripts run in it. Same origin is
 * kept only so this page can call print() on the frame (allow-modals lets the dialog open).
 */
function InvoiceDocument({ invoice }: { invoice: Invoice }) {
  const { t } = useI18n();
  const notify = useClient((s) => s.notify);
  const frame = useRef<HTMLIFrameElement>(null);
  const [error, setError] = useState<unknown>();
  const doc = useQuery({
    queryKey: ["billing-invoice-document", invoice.public_id],
    queryFn: () => documentHtml(invoice),
    staleTime: 0,
    gcTime: 60_000,
  });
  function print() {
    setError(undefined);
    try {
      const win = frame.current?.contentWindow;
      if (!win) throw new Error(t("print.unavailable"));
      win.focus();
      win.print();
    } catch (e) {
      setError(e);
    }
  }
  if (doc.isPending) return <Loading />;
  if (doc.error) return <ErrorBox error={doc.error} />;
  return (
    <>
      <ErrorBox error={error} />
      <iframe
        ref={frame}
        className="invoice-frame"
        title={t("invoices.frameTitle", { number: invoice.number })}
        sandbox="allow-same-origin allow-modals"
        srcDoc={doc.data}
      />
      <div className="row mt invoice-document-actions">
        <button type="button" className="button" onClick={print}>
          <Printer size={16} />
          {t("invoices.print")}
        </button>
        <button
          type="button"
          className="button secondary"
          onClick={() => {
            saveHtml(invoice, doc.data ?? "");
            notify(t("invoices.downloaded", { number: invoice.number }));
          }}
        >
          <Download size={16} />
          {t("invoices.download")}
        </button>
      </div>
    </>
  );
}
