import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { CalendarClock, CalendarPlus, Trash2 } from "lucide-react";
import { useOperations } from "../hooks/useOperations";
import { useWorkspace } from "../App";
import { json, useClient } from "../lib/api";
import { attemptKey, ops, query } from "../lib/operations";
import type { OpsSetup, Page, Product } from "../lib/operations";
import { formatted, scaled } from "../lib/decimal";
import { qty } from "../lib/purchasing";
import {
  dateText,
  daysLeftText,
  expiryKeys,
  listExpiry,
  shortDate,
  statusText,
} from "../lib/expiry";
import type { ExpiryRow, ExpiryStatus } from "../lib/expiry";
import { ErrorBox, Loading, Modal, PageTitle } from "../components/ui";
import { ModuleOff } from "../components/ModuleOff";
import { AdjustmentForm } from "./Catalog";
import { useI18n } from "../i18n/core";

type Tab = "expired" | "expiring" | "all";
const TABS: Tab[] = ["expired", "expiring", "all"];
const statusClass: Record<ExpiryStatus, string> = {
  expired: "po-status-cancelled",
  expiring: "po-status-ordered",
  ok: "po-status-received",
};
const canRead = (perms: string[]) =>
  perms.includes("inventory.view") || perms.includes("products.view");

function useDebounced(value: string, ms = 250) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value.trim()), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

export function ExpiryPage() {
  const { t } = useI18n();
  const o = useOperations();
  const title = (
    <PageTitle
      eyebrow={t("expiry.eyebrow")}
      title={t("expiry.title")}
      description={t("expiry.description")}
    />
  );
  if (o.setup.error) return <ErrorBox error={o.setup.error} />;
  if (o.setup.isPending || !o.setup.data) return <Loading />;
  if (!o.setup.data.modules.inventory)
    return (
      <>
        {title}
        <ModuleOff name="Inventory" note="Expiry dates are part of Inventory." />
      </>
    );
  if (!o.setup.data.branches.some((b) => canRead(b.permissions)))
    return (
      <>
        {title}
        <div className="alert" role="status">
          {t("expiry.noAccess")}
        </div>
      </>
    );
  return (
    <>
      {title}
      <ExpiryList setup={o.setup.data} />
    </>
  );
}

