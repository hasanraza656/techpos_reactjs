import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { flushSync } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Plus, Printer, Sparkles, Tags, Trash2 } from "lucide-react";
import { useOperations } from "../hooks/useOperations";
import { json, useClient } from "../lib/api";
import { ops, query } from "../lib/operations";
import type { Page, Product } from "../lib/operations";
import { formatted, roundRatio, scaled } from "../lib/decimal";
import { businessToday } from "../lib/ledger";
import { unwrap } from "../lib/purchasing";
import type { GoodsReceipt } from "../lib/purchasing";
import { printElement } from "../lib/printing";
import { gramsOf, kgText, scaleBarcode, symbolFor } from "../lib/barcode";
import { shortDate } from "../lib/expiry";
import { BarcodeSvg } from "../components/BarcodeSvg";
import { ErrorBox, Loading, Modal, PageTitle } from "../components/ui";
import { tr, useI18n } from "../i18n/core";
import type { MessageKey } from "../i18n/core";

type LabelProduct = Pick<
  Product,
  | "public_id"
  | "name"
  | "alternate_name"
  | "sku"
  | "type"
  | "unit"
  | "selling_price"
  | "wholesale_price"
  | "barcodes"
> & { plu?: number | null };
type Row = {
  key: string;
  product: LabelProduct;
  /** Number of labels (whole number as typed). */
  copies: string;
  /** Weighted products: kg per pre-packed label; empty = shelf label with per-kg price. */
  weight: string;
};
type Template = "38x25" | "50x30" | "a4";
type Options = {
  template: Template;
  price: "retail" | "wholesale";
  shop: boolean;
  showPrice: boolean;
  digits: boolean;
  urdu: boolean;
};
type GenerateResult = {
  product: string;
  barcode: string | null;
  plu: number | null;
  status: "generated" | "skipped";
};
type LabelData = {
  key: string;
  name: string;
  urdu: boolean;
  code: string;
  price: string | null;
  /** Small line(s) for weighed items: weight × rate, packed date. */
  detail: string[];
};

/** Label sizes in mm; font sizes in pt. A4 sheets hold 3 × 8 labels of 70 × 37 mm. */
const TEMPLATES: Record<
  Template,
  { w: number; h: number; font: number; label: MessageKey }
> = {
  "38x25": { w: 38, h: 25, font: 6.5, label: "barcodes.template38" },
  "50x30": { w: 50, h: 30, font: 7.5, label: "barcodes.template50" },
  a4: { w: 70, h: 37, font: 9, label: "barcodes.templateA4" },
};
const PER_SHEET = 24;
const MAX_LABELS = 1000;
const MAX_ROWS = 500;
const PREVIEW_LIMIT = 24;
const OPTIONS_KEY = "techpos:label-options";
const defaults: Options = {
  template: "38x25",
  price: "retail",
  shop: true,
  showPrice: true,
  digits: true,
  urdu: false,
};
function readOptions(): Options {
  try {
    const saved = JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? "{}");
    const merged = { ...defaults, ...(saved as Partial<Options>) };
    return merged.template in TEMPLATES ? merged : defaults;
  } catch {
    return defaults;
  }
}
const pick = (p: LabelProduct): LabelProduct => ({
  public_id: p.public_id,
  name: p.name,
  alternate_name: p.alternate_name,
  sku: p.sku,
  type: p.type,
  unit: p.unit,
  selling_price: p.selling_price,
  wholesale_price: p.wholesale_price,
  barcodes: p.barcodes ?? [],
  plu: p.plu ?? null,
});
/** Add products to the list; non-weighted products already listed get more copies instead. */
function mergeRows(
  current: Row[],
  incoming: { product: LabelProduct; copies?: number }[],
) {
  const next = [...current];
  for (const { product, copies = 1 } of incoming) {
    if (product.type === "service") continue;
    const at =
      product.type === "weighted"
        ? -1
        : next.findIndex((r) => r.product.public_id === product.public_id);
    if (at >= 0) {
      const now = Number.parseInt(next[at].copies, 10) || 0;
      next[at] = { ...next[at], copies: String(Math.min(999, now + copies)) };
    } else if (next.length < MAX_ROWS)
      next.push({
        key: crypto.randomUUID(),
        product: pick(product),
        copies: String(Math.min(999, Math.max(1, copies))),
        weight: "",
      });
  }
  return next;
}
function withResult(p: LabelProduct, r: GenerateResult | undefined) {
  if (!r) return p;
  return {
    ...p,
    barcodes:
      r.barcode && !p.barcodes.some((b) => b.barcode === r.barcode)
        ? [...p.barcodes, { barcode: r.barcode, quantity: "1.000" }]
        : p.barcodes,
    plu: r.plu ?? p.plu ?? null,
  };
}
/** The code printed for a single unit: a barcode for quantity 1, else the first one. */
const primaryBarcode = (p: LabelProduct) =>
  (p.barcodes.find((b) => b.quantity === "1.000") ?? p.barcodes[0])?.barcode;
