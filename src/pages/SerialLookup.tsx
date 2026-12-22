import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Printer, ReceiptText, Search, ShieldCheck } from "lucide-react";
import { useOperations } from "../hooks/useOperations";
import { useReceiptPaper } from "../hooks/useReceiptBranding";
import { useClient } from "../lib/api";
import { ops } from "../lib/operations";
import type { SaleDocument } from "../lib/operations";
import { entryTime } from "../lib/ledger";
import { printElement } from "../lib/printing";
import { lookupSerials, receiptDate } from "../lib/serials";
import type { SerialLookupRow, SerialStatus } from "../lib/serials";
import { Receipt } from "../components/Receipt";
import { ErrorBox, Loading, Modal, PageTitle } from "../components/ui";
import { useI18n } from "../i18n/core";
import type { MessageKey } from "../i18n/core";

const statusClass: Record<SerialStatus, string> = {
  in_stock: "po-status-received",
  sold: "po-status-ordered",
  written_off: "po-status-cancelled",
};
const KNOWN_SOURCES = ["goods_receipt", "sale", "sale_return", "adjustment"];

/**
 * Serial / IMEI lookup (warranty claims, "is this phone ours?"): where a unit is, who
 * bought it, its warranty and its full history. Needs sales.view or inventory.view.
 */
export function SerialLookupPage() {
  const { t } = useI18n();
  const o = useOperations();
  const tenant = useClient((s) => s.tenant);
  const [params, setParams] = useSearchParams();
  const q = (params.get("q") ?? "").trim();
  const [text, setText] = useState(q);
  const [short, setShort] = useState(false);
  const [receipt, setReceipt] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const perms = [
    ...o.business.permissions,
    ...(o.setup.data?.branches.flatMap((b) => b.permissions) ?? []),
  ];
  const allowed = perms.includes("sales.view") || perms.includes("inventory.view");
  const canSeeSale = perms.includes("sales.view");
  const result = useQuery({
    queryKey: ["serial-lookup", tenant, q],
    queryFn: ({ signal }) => lookupSerials(q, signal),
    enabled: allowed && q.length >= 5,
    retry: false,
  });
  const title = (
    <PageTitle
      eyebrow={t("lookup.eyebrow")}
      title={t("lookup.title")}
      description={t("lookup.description")}
    />
  );
  if (o.setup.error) return <ErrorBox error={o.setup.error} />;
  if (o.setup.isPending) return <Loading />;
  if (!allowed)
    return (
      <>
        {title}
        <div className="alert" role="status">
          {t("lookup.noAccess")}
        </div>
      </>
    );
  return (
    <>
      {title}
      <form
        className="serial-lookup-form"
        onSubmit={(e) => {
          e.preventDefault();
          const value = text.trim();
          if (value.length < 5) {
            setShort(true);
            return;
          }
          setShort(false);
          setParams(value === q ? params : { q: value }, { replace: true });
          if (value === q) result.refetch();
          input.current?.select();
        }}
      >
        <label>
          {t("lookup.search")}
          <span className="serial-lookup-input">
            <Search size={18} />
            <input
              ref={input}
              autoFocus
              dir="ltr"
              autoComplete="off"
              enterKeyHint="search"
              maxLength={60}
              placeholder={t("lookup.placeholder")}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setShort(false);
              }}
            />
            <button className="button">{t("lookup.find")}</button>
          </span>
        </label>
        {short && (
          <p className="field-error" role="alert">
            {t("lookup.tooShort")}
          </p>
        )}
      </form>
      <ErrorBox error={result.error} />
      {q.length >= 5 &&
        (result.isPending ? (
          <Loading />
        ) : !result.data?.length ? (
          !result.error && (
            <div className="empty">{t("lookup.none", { q })}</div>
          )
        ) : (
          <>
            <p className="muted" role="status">
              {result.data.length === 1
                ? t("lookup.results.one")
                : t("lookup.results.other", { count: result.data.length })}
            </p>
            <div className="serial-results">
              {result.data.map((row) => (
                <SerialCard
                  key={row.public_id}
                  row={row}
                  timezone={o.business.tenant.timezone}
                  onReceipt={canSeeSale ? setReceipt : undefined}
                />
              ))}
            </div>
          </>
        ))}
      <Modal
        open={!!receipt}
        onOpenChange={(v) => {
          if (!v) setReceipt("");
        }}
        title={t("lookup.receiptTitle")}
        description={t("lookup.receiptDesc")}
      >
        {receipt && <SaleReceipt id={receipt} />}
      </Modal>
    </>
  );
}

function WarrantyBadge({ row }: { row: SerialLookupRow }) {
  const { t } = useI18n();
  const w = row.warranty;
  if (w.status === "none")
    return (
      <span className="po-status">
        {row.status !== "sold" && w.months
          ? t("lookup.warrantyUnsold", { months: w.months })
          : t("lookup.warrantyNone")}
      </span>
    );
  const days = w.days_left ?? 0;
  return (
    <span
      className={`po-status ${w.status === "active" ? "po-status-received" : "po-status-cancelled"}`}
    >
      <ShieldCheck size={14} />{" "}
      {w.status === "expired"
        ? t("lookup.warrantyExpired", { days: Math.abs(days) })
        : days === 0
          ? t("lookup.warrantyToday")
          : t("lookup.warrantyActive", { days })}
    </span>
  );
}

