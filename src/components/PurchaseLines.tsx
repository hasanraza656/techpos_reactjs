import { Fragment, useEffect, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useClient } from "../lib/api";
import { ops, query } from "../lib/operations";
import type { Page, Product, SerialTracking } from "../lib/operations";
import { formatted } from "../lib/decimal";
import { scaledOr0 } from "../lib/ledger";
import { draftLineTotal, qty, withSerialQuantity } from "../lib/purchasing";
import type { DraftLine, Supplier } from "../lib/purchasing";
import { ErrorBox } from "./ui";
import { useI18n } from "../i18n/core";
import { SerialEntry } from "./SerialInput";


function useDebounced(value: string, ms = 250) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value.trim()), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

export type SupplierChoice = {
  public_id: string;
  name: string;
  phone?: string | null;
};

/** Search-and-pick a supplier; the current choice stays listed even when filtered out. */
export function SupplierPicker({
  value,
  onChange,
  disabled = false,
  anyLabel,
}: {
  value: SupplierChoice | null;
  onChange: (v: SupplierChoice | null) => void;
  disabled?: boolean;
  /** List-filter mode: a plain select whose empty option means "any supplier". */
  anyLabel?: string;
}) {
  const tenant = useClient((s) => s.tenant);
  const [search, setSearch] = useState("");
  const term = useDebounced(search);
  const list = useQuery({
    queryKey: ["suppliers", tenant, term, 1],
    queryFn: ({ signal }) =>
      ops<Page<Supplier>>("suppliers?" + query({ q: term, page: 1 }), {
        signal,
      }),
    enabled: !disabled,
  });
  const options = list.data?.data ?? [];
  const shown =
    value && !options.some((s) => s.public_id === value.public_id)
      ? [value, ...options]
      : options;
  const pick = (id: string) => {
    const s = shown.find((x) => x.public_id === id);
    onChange(s ? { public_id: s.public_id, name: s.name } : null);
  };
  if (anyLabel !== undefined)
    return (
      <label>
        Supplier
        <select value={value?.public_id ?? ""} onChange={(e) => pick(e.target.value)}>
          <option value="">{anyLabel}</option>
          {shown.map((s) => (
            <option key={s.public_id} value={s.public_id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
    );
  if (disabled)
    return (
      <label>
        Supplier
        <input value={value?.name ?? ""} disabled readOnly />
      </label>
    );
  return (
    <fieldset className="picker-field">
      <legend>Supplier</legend>
      <input
        type="search"
        aria-label="Search suppliers"
        placeholder="Search by name or phone"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <select
        aria-label="Supplier"
        required
        value={value?.public_id ?? ""}
        onChange={(e) => pick(e.target.value)}
      >
        <option value="">
          {list.isPending
            ? "Loading suppliers…"
            : shown.length
              ? "Choose a supplier"
              : "No suppliers found"}
        </option>
        {shown.map((s) => (
          <option key={s.public_id} value={s.public_id}>
            {s.name}
            {s.phone ? ` · ${s.phone}` : ""}
          </option>
        ))}
      </select>
      <ErrorBox error={list.error} />
    </fieldset>
  );
}

/** Product search (existing products endpoint) that adds a line when a result is picked. */
function ProductPicker({
  branch,
  warehouse,
  onPick,
}: {
  branch: string;
  warehouse: string;
  onPick: (p: Product) => void;
}) {
  const tenant = useClient((s) => s.tenant);
  const [search, setSearch] = useState("");
  const term = useDebounced(search);
  const results = useQuery({
    queryKey: ["purchase-products", tenant, branch, warehouse, term],
    queryFn: ({ signal }) =>
      ops<Page<Product>>(
        "products?" + query({ branch, warehouse, q: term, per_page: 20 }),
        { signal },
      ),
    enabled: !!term && !!branch && !!warehouse,
  });
  return (
    <div className="product-picker">
      <label>
        Add a product
        <input
          type="search"
          placeholder={
            branch && warehouse
              ? "Search name, SKU or barcode"
              : "Choose a branch and stockroom first"
          }
          disabled={!branch || !warehouse}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      <ErrorBox error={results.error} />
      {!!term && results.data && (
        <ul className="picker-results" aria-label="Matching products">
          {!results.data.data.length && (
            <li className="muted">No products match “{term}”.</li>
          )}
          {results.data.data.map((p) => (
            <li key={p.public_id}>
              <button
                type="button"
                onClick={() => {
                  onPick(p);
                  setSearch("");
                }}
              >
                <Plus size={15} />
                <span>
                  {p.name}
                  <small>
                    {p.sku} · in stock {qty(p.stock_quantity)} {p.unit}
                  </small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Editable product lines for a purchase order or goods receipt. */
export function LinesEditor({
  lines,
  setLines,
  supplier,
  branch,
  warehouse,
  currency,
  receiving = false,
  expiry = false,
  serialMode,
}: {
  lines: DraftLine[];
  setLines: Dispatch<SetStateAction<DraftLine[]>>;
  supplier: string;
  branch: string;
  warehouse: string;
  currency: string;
  /** Goods receipt: shows ordered/remaining against the purchase order. */
  receiving?: boolean;
  /** Goods receipt: an expiry date per line (recommended for expiry-tracked products). */
  expiry?: boolean;
  /** Goods receipt: tracking mode of a line's product; serial lines get a serial entry box. */
  serialMode?: (l: DraftLine) => SerialTracking | undefined;
}) {
  const { t } = useI18n();
  const [notice, setNotice] = useState("");
  const update = (key: string, patch: Partial<DraftLine>) =>
    setLines((current) =>
      current.map((l) => (l.key === key ? { ...l, ...patch } : l)),
    );
  async function add(p: Product) {
    // The server accepts each product once per order/receipt: point to the existing line.
    if (lines.some((l) => l.product.public_id === p.public_id)) {
      setNotice(
        `${p.name} is already on the list — change the quantity on that line.`,
      );
      return;
    }
    setNotice("");
    const key = crypto.randomUUID();
    setLines((current) => [
      ...current,
      {
        key,
        product: {
          public_id: p.public_id,
          name: p.name,
          sku: p.sku,
          type: p.type,
          unit: p.unit,
          track_expiry: p.track_expiry,
          serial_tracking: p.serial_tracking ?? "none",
        },
        quantity: p.type === "standard" ? "1" : "",
        ...(serialMode && (p.serial_tracking === "serial" || p.serial_tracking === "imei")
          ? { serials: [] }
          : {}),
        unit_cost: p.cost_price ?? "",
      },
    ]);
    if (!supplier) return;
    // Convenience only: a failed lookup just leaves the cost for the user to type.
    try {
      const r = await ops<{
        last_unit_cost: string | null;
        last_received_at: string | null;
      }>(
        `suppliers/${supplier}/product-costs?` +
          query({ product: p.public_id }),
      );
      if (r.last_unit_cost === null) return;
      setLines((current) =>
        current.map((l) =>
          l.key !== key
            ? l
            : {
                ...l,
                last_cost: {
                  unit_cost: r.last_unit_cost!,
                  at: r.last_received_at,
                },
                // Prefer the supplier's last price unless the user already typed one.
                unit_cost:
                  l.unit_cost === (p.cost_price ?? "")
                    ? r.last_unit_cost!
                    : l.unit_cost,
              },
        ),
      );
    } catch {
      /* optional hint */
    }
  }
  const modeOf = (l: DraftLine) => serialMode?.(l);
  const serialOn = (l: DraftLine) =>
    modeOf(l) === "serial" || modeOf(l) === "imei";
  const effective = (l: DraftLine) => withSerialQuantity(l, modeOf(l));
  const total = lines.reduce(
    (sum, l) => sum + (draftLineTotal(effective(l)) ?? 0n),
    0n,
  );
  const incomplete = lines.some((l) => draftLineTotal(effective(l)) === null);
  const columns = 5 + (receiving ? 1 : 0) + (expiry ? 1 : 0);
  return (
    <section className="purchase-lines" aria-label="Products">
      <ProductPicker branch={branch} warehouse={warehouse} onPick={add} />
      {notice && (
        <div className="alert warn compact" role="status">
          {notice}
        </div>
      )}
      {!lines.length ? (
        <p className="empty compact-empty">No products added yet.</p>
      ) : (
        <div className="responsive-table">
          <table className="khata-table lines-table">
            <thead>
              <tr>
                <th>Product</th>
                {receiving && <th className="num">Ordered / remaining</th>}
                <th>Quantity</th>
                <th>Unit cost</th>
                {expiry && <th>{t("grn.expiry")}</th>}
                <th className="num">Line total</th>
                <th>
                  <span className="sr-only">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const serial = serialOn(l);
                const lt = draftLineTotal(effective(l));
                const remaining =
                  l.ordered !== undefined
                    ? scaledOr0(l.ordered, 3) - scaledOr0(l.received, 3)
                    : null;
                const over =
                  remaining !== null &&
                  scaledOr0(l.quantity.trim(), 3) > remaining;
                return (
                  <Fragment key={l.key}>
                  <tr className={serial ? "has-serials" : undefined}>
                    <td className="wrap">
                      {l.product.name}
                      <small>
                        {l.product.sku}
                        {l.last_cost &&
                          ` · last paid ${l.last_cost.unit_cost}${l.last_cost.at ? ` (${l.last_cost.at.slice(0, 10)})` : ""}`}
                      </small>
                    </td>
                    {receiving && (
                      <td className="num">
                        {l.ordered === undefined ? (
                          <small>Not on order</small>
                        ) : (
                          <>
                            {qty(l.ordered)} /{" "}
                            {qty(remaining! > 0n ? remaining! : 0n)}
                          </>
                        )}
                      </td>
                    )}
                    <td>
                      {serial ? (
                        <output
                          className="serial-qty"
                          aria-label={`Quantity of ${l.product.name}`}
                        >
                          {l.serials?.length ?? 0}
                        </output>
                      ) : (
                        <input
                          className="cell-input"
                          inputMode="decimal"
                          aria-label={`Quantity of ${l.product.name}`}
                          value={l.quantity}
                          onChange={(e) =>
                            update(l.key, { quantity: e.target.value })
                          }
                        />
                      )}
                      {over && !serial && (
                        <small>More than ordered — allowed.</small>
                      )}
                    </td>
                    <td>
                      <input
                        className="cell-input"
                        inputMode="decimal"
                        aria-label={`Unit cost of ${l.product.name}`}
                        value={l.unit_cost}
                        onChange={(e) =>
                          update(l.key, { unit_cost: e.target.value })
                        }
                      />
                    </td>
                    {expiry && (
                      <td>
                        {l.product.track_expiry === false && !l.expiry_date ? (
                          <span className="muted">—</span>
                        ) : (
                          <label
                            className={`expiry-cell ${l.product.track_expiry ? "recommended" : ""}`}
                          >
                            <input
                              className="cell-input"
                              type="date"
                              aria-label={t("grn.expiryLabel", {
                                name: l.product.name,
                              })}
                              value={l.expiry_date ?? ""}
                              onChange={(e) =>
                                update(l.key, { expiry_date: e.target.value })
                              }
                            />
                            {l.product.track_expiry && !l.expiry_date && (
                              <small>{t("grn.expiryRecommended")}</small>
                            )}
                          </label>
                        )}
                      </td>
                    )}
                    <td className="num">{lt === null ? "—" : formatted(lt)}</td>
                    <td>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={`Remove ${l.product.name}`}
                        onClick={() =>
                          setLines((current) =>
                            current.filter((x) => x.key !== l.key),
                          )
                        }
                      >
                        <Trash2 size={16} />
                      </button>
                    </td>
                  </tr>
                  {serial && (
                    <tr className="serial-row">
                      <td colSpan={columns}>
                        <SerialEntry
                          mode={modeOf(l)}
                          value={l.serials ?? []}
                          label={t("grn.serialsFor", { name: l.product.name })}
                          expected={
                            remaining !== null && remaining > 0n
                              ? Number(remaining / 1000n)
                              : undefined
                          }
                          onChange={(next) => update(l.key, { serials: next })}
                        />
                      </td>
                    </tr>
                  )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {!!lines.length && (
        <p className="lines-total">
          Total {currency} {formatted(total)}
          {incomplete && <small> · fill in every quantity and cost</small>}
        </p>
      )}
    </section>
  );
}