const copiesOf = (row: Row) => {
  const n = Number.parseInt(row.copies, 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 999) : 0;
};
const money = (currency: string, amount: string) => `${currency} ${amount}`;
const unitPrice = (p: LabelProduct, type: Options["price"]) =>
  type === "wholesale" && p.wholesale_price !== null
    ? p.wholesale_price
    : p.selling_price;

/** What one row prints, or the reason it can't print yet. */
function resolveRow(
  row: Row,
  options: Options,
  currency: string,
  packed: string,
): { problem: MessageKey } | { data: LabelData } {
  const p = row.product;
  const price = unitPrice(p, options.price);
  const urdu = options.urdu && !!p.alternate_name?.trim();
  const name = urdu ? p.alternate_name!.trim() : p.name;
  if (p.type === "weighted" && row.weight.trim()) {
    const grams = gramsOf(row.weight);
    if (grams === null) return { problem: "barcodes.badWeight" };
    if (!p.plu) return { problem: "barcodes.noPlu" };
    // weight (3 dp) × per-kg price (2 dp), rounded half-up to 2 dp — same as the cart.
    const total = formatted(
      roundRatio(BigInt(grams) * scaled(price), 1000n),
    );
    return {
      data: {
        key: row.key,
        name,
        urdu,
        code: scaleBarcode(p.plu, grams),
        price: options.showPrice ? money(currency, total) : null,
        detail: [
          `${kgText(grams)} kg${options.showPrice ? ` × ${price}` : ""}`,
          ...(packed
            ? [tr("barcodes.packedOn", { date: shortDate(packed) })]
            : []),
        ],
      },
    };
  }
  const code = primaryBarcode(p);
  if (!code) return { problem: "barcodes.noBarcode" };
  if (!symbolFor(code)) return { problem: "barcodes.unprintable" };
  return {
    data: {
      key: row.key,
      name,
      urdu,
      code,
      price: options.showPrice
        ? p.type === "weighted"
          ? tr("barcodes.perKg", { price: money(currency, price) })
          : money(currency, price)
        : null,
      detail: [],
    },
  };
}

/** One label at its real size; inline styles so the print frame needs no app CSS. */
function Label({
  data,
  template,
  shop,
  digits,
}: {
  data: LabelData;
  template: Template;
  shop: string | null;
  digits: boolean;
}) {
  const spec = TEMPLATES[template];
  const pt = (n: number) => `${(spec.font * n).toFixed(2)}pt`;
  const line: CSSProperties = {
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    maxWidth: "100%",
  };
  return (
    <div
      className="barcode-label"
      style={{
        boxSizing: "border-box",
        width: `${spec.w}mm`,
        height: `${spec.h}mm`,
        padding: template === "a4" ? "2mm 3mm" : "1mm 1.5mm",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        overflow: "hidden",
        background: "#fff",
        color: "#000",
        textAlign: "center",
        fontFamily: "system-ui, 'Segoe UI', Arial, sans-serif",
        lineHeight: 1.15,
      }}
    >
      {shop && (
        <div style={{ ...line, fontSize: pt(0.8), fontWeight: 700 }}>
          {shop}
        </div>
      )}
      <div
        lang={data.urdu ? "ur" : undefined}
        dir={data.urdu ? "rtl" : "auto"}
        style={{
          fontSize: pt(data.urdu ? 1.05 : 1),
          fontWeight: 600,
          lineHeight: data.urdu ? 1.35 : 1.15,
          maxWidth: "100%",
          overflow: "hidden",
          display: "-webkit-box",
          WebkitLineClamp: data.detail.length ? 1 : 2,
          WebkitBoxOrient: "vertical",
          overflowWrap: "anywhere",
        }}
      >
        {data.name}
      </div>
      <BarcodeSvg
        code={data.code}
        style={{ flex: "1 1 0", minHeight: "4mm", marginTop: "0.6mm" }}
      />
      {digits && (
        <div
          dir="ltr"
          style={{
            ...line,
            fontSize: pt(0.85),
            fontFamily: "ui-monospace, Consolas, monospace",
            letterSpacing: "0.04em",
          }}
        >
          {data.code}
        </div>
      )}
      {data.detail.map((d) => (
        <div key={d} style={{ ...line, fontSize: pt(0.75) }}>
          <bdi>{d}</bdi>
        </div>
      ))}
      {data.price && (
        <div style={{ ...line, fontSize: pt(1.2), fontWeight: 800 }}>
          <bdi dir="ltr">{data.price}</bdi>
        </div>
      )}
    </div>
  );
}