function SerialCard({
  row,
  timezone,
  onReceipt,
}: {
  row: SerialLookupRow;
  timezone: string;
  onReceipt?: (id: string) => void;
}) {
  const { t } = useI18n();
  const w = row.warranty;
  return (
    <article className="panel serial-card">
      <header className="serial-card-head">
        <div>
          <h2>
            <bdi>{row.product.name}</bdi>
          </h2>
          <small className="muted">
            <bdi>{row.product.sku}</bdi> ·{" "}
            {row.product.serial_tracking === "imei"
              ? t("serial.badgeImei")
              : t("serial.badgeSerial")}
          </small>
          <p className="serial-big">
            <bdi dir="ltr">{row.serial}</bdi>
          </p>
        </div>
        <div className="serial-card-badges">
          <span className={`po-status ${statusClass[row.status]}`}>
            {t(`lookup.status.${row.status}` as MessageKey)}
          </span>
          <WarrantyBadge row={row} />
        </div>
      </header>
      <dl className="serial-facts">
        {row.status === "in_stock" && row.warehouse && (
          <div>
            <dt>{t("lookup.status.in_stock")}</dt>
            <dd>{t("lookup.where", { warehouse: row.warehouse })}</dd>
          </div>
        )}
        {row.sale && (
          <>
            <div>
              <dt>{t("lookup.receipt")}</dt>
              <dd>
                <bdi dir="ltr">{row.sale.receipt_number}</bdi>
                <small>
                  {t("lookup.soldOn", {
                    date: entryTime(row.sale.finalized_at, timezone),
                  })}
                </small>
              </dd>
            </div>
            <div>
              <dt>{t("lookup.customer")}</dt>
              <dd>
                <bdi>{row.sale.customer ?? t("lookup.walkIn")}</bdi>
              </dd>
            </div>
            {row.sale.cashier && (
              <div>
                <dt>{t("lookup.cashier")}</dt>
                <dd>
                  <bdi>{row.sale.cashier}</bdi>
                </dd>
              </div>
            )}
          </>
        )}
        {(!!w.months || !!w.note) && (
          <div>
            <dt>
              <ShieldCheck size={14} className="inline-icon" />{" "}
              {w.months
                ? t("pos.warrantyMonths", { months: w.months })
                : t("pos.warrantyNote", { note: w.note ?? "" })}
            </dt>
            <dd>
              {w.ends_at
                ? t("lookup.warrantyTill", { date: receiptDate(w.ends_at) })
                : "—"}
              {!!w.months && w.note && (
                <small>
                  <bdi>{w.note}</bdi>
                </small>
              )}
            </dd>
          </div>
        )}
      </dl>
      {row.sale && onReceipt && (
        <button
          type="button"
          className="button secondary"
          onClick={() => onReceipt(row.sale!.public_id)}
        >
          <ReceiptText size={16} />
          {t("lookup.openReceipt")}
        </button>
      )}
      {!!row.events.length && (
        <details className="mt" open={row.events.length <= 4}>
          <summary>{t("lookup.history")}</summary>
          <ol className="timeline">
            {row.events.map((e, i) => (
              <li key={i}>
                <span />
                <strong>{t(`lookup.event.${e.type}` as MessageKey)}</strong>
                <small>
                  <bdi>{entryTime(e.at, timezone)}</bdi>
                  {e.source_type && (
                    <>
                      {" · "}
                      {KNOWN_SOURCES.includes(e.source_type)
                        ? t(`lookup.source.${e.source_type}` as MessageKey)
                        : e.source_type.replaceAll("_", " ")}
                      {e.reference && (
                        <>
                          {" "}
                          <bdi dir="ltr">{e.reference}</bdi>
                        </>
                      )}
                    </>
                  )}
                  {e.warehouse && (
                    <>
                      {" · "}
                      <bdi>{e.warehouse}</bdi>
                    </>
                  )}
                  {e.user && <> · {t("lookup.by", { name: e.user })}</>}
                </small>
                {e.note && (
                  <p className="muted" dir="auto">
                    {e.note}
                  </p>
                )}
              </li>
            ))}
          </ol>
        </details>
      )}
    </article>
  );
}

function SaleReceipt({ id }: { id: string }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const paper = useReceiptPaper();
  const [error, setError] = useState<unknown>();
  const sale = useQuery({
    queryKey: ["sale-document", id],
    queryFn: () => ops<SaleDocument>(`sales/${id}`),
  });
  if (sale.error) return <ErrorBox error={sale.error} />;
  if (!sale.data) return <Loading />;
  return (
    <>
      <ErrorBox error={error} />
      <Receipt ref={ref} sale={sale.data} />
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
        {t("lookup.print")}
      </button>
    </>
  );
}
