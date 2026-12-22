import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  Banknote,
  ChartNoAxesCombined,
  ReceiptText,
  TrendingUp,
} from "lucide-react";
import { useOperations } from "../hooks/useOperations";
import { ops, query } from "../lib/operations";
import { ErrorBox } from "./ui";
import { useI18n } from "../i18n/core";
type Summary = {
  sales_count: number;
  net_receipts: string;
  cash_refunds: string;
  gross_profit?: string;
  tax_net: string;
  currency: string;
  timezone: string;
};
export function TodayOverview() {
  const { t } = useI18n();
  const o = useOperations();
  const [chosen, setChosen] = useState("");
  const reportBranches =
    o.setup.data?.branches.filter((b) =>
      b.permissions.includes("reports.view"),
    ) ?? [];
  const reportingBranch =
    reportBranches.find((b) => b.public_id === chosen)?.public_id ??
    reportBranches[0]?.public_id ??
    "";
  const permitted = !!reportingBranch;
  const summary = useQuery({
    queryKey: ["overview-today", o.business.tenant.public_id, reportingBranch],
    queryFn: () =>
      ops<Summary>(`reports/summary?${query({ branch: reportingBranch })}`),
    enabled: o.ready && permitted,
  });
  if (!permitted) return null;
  const number = (value: string) =>
    new Intl.NumberFormat(
      o.business.tenant.locale === "ur-Latn"
        ? "en-PK"
        : o.business.tenant.locale,
      { minimumFractionDigits: 2, maximumFractionDigits: 2 },
    ).format(Number(value));
  return (
    <section className="today-overview" aria-label={t("today.aria")}>
      <header className="today-overview-heading">
        <div>
          <p className="eyebrow">{t("today.eyebrow")}</p>
          <h2>{t("today.title")}</h2>
          <small className="muted">
            {t("today.refundsNote", { timezone: o.business.tenant.timezone })}
          </small>
        </div>
        {o.setup.data && reportBranches.length > 1 && (
          <label>
            {t("today.reportingBranch")}
            <select
              value={reportingBranch}
              onChange={(e) => setChosen(e.target.value)}
            >
              {o.setup.data.branches
                .filter((b) => b.permissions.includes("reports.view"))
                .map((b) => (
                  <option key={b.public_id} value={b.public_id}>
                    {b.name}
                  </option>
                ))}
            </select>
          </label>
        )}
      </header>
      <ErrorBox error={summary.error} />
      {summary.error ? (
        <button className="text-button" onClick={() => void summary.refetch()}>
          {t("today.retry")}
        </button>
      ) : (
        <div className="today-metric-grid">
          {[
            {
              key: "net",
              title: t("today.netReceipts"),
              value: summary.data
                ? `${summary.data.currency} ${number(summary.data.net_receipts)}`
                : null,
              help: t("today.netReceiptsHelp"),
              Icon: Banknote,
            },
            {
              key: "sales",
              title: t("today.completedSales"),
              value: summary.data?.sales_count.toLocaleString() ?? null,
              help: t("today.completedSalesHelp"),
              Icon: ReceiptText,
            },
            {
              key: "profit",
              title:
                summary.data?.gross_profit !== undefined
                  ? t("today.grossProfit")
                  : t("today.taxTotal"),
              value: summary.data
                ? `${summary.data.currency} ${number(summary.data.gross_profit ?? summary.data.tax_net)}`
                : null,
              help:
                summary.data?.gross_profit !== undefined
                  ? t("today.grossProfitHelp")
                  : t("today.taxTotalHelp"),
              Icon: TrendingUp,
            },
            {
              key: "refunds",
              title: t("today.cashRefunds"),
              value: summary.data
                ? `${summary.data.currency} ${number(summary.data.cash_refunds)}`
                : null,
              help: t("today.cashRefundsHelp"),
              Icon: ChartNoAxesCombined,
            },
          ].map(({ key, title, value, help, Icon }) => (
            <article className="today-metric" key={key}>
              <div className="row between">
                <span>{title}</span>
                <Icon size={18} />
              </div>
              {value !== null ? (
                <strong>
                  <bdi>{value}</bdi>
                </strong>
              ) : (
                <span
                  className="metric-skeleton"
                  aria-label={t("today.loadingMetric")}
                />
              )}
              <small>{help}</small>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