function useDebounced(value: string, ms = 250) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value.trim()), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

export function BarcodeLabelsPage() {
  const { t } = useI18n();
  const o = useOperations();
  const client = useQueryClient();
  const notify = useClient((s) => s.notify);
  const tenant = o.business.tenant.public_id;
  const currency = o.business.tenant.currency;
  const [params, setParams] = useSearchParams();
  const receiptId = params.get("receipt") ?? "";
  const [rows, setRows] = useState<Row[]>([]);
  const [options, setOptionsState] = useState<Options>(readOptions);
  const [packed, setPacked] = useState(() =>
    businessToday(o.business.tenant.timezone),
  );
  const [search, setSearch] = useState("");
  const term = useDebounced(search);
  const [category, setCategory] = useState("");
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState("");
  const [missing, setMissing] = useState<Product[] | null>(null);
  const [printing, setPrinting] = useState(false);
  const printRef = useRef<HTMLDivElement>(null);
  const canGenerate =
    o.business.permissions.includes("products.edit") &&
    !!o.setup.data?.modules.inventory;
  const setOptions = (patch: Partial<Options>) =>
    setOptionsState((current) => {
      const next = { ...current, ...patch };
      try {
        localStorage.setItem(OPTIONS_KEY, JSON.stringify(next));
      } catch {
        /* preference only */
      }
      return next;
    });
  const results = useQuery({
    queryKey: ["label-products", tenant, o.branch, o.warehouse, term],
    queryFn: ({ signal }) =>
      ops<Page<Product>>(
        "products?" +
          query({
            branch: o.branch,
            warehouse: o.warehouse,
            q: term,
            per_page: 20,
          }),
        { signal },
      ),
    enabled: !!term && o.ready,
  });
  const categories = useQuery({
    queryKey: ["categories"],
    queryFn: () => ops<{ public_id: string; name: string }[]>("categories"),
  });

  // "Print labels" from a goods receipt: one label per received unit (weighed items: one).
  useEffect(() => {
    if (!receiptId) return;
    let cancelled = false;
    (async () => {
      try {
        const receipt = unwrap<GoodsReceipt>(
          await ops<unknown>(`goods-receipts/${encodeURIComponent(receiptId)}`),
          "goods_receipt",
        );
        const lines = receipt.lines;
        const loaded: { product: LabelProduct; copies: number }[] = [];
        for (let i = 0; i < lines.length; i += 6) {
          const chunk = await Promise.all(
            lines.slice(i, i + 6).map(async (l) => {
              const p = await ops<LabelProduct>(
                `products/${encodeURIComponent(l.product.public_id)}`,
              );
              const units = scaled(l.quantity, 3);
              return {
                product: p,
                copies:
                  p.type === "weighted"
                    ? 1
                    : Number((units + 999n) / 1000n) || 1,
              };
            }),
          );
          loaded.push(...chunk);
        }
        if (cancelled) return;
        setRows((current) => mergeRows(current, loaded));
        notify(
          tr("barcodes.fromReceiptDone", {
            count: loaded.length,
            number: receipt.number,
          }),
        );
        setParams({}, { replace: true });
      } catch (e) {
        if (cancelled) return;
        setError(e);
        setParams({}, { replace: true });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [receiptId, notify, setParams]);

  async function allProducts(extra: Record<string, string>) {
    const out: Product[] = [];
    let page = 1;
    let last = 1;
    do {
      const data = await ops<Page<Product>>(
        "products?" +
          query({
            branch: o.branch,
            warehouse: o.warehouse,
            per_page: 100,
            page,
            ...extra,
          }),
      );
      out.push(...data.data);
      last = data.last_page;
      page++;
      setBusy(t("barcodes.finding", { count: out.length }));
    } while (page <= last);
    return out;
  }
  async function generate(ids: string[]) {
    const all: GenerateResult[] = [];
    for (let i = 0; i < ids.length; i += 500) {
      const r = await ops<{ results: GenerateResult[] }>(
        "products/barcodes/generate",
        json("POST", { products: ids.slice(i, i + 500) }),
      );
      all.push(...r.results);
    }
    void client.invalidateQueries({ queryKey: ["products"] });
    void client.invalidateQueries({ queryKey: ["pos-products"] });
    void client.invalidateQueries({ queryKey: ["label-products"] });
    return new Map(all.map((r) => [r.product, r]));
  }
  async function run(label: string, task: () => Promise<void>) {
    if (busy) return;
    setError(undefined);
    setBusy(label);
    try {
      await task();
    } catch (e) {
      setError(e);
    } finally {
      setBusy("");
    }
  }
  const addProducts = (list: LabelProduct[]) =>
    setRows((current) => mergeRows(current, list.map((product) => ({ product }))));
  async function addExact() {
    const code = search.trim();
    if (!code || !o.ready) return;
    await run(t("common.loading"), async () => {
      const byBarcode = await ops<Page<Product>>(
        "products?" +
          query({
            branch: o.branch,
            warehouse: o.warehouse,
            barcode: code,
            per_page: 2,
          }),
      );
      let found = byBarcode.data.length === 1 ? byBarcode.data[0] : undefined;
      if (!found) {
        const byText = await ops<Page<Product>>(
          "products?" +
            query({
              branch: o.branch,
              warehouse: o.warehouse,
              q: code,
              per_page: 20,
            }),
        );
        found =
          byText.data.find(
            (p) => p.sku.toLocaleLowerCase() === code.toLocaleLowerCase(),
          ) ?? (byText.data.length === 1 ? byText.data[0] : undefined);
      }
      if (!found) throw new Error(t("barcodes.noMatch", { term: code }));
      addProducts([found]);
      setSearch("");
      notify(t("barcodes.added", { name: found.name }));
    });
  }
  const generateRow = (row: Row) =>
    run(t("barcodes.generating"), async () => {
      const results = await generate([row.product.public_id]);
      const r = results.get(row.product.public_id);
      setRows((current) =>
        current.map((x) =>
          x.product.public_id === row.product.public_id
            ? { ...x, product: withResult(x.product, r) }
            : x,
        ),
      );
      if (r?.barcode && r.status === "generated" && !primaryBarcode(row.product))
        notify(
          t("barcodes.generatedOne", { code: r.barcode, name: row.product.name }),
        );
    });
  const update = (key: string, patch: Partial<Row>) =>
    setRows((current) =>
      current.map((r) => (r.key === key ? { ...r, ...patch } : r)),
    );

  const shop = options.shop ? o.business.tenant.name : null;
  const resolved = rows.map((row) => ({
    row,
    result: resolveRow(row, options, currency, packed),
  }));
  const labels: LabelData[] = [];
  let skipped = 0;
  for (const { row, result } of resolved) {
    if ("problem" in result) {
      skipped++;
      continue;
    }
    for (let i = 0; i < copiesOf(row) && labels.length <= MAX_LABELS; i++)
      labels.push({ ...result.data, key: `${row.key}:${i}` });
  }
  const tooMany = labels.length > MAX_LABELS;
  const spec = TEMPLATES[options.template];
  const sheets: LabelData[][] = [];
  if (printing && options.template === "a4")
    for (let i = 0; i < labels.length; i += PER_SHEET)
      sheets.push(labels.slice(i, i + PER_SHEET));
  function print() {
    setError(undefined);
    try {
      if (!labels.length) throw new Error(t("barcodes.nothingToPrint"));
      if (tooMany)
        throw new Error(t("barcodes.tooMany", { max: MAX_LABELS }));
      flushSync(() => setPrinting(true));
      printElement(printRef.current, "a4", {
        page: options.template === "a4" ? "A4" : `${spec.w}mm ${spec.h}mm`,
        css: "body{font-family:system-ui,'Segoe UI',Arial,sans-serif}.label-page{break-after:page;page-break-after:always;overflow:hidden}.label-page:last-child{break-after:auto;page-break-after:auto}.barcode-label bdi{font-family:inherit}",
      });
    } catch (e) {
      setError(e);
    } finally {
      setPrinting(false);
    }
  }

  if (o.setup.isPending) return <Loading />;
  if (o.setup.error) return <ErrorBox error={o.setup.error} />;
  const title = (
    <PageTitle
      eyebrow={t("barcodes.eyebrow")}
      title={t("barcodes.title")}
      description={t("barcodes.description")}
    />
  );
  if (!o.setup.data?.branches.length)
    return (
      <>
        {title}
        <ErrorBox error={new Error(t("barcodes.noBranch"))} />
      </>
    );
  const shown = term && results.data ? results.data.data : [];
  return (
    <>
      {title}
      <ErrorBox error={error} />
      {receiptId && <Loading message={t("barcodes.fromReceipt")} />}
      <div className="labels-layout">
        <div className="labels-main">
          <section className="panel">
            <h2 className="panel-title">{t("barcodes.addTitle")}</h2>
            <div className="product-picker">
              <label>
                {t("barcodes.searchLabel")}
                <input
                  type="search"
                  placeholder={t("barcodes.searchPlaceholder")}
                  value={search}
                  disabled={!o.ready}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void addExact();
                    }
                  }}
                />
              </label>
              <ErrorBox error={results.error} />
              {!!term && results.data && (
                <ul
                  className="picker-results"
                  aria-label={t("barcodes.searchLabel")}
                >
                  {!shown.length && (
                    <li className="muted">
                      {t("barcodes.noMatch", { term })}
                    </li>
                  )}
                  {shown
                    .filter((p) => p.type !== "service")
                    .map((p) => (
                      <li key={p.public_id}>
                        <button
                          type="button"
                          onClick={() => {
                            addProducts([p]);
                            setSearch("");
                          }}
                        >
                          <Plus size={15} />
                          <span>
                            <bdi>{p.name}</bdi>
                            <small>
                              <bdi>{p.sku}</bdi>
                              {p.barcodes[0] && (
                                <>
                                  {" · "}
                                  <bdi dir="ltr">{p.barcodes[0].barcode}</bdi>
                                </>
                              )}
                            </small>
                          </span>
                        </button>
                      </li>
                    ))}
                </ul>
              )}
            </div>
            <div className="labels-add-row">
              <label>
                {t("barcodes.category")}
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                >
                  <option value="">{t("barcodes.chooseCategory")}</option>
                  {categories.data?.map((c) => (
                    <option key={c.public_id} value={c.public_id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="button secondary"
                disabled={!category || !!busy || !o.ready}
                onClick={() =>
                  run(t("common.loading"), async () => {
                    const list = await allProducts({ category });
                    addProducts(list);
                    notify(
                      t("barcodes.addCategoryDone", {
                        count: list.filter((p) => p.type !== "service").length,
                        name:
                          categories.data?.find((c) => c.public_id === category)
                            ?.name ?? "",
                      }),
                    );
                  })
                }
              >
                <Plus size={16} />
                {t("barcodes.addCategory")}
              </button>
              {canGenerate && (
                <button
                  type="button"
                  className="button secondary"
                  disabled={!!busy || !o.ready}
                  onClick={() =>
                    run(t("common.loading"), async () => {
                      const list = await allProducts({});
                      const without = list.filter(
                        (p) => p.type !== "service" && !p.barcodes.length,
                      );
                      if (!without.length) notify(t("barcodes.noneMissing"));
                      else setMissing(without);
                    })
                  }
                >
                  <Sparkles size={16} />
                  {t("barcodes.addAllMissing")}
                </button>
              )}
            </div>
            {busy && <p className="muted small-print">{busy}</p>}
            <p className="muted small-print">{t("barcodes.codesNote")}</p>
          </section>

          <section className="panel mt">
            {!rows.length ? (
              <div className="empty">
                <Tags size={30} />
                <h3>{t("barcodes.empty")}</h3>
                <p>{t("barcodes.emptyHelp")}</p>
              </div>
            ) : (
              <>
                <div className="responsive-table">
                  <table className="khata-table labels-table">
                    <thead>
                      <tr>
                        <th>{t("barcodes.product")}</th>
                        <th>{t("barcodes.barcode")}</th>
                        <th className="num">{t("barcodes.price")}</th>
                        <th>{t("barcodes.weight")}</th>
                        <th>{t("barcodes.copies")}</th>
                        <th>
                          <span className="sr-only">{t("expiry.actions")}</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {resolved.map(({ row, result }) => {
                        const p = row.product;
                        const weighted = p.type === "weighted";
                        const problem = "problem" in result ? result.problem : null;
                        const fixable =
                          problem === "barcodes.noBarcode" ||
                          problem === "barcodes.noPlu";
                        return (
                          <tr key={row.key}>
                            <td className="wrap">
                              <bdi>{p.name}</bdi>
                              <small>
                                <bdi>{p.sku}</bdi>
                                {weighted &&
                                  ` · ${t("barcodes.weighed")}${p.plu ? ` · PLU ${p.plu}` : ""}`}
                              </small>
                            </td>
                            <td>
                              {problem ? (
                                <span className="label-problem">
                                  {t(problem)}
                                  {fixable &&
                                    (canGenerate ? (
                                      <button
                                        type="button"
                                        className="text-button"
                                        disabled={!!busy}
                                        onClick={() => void generateRow(row)}
                                      >
                                        {t("barcodes.generate")}
                                      </button>
                                    ) : (
                                      <small>{t("barcodes.needsEditor")}</small>
                                    ))}
                                </span>
                              ) : (
                                "data" in result && (
                                  <bdi dir="ltr" className="label-code">
                                    {result.data.code}
                                  </bdi>
                                )
                              )}
                            </td>
                            <td className="num">
                              <bdi dir="ltr">
                                {"data" in result && result.data.price
                                  ? result.data.price
                                  : money(currency, unitPrice(p, options.price))}
                              </bdi>
                            </td>
                            <td>
                              {weighted ? (
                                <>
                                  <input
                                    className="cell-input"
                                    inputMode="decimal"
                                    placeholder="0.500"
                                    aria-label={t("barcodes.weightLabel", {
                                      name: p.name,
                                    })}
                                    value={row.weight}
                                    onChange={(e) =>
                                      update(row.key, { weight: e.target.value })
                                    }
                                  />
                                  {!row.weight.trim() && (
                                    <small className="muted">
                                      {t("barcodes.weightHint")}
                                    </small>
                                  )}
                                </>
                              ) : (
                                <span className="muted">—</span>
                              )}
                            </td>
                            <td>
                              <input
                                className="cell-input labels-copies"
                                type="number"
                                min={1}
                                max={999}
                                step={1}
                                aria-label={t("barcodes.copiesLabel", {
                                  name: p.name,
                                })}
                                value={row.copies}
                                onChange={(e) =>
                                  update(row.key, { copies: e.target.value })
                                }
                              />
                            </td>
                            <td>
                              <button
                                type="button"
                                className="icon-button"
                                aria-label={t("barcodes.remove", { name: p.name })}
                                onClick={() =>
                                  setRows((current) =>
                                    current.filter((x) => x.key !== row.key),
                                  )
                                }
                              >
                                <Trash2 size={16} />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="row between mt">
                  <strong>
                    {t("barcodes.total", {
                      count: tooMany ? `${MAX_LABELS}+` : labels.length,
                    })}
                  </strong>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setRows([])}
                  >
                    {t("barcodes.clear")}
                  </button>
                </div>
                {skipped > 0 && (
                  <div className="alert warn compact" role="status">
                    {t("barcodes.skipped", { count: skipped })}
                  </div>
                )}
              </>
            )}
          </section>
        </div>

        <aside className="panel labels-options">
          <h2 className="panel-title">{t("barcodes.optionsTitle")}</h2>
          <label>
            {t("barcodes.template")}
            <select
              value={options.template}
              onChange={(e) =>
                setOptions({ template: e.target.value as Template })
              }
            >
              {(Object.keys(TEMPLATES) as Template[]).map((k) => (
                <option key={k} value={k}>
                  {t(TEMPLATES[k].label)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("barcodes.priceType")}
            <select
              value={options.price}
              onChange={(e) =>
                setOptions({ price: e.target.value as Options["price"] })
              }
            >
              <option value="retail">{t("barcodes.retail")}</option>
              <option value="wholesale">{t("barcodes.wholesale")}</option>
            </select>
          </label>
          <fieldset className="labels-toggles">
            <legend>{t("barcodes.show")}</legend>
            {(
              [
                ["shop", "barcodes.showShop"],
                ["showPrice", "barcodes.showPrice"],
                ["digits", "barcodes.showDigits"],
                ["urdu", "barcodes.urduName"],
              ] as const
            ).map(([key, label]) => (
              <label className="check-label" key={key}>
                <input
                  type="checkbox"
                  checked={options[key]}
                  onChange={(e) => setOptions({ [key]: e.target.checked })}
                />
                {t(label)}
              </label>
            ))}
          </fieldset>
          <label>
            {t("barcodes.packed")}
            <input
              type="date"
              value={packed}
              onChange={(e) => setPacked(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="button full mt"
            disabled={!labels.length || tooMany || printing}
            onClick={print}
          >
            <Printer size={17} />
            {t("barcodes.print")}
          </button>
          {tooMany && (
            <p className="field-error" role="alert">
              {t("barcodes.tooMany", { max: MAX_LABELS })}
            </p>
          )}
          <p className="muted small-print">{t("barcodes.printTip")}</p>
        </aside>
      </div>

      {!!labels.length && (
        <section className="panel mt" aria-label={t("barcodes.preview")}>
          <h2 className="panel-title">{t("barcodes.preview")}</h2>
          <div className="label-preview" dir="ltr" lang="en">
            {labels.slice(0, PREVIEW_LIMIT).map((l) => (
              <Label
                key={l.key}
                data={l}
                template={options.template}
                shop={shop}
                digits={options.digits}
              />
            ))}
          </div>
          {labels.length > PREVIEW_LIMIT && (
            <p className="muted small-print">
              {t("barcodes.previewMore", {
                shown: PREVIEW_LIMIT,
                total: tooMany ? `${MAX_LABELS}+` : labels.length,
              })}
            </p>
          )}
        </section>
      )}

      {/* Printed copy: rendered only while the print dialog is being prepared. */}
      <div hidden>
        {printing && (
          <div ref={printRef} dir="ltr" lang="en">
            {options.template === "a4"
              ? sheets.map((sheet, i) => (
                  <div
                    key={i}
                    className="label-page"
                    style={{
                      width: "210mm",
                      height: "296mm",
                      display: "grid",
                      gridTemplateColumns: "repeat(3, 70mm)",
                      gridAutoRows: "37mm",
                      alignContent: "start",
                    }}
                  >
                    {sheet.map((l) => (
                      <Label
                        key={l.key}
                        data={l}
                        template="a4"
                        shop={shop}
                        digits={options.digits}
                      />
                    ))}
                  </div>
                ))
              : labels.map((l) => (
                  <div key={l.key} className="label-page">
                    <Label
                      data={l}
                      template={options.template}
                      shop={shop}
                      digits={options.digits}
                    />
                  </div>
                ))}
          </div>
        )}
      </div>

      <Modal
        open={!!missing}
        onOpenChange={(v) => {
          if (!v && !busy) setMissing(null);
        }}
        title={t("barcodes.generateAllTitle")}
        description={t("barcodes.generateAllDesc", {
          count: missing?.length ?? 0,
        })}
      >
        <div className="row mt">
          <button
            type="button"
            className="button"
            disabled={!!busy}
            onClick={() =>
              run(t("barcodes.generating"), async () => {
                const list = missing ?? [];
                const results = await generate(list.map((p) => p.public_id));
                addProducts(
                  list.map((p) => withResult(pick(p), results.get(p.public_id))),
                );
                notify(
                  t("barcodes.generatedCount", {
                    count: [...results.values()].filter(
                      (r) => r.status === "generated",
                    ).length,
                  }),
                );
                setMissing(null);
              })
            }
          >
            <Sparkles size={16} />
            {busy || t("barcodes.generateAllConfirm")}
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={!!busy}
            onClick={() => setMissing(null)}
          >
            {t("barcodes.cancel")}
          </button>
        </div>
      </Modal>
    </>
  );
}