function ExpiryList({ setup }: { setup: OpsSetup }) {
  const { t, locale } = useI18n();
  const { business } = useWorkspace();
  const client = useQueryClient();
  const notify = useClient((s) => s.notify);
  const tenant = business.tenant.public_id;
  const currency = business.tenant.currency;
  const [params, setParams] = useSearchParams();
  const readable = setup.branches.filter((b) => canRead(b.permissions));
  const wantedBranch = params.get("branch") ?? "";
  const branch = readable.some((b) => b.public_id === wantedBranch)
    ? wantedBranch
    : readable.some((b) => b.public_id === setup.shift?.branch)
      ? setup.shift!.branch
      : (readable[0]?.public_id ?? "");
  const permissions =
    setup.branches.find((b) => b.public_id === branch)?.permissions ?? [];
  const canAdjust = permissions.includes("inventory.adjust");
  const warehouses = setup.warehouses.filter((w) => w.branch === branch);
  const wantedWarehouse = params.get("warehouse") ?? "";
  const warehouse = warehouses.some((w) => w.public_id === wantedWarehouse)
    ? wantedWarehouse
    : "";
  const tab: Tab = TABS.find((s) => s === params.get("status")) ?? "expired";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const set = (patch: Record<string, string>) => {
    const next = { branch, warehouse, status: tab, page: "1", ...patch };
    setParams(
      Object.fromEntries(
        Object.entries(next).filter(
          ([k, v]) => v && !(k === "page" && v === "1"),
        ),
      ),
      { replace: true },
    );
  };
  const [writeOff, setWriteOff] = useState<ExpiryRow | null>(null);
  const [recording, setRecording] = useState(false);
  const list = useQuery({
    queryKey: [expiryKeys.list, tenant, branch, warehouse, tab, page],
    queryFn: ({ signal }) =>
      listExpiry(
        { branch, warehouse: warehouse || undefined, status: tab, page },
        signal,
      ),
    enabled: !!branch,
    placeholderData: (previous) => previous,
  });
  const summary = list.data?.summary;
  const warningDays =
    summary?.warning_days ??
    setup.inventory_settings?.expiry_warning_days ??
    30;
  const refresh = () => {
    void client.invalidateQueries({ queryKey: [expiryKeys.list] });
    void client.invalidateQueries({ queryKey: [expiryKeys.alerts] });
    void client.invalidateQueries({ queryKey: ["products"] });
    void client.invalidateQueries({ queryKey: ["pos-products"] });
  };
  const rows = list.data?.data ?? [];
  const showStockroom = !warehouse && warehouses.length > 1;
  return (
    <>
      <div className="purchase-filters">
        {readable.length > 1 && (
          <label>
            {t("common.branch")}
            <select
              value={branch}
              onChange={(e) => set({ branch: e.target.value, warehouse: "" })}
            >
              {readable.map((b) => (
                <option key={b.public_id} value={b.public_id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {t("common.stockroom")}
          <select
            value={warehouse}
            onChange={(e) => set({ warehouse: e.target.value })}
          >
            <option value="">{t("expiry.allStockrooms")}</option>
            {warehouses.map((w) => (
              <option key={w.public_id} value={w.public_id}>
                {w.name}
              </option>
            ))}
          </select>
        </label>
        {canAdjust && (
          <button
            type="button"
            className="button secondary"
            onClick={() => setRecording(true)}
          >
            <CalendarPlus size={16} />
            {t("expiry.record")}
          </button>
        )}
      </div>
      <p className="muted small-print">
        <CalendarClock size={14} className="inline-icon" />{" "}
        {t("expiry.warningWindow", { days: warningDays })}{" "}
        {business.permissions.includes("settings.manage") && (
          <Link to="/settings">{t("expiry.changeWindow")}</Link>
        )}
      </p>
      <div className="tabs" role="tablist" aria-label={t("expiry.title")}>
        {TABS.map((key) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            className={tab === key ? "active" : ""}
            onClick={() => set({ status: key })}
          >
            {key === "expired"
              ? t("expiry.tabExpired", { count: summary?.expired ?? "…" })
              : key === "expiring"
                ? t("expiry.tabExpiring", { count: summary?.expiring ?? "…" })
                : t("expiry.tabAll")}
          </button>
        ))}
      </div>
      <ErrorBox error={list.error} />
      <section className="panel">
        {list.isPending ? (
          <Loading message={t("expiry.loading")} />
        ) : !rows.length ? (
          <div className="empty">
            <CalendarClock size={30} />
            <h3>
              {tab === "expired"
                ? t("expiry.emptyExpired")
                : tab === "expiring"
                  ? t("expiry.emptyExpiring", { days: warningDays })
                  : t("expiry.emptyAll")}
            </h3>
            <p>{t("expiry.emptyHelp")}</p>
          </div>
        ) : (
          <>
            <div className="responsive-table">
              <table className="khata-table">
                <thead>
                  <tr>
                    <th>{t("expiry.product")}</th>
                    {showStockroom && <th>{t("expiry.stockroom")}</th>}
                    <th>{t("expiry.date")}</th>
                    <th>{t("expiry.daysLeft")}</th>
                    <th className="num">{t("expiry.remaining")}</th>
                    <th className="num">{t("expiry.value")}</th>
                    <th>{t("expiry.status")}</th>
                    {canAdjust && (
                      <th>
                        <span className="sr-only">{t("expiry.actions")}</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.lot}>
                      <td className="wrap">
                        <bdi>{r.product.name}</bdi>
                        <small>
                          <bdi>{r.product.sku}</bdi>
                        </small>
                      </td>
                      {showStockroom && <td>{r.warehouse.name}</td>}
                      <td>{dateText(r.expiry_date, locale)}</td>
                      <td>{daysLeftText(t, r.days_left)}</td>
                      <td className="num">
                        <bdi>
                          {qty(r.remaining_quantity)} {r.product.unit}
                        </bdi>
                      </td>
                      <td className="num">
                        {r.value === null ? (
                          <span className="muted">{t("expiry.restricted")}</span>
                        ) : (
                          <bdi dir="ltr">
                            {currency} {r.value}
                          </bdi>
                        )}
                      </td>
                      <td>
                        <span className={`po-status ${statusClass[r.status]}`}>
                          {statusText(t, r.status)}
                        </span>
                      </td>
                      {canAdjust && (
                        <td>
                          {r.status !== "ok" && (
                            <button
                              type="button"
                              className="text-button"
                              onClick={() => setWriteOff(r)}
                            >
                              <Trash2 size={15} />
                              {t("expiry.writeOff")}
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {list.data && list.data.last_page > 1 && (
              <div className="pagination">
                <button
                  className="button secondary"
                  disabled={page <= 1 || list.isFetching}
                  onClick={() => set({ page: String(page - 1) })}
                >
                  {t("common.previous")}
                </button>
                <span>
                  {t("common.pageOf", { page, total: list.data.last_page })}
                </span>
                <button
                  className="button secondary"
                  disabled={page >= list.data.last_page || list.isFetching}
                  onClick={() => set({ page: String(page + 1) })}
                >
                  {t("common.next")}
                </button>
              </div>
            )}
            <p className="muted small-print">{t("expiry.fefoNote")}</p>
          </>
        )}
      </section>
      <Modal
        open={!!writeOff}
        onOpenChange={(v) => {
          if (!v) setWriteOff(null);
        }}
        title={t("expiry.writeOffTitle", { name: writeOff?.product.name ?? "" })}
        description={t("expiry.writeOffDesc")}
      >
        {writeOff && (
          <WriteOff
            key={writeOff.lot}
            row={writeOff}
            branch={branch}
            onSaved={() => {
              setWriteOff(null);
              refresh();
              notify(t("expiry.writtenOff"));
            }}
          />
        )}
      </Modal>
      <Modal
        open={recording}
        onOpenChange={setRecording}
        title={t("expiry.recordTitle")}
        description={t("expiry.recordDesc")}
      >
        {recording && (
          <RecordExpiry
            branch={branch}
            warehouses={warehouses}
            initialWarehouse={warehouse || warehouses[0]?.public_id || ""}
            onSaved={() => {
              setRecording(false);
              refresh();
              notify(t("expiry.saved"));
            }}
          />
        )}
      </Modal>
    </>
  );
}

/** Opens the existing expiry adjustment, prefilled with the lot's remaining quantity. */
function WriteOff({
  row,
  branch,
  onSaved,
}: {
  row: ExpiryRow;
  branch: string;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const tenant = useClient((s) => s.tenant);
  const product = useQuery({
    queryKey: [
      "expiry-writeoff-product",
      tenant,
      branch,
      row.warehouse.public_id,
      row.product.public_id,
    ],
    queryFn: async ({ signal }) => {
      const rows = await ops<Page<Product>>(
        "products?" +
          query({
            branch,
            warehouse: row.warehouse.public_id,
            q: row.product.sku,
            per_page: 20,
          }),
        { signal },
      );
      const found = rows.data.find(
        (p) => p.public_id === row.product.public_id,
      );
      if (!found) throw new Error(t("expiry.pickProduct"));
      return found;
    },
    staleTime: 0,
  });
  if (product.error) return <ErrorBox error={product.error} />;
  if (!product.data) return <Loading />;
  return (
    <AdjustmentForm
      product={product.data}
      branch={branch}
      warehouse={row.warehouse.public_id}
      onSaved={onSaved}
      initial={{
        type: "expiry",
        quantity: qty(row.remaining_quantity),
        reason: t("expiry.writeOffReason", {
          date: shortDate(row.expiry_date),
        }),
      }}
    />
  );
}

/** Manual expiry lot for stock already on the shelf (no stock change). */
function RecordExpiry({
  branch,
  warehouses,
  initialWarehouse,
  onSaved,
}: {
  branch: string;
  warehouses: { public_id: string; name: string }[];
  initialWarehouse: string;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const tenant = useClient((s) => s.tenant);
  const [warehouse, setWarehouse] = useState(initialWarehouse);
  const [search, setSearch] = useState("");
  const term = useDebounced(search);
  const [product, setProduct] = useState<Product | null>(null);
  const [quantity, setQuantity] = useState("");
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const results = useQuery({
    queryKey: ["expiry-products", tenant, branch, warehouse, term],
    queryFn: ({ signal }) =>
      ops<Page<Product>>(
        "products?" + query({ branch, warehouse, q: term, per_page: 20 }),
        { signal },
      ),
    enabled: !!term && !!warehouse && !product,
  });
  const choose = (p: Product) => {
    setProduct(p);
    setSearch("");
    const onShelf = scaled(p.stock_quantity, 3);
    setQuantity(onShelf > 0n ? qty(p.stock_quantity) : "");
  };
  async function submit() {
    if (busy) return;
    setError(undefined);
    try {
      if (!product) throw new Error(t("expiry.pickProduct"));
      let amount: bigint;
      try {
        amount = scaled(quantity.trim(), 3);
      } catch {
        throw new Error(t("expiry.badQuantity"));
      }
      if (amount <= 0n) throw new Error(t("expiry.badQuantity"));
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(t("expiry.pickDate"));
      const body = {
        branch,
        warehouse,
        product: product.public_id,
        quantity: formatted(amount, 3),
        expiry_date: date,
        ...(note.trim() ? { note: note.trim() } : {}),
      };
      setBusy(true);
      await ops(
        "expiry-lots",
        json("POST", { ...body, idempotency_key: attemptKey(attempt, body) }),
      );
      attempt.current = null;
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  const shown = (results.data?.data ?? []).filter((p) => p.track_stock);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <ErrorBox error={error} />
      {warehouses.length > 1 && (
        <label>
          {t("expiry.stockroom")}
          <select
            value={warehouse}
            onChange={(e) => {
              setWarehouse(e.target.value);
              setProduct(null);
            }}
          >
            {warehouses.map((w) => (
              <option key={w.public_id} value={w.public_id}>
                {w.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {product ? (
        <div className="selected-product">
          <span>
            <strong>{t("expiry.selected", { name: product.name })}</strong>
            <small className="muted">
              {t("expiry.onShelf", {
                quantity: qty(product.stock_quantity),
                unit: product.unit,
              })}
            </small>
          </span>
          <button
            type="button"
            className="text-button"
            onClick={() => setProduct(null)}
          >
            {t("expiry.change")}
          </button>
        </div>
      ) : (
        <div className="product-picker">
          <label>
            {t("expiry.product")}
            <input
              type="search"
              autoFocus
              placeholder={t("expiry.searchProduct")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <ErrorBox error={results.error} />
          {!!term && results.data && (
            <ul className="picker-results" aria-label={t("expiry.product")}>
              {!shown.length && (
                <li className="muted">{t("barcodes.noMatch", { term })}</li>
              )}
              {shown.map((p) => (
                <li key={p.public_id}>
                  <button type="button" onClick={() => choose(p)}>
                    <span>
                      <bdi>{p.name}</bdi>
                      <small>
                        <bdi>{p.sku}</bdi> ·{" "}
                        {t("expiry.onShelf", {
                          quantity: qty(p.stock_quantity),
                          unit: p.unit,
                        })}
                      </small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {product && product.track_expiry === false && (
        <p className="muted small-print">{t("expiry.trackTip")}</p>
      )}
      <div className="form-grid">
        <label>
          {t("expiry.quantity")}
          <input
            required
            inputMode="decimal"
            value={quantity}
            // Prefilled with the on-shelf quantity; select it so typing replaces, not appends.
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setQuantity(e.target.value)}
          />
        </label>
        <label>
          {t("expiry.date")}
          <input
            required
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <label className="span-two">
          {t("expiry.note")}
          <input
            maxLength={255}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
      </div>
      <button className="button full mt" disabled={busy || !product}>
        {busy ? t("expiry.saving") : t("expiry.save")}
      </button>
    </form>
  );
}
