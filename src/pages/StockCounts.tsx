import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Ban,
  CheckCircle2,
  ClipboardCheck,
  Minus,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  ScanBarcode,
  X,
} from "lucide-react";
import { useOperations } from "../hooks/useOperations";
import { ApiError, useClient } from "../lib/api";
import { attemptKey, isSerialized, ops, query } from "../lib/operations";
import type { OpsSetup, Page, Product } from "../lib/operations";
import { entryTime, useOnline } from "../lib/ledger";
import { printElement } from "../lib/printing";
import {
  LINES_PER_PAGE,
  MAX_SCOPE_PRODUCTS,
  allLines,
  bumpCounted,
  cancelCount,
  completeCount,
  countKeys,
  countStatusLabels,
  filterLabels,
  getCount,
  getLines,
  listCounts,
  lookupCode,
  parseCounted,
  qtyText,
  sameQty,
  saveLines,
  scopeLabels,
  signedMoney,
  signedQty,
  startCount,
  stockCountAccess,
  varianceOf,
  varianceValue,
} from "../lib/stockCount";
import type {
  LineChange,
  LineFilter,
  StockCountDetail,
  StockCountLine,
  StockCountProduct,
  StockCountScope,
  StockCountStatus,
  StockCountSummary,
} from "../lib/stockCount";
import { StockCountSheet } from "../components/StockCountSheet";
import { ModuleOff } from "../components/ModuleOff";
import { OperationLocation } from "../components/OperationLocation";
import { ErrorBox, Loading, Modal, PageTitle } from "../components/ui";
import { useI18n } from "../i18n/core";

type Business = { name: string; currency: string; timezone: string };
type Attempt = { fingerprint: string; key: string } | null;

/**
 * Stock count (physical inventory count). `/stock-counts` lists counts per branch;
 * `/stock-counts/:id` is the counting screen while in progress and the variance report
 * once completed or cancelled. Staff with `inventory.count` enter counts; a manager with
 * `inventory.adjust` starts, reviews, completes or cancels.
 */
export function StockCountsPage() {
  const { id } = useParams();
  const o = useOperations();
  if (o.setup.error) return <ErrorBox error={o.setup.error} />;
  if (o.setup.isPending || !o.setup.data) return <Loading />;
  const setup = o.setup.data;
  const access = stockCountAccess(setup);
  const business: Business = {
    name: o.business.tenant.name,
    currency: o.business.tenant.currency,
    timezone: o.business.tenant.timezone,
  };
  if (!access.feature)
    return (
      <>
        <PageTitle
          title="Count what's on the shelf."
          description="Physical stock counts compare what you find with what the system expects."
        />
        <ModuleOff
          name="Inventory"
          note="Stock counts are part of Inventory."
        />
      </>
    );
  if (!access.read)
    return (
      <>
        <PageTitle
          title="Count what's on the shelf."
          description="Physical stock counts compare what you find with what the system expects."
        />
        <div className="alert" role="status">
          Your role does not include stock count permissions. Ask the business
          owner for “Count stock” or “Adjust inventory”.
        </div>
      </>
    );
  return id ? (
    <CountDetail key={id} id={id} setup={setup} business={business} />
  ) : (
    <CountList setup={setup} business={business} />
  );
}

// ───────────── Shared bits ─────────────

function StatusPill({ status }: { status: StockCountStatus }) {
  const cls =
    status === "completed"
      ? "po-status-received"
      : status === "cancelled"
        ? "po-status-cancelled"
        : "po-status-ordered";
  return (
    <span className={`po-status ${cls}`}>
      {countStatusLabels[status] ?? status}
    </span>
  );
}

function Pager({
  page,
  last,
  busy,
  onPage,
}: {
  page: number;
  last: number;
  busy: boolean;
  onPage: (p: number) => void;
}) {
  if (last <= 1) return null;
  return (
    <div className="pagination">
      <button
        className="button secondary"
        disabled={page <= 1 || busy}
        onClick={() => onPage(page - 1)}
      >
        Previous
      </button>
      <span>
        Page {page} of {last}
      </span>
      <button
        className="button secondary"
        disabled={page >= last || busy}
        onClick={() => onPage(page + 1)}
      >
        Next
      </button>
    </div>
  );
}

function ProgressBar({ counted, total }: { counted: number; total: number }) {
  const pct = total > 0 ? Math.min(100, Math.round((counted / total) * 100)) : 0;
  return (
    <div className="count-progress">
      <div className="row between">
        <strong>
          {counted.toLocaleString()} of {total.toLocaleString()} counted
        </strong>
        <span className="muted">{pct}%</span>
      </div>
      <div
        className="checklist-progress"
        role="progressbar"
        aria-label="Items counted"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={counted}
      >
        <span style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function useDebounced(value: string, ms = 300) {
  const [debounced, setDebounced] = useState(value.trim());
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value.trim()), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

function useCategories(enabled = true) {
  const tenant = useClient((s) => s.tenant);
  return useQuery({
    queryKey: ["categories", tenant],
    queryFn: ({ signal }) =>
      ops<{ public_id: string; name: string }[]>("categories", { signal }),
    enabled,
    retry: false,
  });
}

function scopeText(c: { scope: StockCountScope; category: { name: string } | null }) {
  return c.scope === "category" && c.category
    ? `Category: ${c.category.name}`
    : (scopeLabels[c.scope] ?? c.scope);
}

type PrintDoc = { mode: "sheet" | "report"; lines: StockCountLine[] };
/** Render an A4 document off-screen, copy it into the print frame, then drop it. */
function usePrinter() {
  const ref = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PrintDoc | null>(null);
  const [error, setError] = useState<unknown>();
  const print = (next: PrintDoc) => {
    try {
      flushSync(() => setDoc(next));
      printElement(ref.current, "a4");
    } catch (e) {
      setError(e);
    } finally {
      setDoc(null);
    }
  };
  return { ref, doc, print, error, setError };
}

// ───────────── List ─────────────

function CountList({ setup, business }: { setup: OpsSetup; business: Business }) {
  const tenant = useClient((s) => s.tenant);
  const navigate = useNavigate();
  const client = useQueryClient();
  const access = stockCountAccess(setup);
  const [params, setParams] = useSearchParams();
  const readable = access.readable;
  const wantedBranch = params.get("branch") ?? "";
  const branch = readable.some((b) => b.public_id === wantedBranch)
    ? wantedBranch
    : readable.some((b) => b.public_id === setup.shift?.branch)
      ? setup.shift!.branch
      : (readable[0]?.public_id ?? "");
  const warehouses = setup.warehouses.filter((w) => w.branch === branch);
  const wantedWarehouse = params.get("warehouse") ?? "";
  const warehouse = warehouses.some((w) => w.public_id === wantedWarehouse)
    ? wantedWarehouse
    : "";
  const status = (["in_progress", "completed", "cancelled"] as const).find(
    (s) => s === params.get("status"),
  ) ?? "";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const set = (patch: Record<string, string>) => {
    const next = { branch, warehouse, status, page: "1", ...patch };
    setParams(
      Object.fromEntries(
        Object.entries(next).filter(([k, v]) => v && !(k === "page" && v === "1")),
      ),
      { replace: true },
    );
  };
  const [starting, setStarting] = useState(false);
  const list = useQuery({
    queryKey: [countKeys.list, tenant, branch, warehouse, status, page],
    queryFn: ({ signal }) =>
      listCounts({ branch, warehouse, status, page }, signal),
    enabled: !!branch,
    placeholderData: (previous) => previous,
  });
  return (
    <>
      <PageTitle
        eyebrow="INVENTORY"
        title="Count what's on the shelf."
        description="Start a count, scan or type what you find, then review the differences before stock is updated."
        action={
          access.start && (
            <button className="button" onClick={() => setStarting(true)}>
              <ClipboardCheck size={17} />
              Start count
            </button>
          )
        }
      />
      <div className="purchase-filters">
        {readable.length > 1 && (
          <label>
            Branch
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
          Stockroom
          <select
            value={warehouse}
            onChange={(e) => set({ warehouse: e.target.value })}
          >
            <option value="">All stockrooms</option>
            {warehouses.map((w) => (
              <option key={w.public_id} value={w.public_id}>
                {w.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Status
          <select value={status} onChange={(e) => set({ status: e.target.value })}>
            <option value="">All statuses</option>
            {Object.entries(countStatusLabels).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      <ErrorBox error={list.error} />
      <section className="panel">
        {list.isPending ? (
          <Loading message="Loading stock counts…" />
        ) : !list.data?.data.length ? (
          <div className="empty">
            <h3>No stock counts{status || warehouse ? " match" : " yet"}.</h3>
            <p>
              {access.start
                ? "Start a count for a whole stockroom, one category or a few products. Sales can continue while you count."
                : "A manager starts a count; you'll see it here to enter what you find."}
            </p>
          </div>
        ) : (
          <>
            <div className="responsive-table">
              <table className="khata-table">
                <thead>
                  <tr>
                    <th>Count</th>
                    <th>Status</th>
                    <th>Scope</th>
                    <th>Stockroom</th>
                    <th className="num">Progress</th>
                    <th>Started</th>
                    <th>Completed</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.data.map((c) => (
                    <tr key={c.public_id}>
                      <td>
                        <Link to={`/stock-counts/${c.public_id}`}>{c.number}</Link>
                        {c.blind && <small>Blind count</small>}
                      </td>
                      <td>
                        <StatusPill status={c.status} />
                      </td>
                      <td className="wrap">{scopeText(c)}</td>
                      <td>{c.warehouse?.name ?? "—"}</td>
                      <td className="num">
                        {c.progress.counted.toLocaleString()} /{" "}
                        {c.progress.total.toLocaleString()}
                      </td>
                      <td>
                        {entryTime(c.created_at, business.timezone)}
                        {c.created_by && <small>{c.created_by}</small>}
                      </td>
                      <td>
                        {c.completed_at
                          ? entryTime(c.completed_at, business.timezone)
                          : c.cancelled_at
                            ? `Cancelled ${entryTime(c.cancelled_at, business.timezone)}`
                            : "—"}
                      </td>
                      <td>
                        <Link
                          className="text-button"
                          to={`/stock-counts/${c.public_id}`}
                          aria-label={`Open count ${c.number}`}
                        >
                          {c.status === "in_progress" ? "Count" : "View"}
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager
              page={page}
              last={list.data.last_page}
              busy={list.isFetching}
              onPage={(p) => set({ page: String(p) })}
            />
          </>
        )}
      </section>
      <Modal
        wide
        open={starting}
        onOpenChange={setStarting}
        title="Start a stock count"
        description="Choose what to count. Sales and receiving can continue — each item's system quantity is taken at the moment it is first counted."
      >
        {starting && (
          <StartCountForm
            setup={setup}
            branches={access.manageable}
            initialBranch={branch}
            initialWarehouse={warehouse}
            onStarted={(count) => {
              client.invalidateQueries({ queryKey: [countKeys.list] });
              client.setQueryData(
                [countKeys.detail, tenant, count.public_id],
                count,
              );
              setStarting(false);
              navigate(`/stock-counts/${count.public_id}`);
            }}
          />
        )}
      </Modal>
    </>
  );
}

function StartCountForm({
  setup,
  branches,
  initialBranch,
  initialWarehouse,
  onStarted,
}: {
  setup: OpsSetup;
  branches: { public_id: string; name: string; permissions: string[] }[];
  initialBranch: string;
  initialWarehouse: string;
  onStarted: (count: StockCountDetail) => void;
}) {
  const online = useOnline();
  const firstWarehouse = (b: string) =>
    setup.warehouses.find((w) => w.branch === b)?.public_id ?? "";
  const [branch, setBranch] = useState(() =>
    branches.some((b) => b.public_id === initialBranch)
      ? initialBranch
      : (branches[0]?.public_id ?? ""),
  );
  const [warehouse, setWarehouse] = useState(() =>
    setup.warehouses.some(
      (w) => w.public_id === initialWarehouse && w.branch === branch,
    )
      ? initialWarehouse
      : firstWarehouse(branch),
  );
  const [scope, setScope] = useState<StockCountScope>("all");
  const [category, setCategory] = useState("");
  const [products, setProducts] = useState<
    { public_id: string; name: string; sku: string }[]
  >([]);
  const [blind, setBlind] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const attempt = useRef<Attempt>(null);
  const lock = useRef(false);
  const categories = useCategories(scope === "category");
  const locationSetup: OpsSetup = { ...setup, branches };
  async function submit() {
    if (lock.current) return;
    setError(undefined);
    try {
      if (!online) throw new Error("Starting a count needs a connection.");
      if (!branch || !warehouse)
        throw new Error("Choose the branch and stockroom to count.");
      if (scope === "category" && !category)
        throw new Error("Choose the category to count.");
      if (scope === "products" && !products.length)
        throw new Error("Add at least one product to count.");
      const body = {
        branch,
        warehouse,
        scope,
        ...(scope === "category" ? { category } : {}),
        ...(scope === "products"
          ? { products: products.map((p) => p.public_id) }
          : {}),
        blind,
        note: note.trim() || null,
      };
      lock.current = true;
      setBusy(true);
      const count = await startCount({
        ...body,
        idempotency_key: attemptKey(attempt, body),
      });
      attempt.current = null;
      onStarted(count);
    } catch (e) {
      setError(e);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <form
      aria-label="Start a stock count"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {!online && (
        <div className="alert warn compact" role="status">
          Starting a count needs a connection.
        </div>
      )}
      <OperationLocation
        setup={locationSetup}
        branch={branch}
        warehouse={warehouse}
        onBranch={(v) => {
          setBranch(v);
          setWarehouse(firstWarehouse(v));
          setProducts([]);
        }}
        onWarehouse={(v) => {
          setWarehouse(v);
          setProducts([]);
        }}
      />
      <fieldset className="count-scope">
        <legend>What are you counting?</legend>
        {(Object.keys(scopeLabels) as StockCountScope[]).map((s) => (
          <label key={s} className="check-label">
            <input
              type="radio"
              name="scope"
              value={s}
              checked={scope === s}
              onChange={() => setScope(s)}
            />
            <span>
              {s === "all" ? "Whole stockroom" : scopeLabels[s]}
              <small className="table-subtext">
                {s === "all"
                  ? "Every product that tracks stock."
                  : s === "category"
                    ? "Products in one category (and its sub-categories)."
                    : "Pick the products — good for a quick spot check."}
              </small>
            </span>
          </label>
        ))}
      </fieldset>
      {scope === "category" && (
        <label>
          Category
          <select
            required
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">
              {categories.isPending ? "Loading categories…" : "Choose a category"}
            </option>
            {categories.data?.map((c) => (
              <option key={c.public_id} value={c.public_id}>
                {c.name}
              </option>
            ))}
          </select>
          <ErrorBox error={categories.error} />
        </label>
      )}
      {scope === "products" && (
        <ScopeProductPicker
          branch={branch}
          warehouse={warehouse}
          chosen={products}
          setChosen={setProducts}
        />
      )}
      <label className="check-label">
        <input
          type="checkbox"
          checked={blind}
          onChange={(e) => setBlind(e.target.checked)}
        />
        <span>
          Blind count — hide system quantities from counters
          <small className="table-subtext">
            Staff with only “Count stock” won't see expected quantities or
            differences. Managers still see everything.
          </small>
        </span>
      </label>
      <label>
        Note (optional)
        <textarea
          rows={2}
          maxLength={1000}
          value={note}
          placeholder="Monthly count, aisle 1–3"
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <ErrorBox error={error} />
      <button className="button full mt" disabled={busy || !online}>
        <ClipboardCheck size={17} />
        {busy ? "Starting…" : "Start count"}
      </button>
    </form>
  );
}

/** Search (or scan) products for a "selected products" count; chosen items show as chips. */
function ScopeProductPicker({
  branch,
  warehouse,
  chosen,
  setChosen,
}: {
  branch: string;
  warehouse: string;
  chosen: { public_id: string; name: string; sku: string }[];
  setChosen: (
    next: (
      current: { public_id: string; name: string; sku: string }[],
    ) => { public_id: string; name: string; sku: string }[],
  ) => void;
}) {
  const tenant = useClient((s) => s.tenant);
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState("");
  const term = useDebounced(search, 250);
  const results = useQuery({
    queryKey: ["count-scope-products", tenant, branch, warehouse, term],
    queryFn: ({ signal }) =>
      ops<Page<Product>>(
        "products?" + query({ branch, warehouse, q: term, per_page: 20 }),
        { signal },
      ),
    enabled: !!term && !!branch && !!warehouse,
  });
  const add = (p: Product) => {
    if (!p.track_stock) {
      setNotice(`${p.name} doesn't track stock, so it can't be counted.`);
      return;
    }
    if (chosen.length >= MAX_SCOPE_PRODUCTS) {
      setNotice(`A count can list at most ${MAX_SCOPE_PRODUCTS} products.`);
      return;
    }
    setNotice(
      chosen.some((c) => c.public_id === p.public_id)
        ? `${p.name} is already on the list.`
        : "",
    );
    setChosen((current) =>
      current.some((c) => c.public_id === p.public_id)
        ? current
        : [...current, { public_id: p.public_id, name: p.name, sku: p.sku }],
    );
    setSearch("");
  };
  // A scanner types the code and presses Enter: match it exactly by barcode or SKU.
  async function onEnter() {
    const code = search.trim();
    if (!code) return;
    try {
      const r = await ops<Page<Product>>(
        "products?" + query({ branch, warehouse, barcode: code, per_page: 5 }),
      );
      const exact =
        r.data[0] ??
        results.data?.data.find(
          (p) => p.sku.toLowerCase() === code.toLowerCase(),
        );
      if (exact) add(exact);
      else setNotice(`No product with barcode or SKU “${code}”.`);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Search failed.");
    }
  }
  return (
    <div className="product-picker">
      <label>
        Add products ({chosen.length.toLocaleString()} chosen)
        <input
          type="search"
          placeholder="Search name, SKU or scan a barcode"
          value={search}
          disabled={!branch || !warehouse}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onEnter();
            }
          }}
        />
      </label>
      {notice && (
        <div className="alert warn compact" role="status">
          {notice}
        </div>
      )}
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
                disabled={!p.track_stock}
                onClick={() => add(p)}
              >
                <Plus size={15} />
                <span>
                  {p.name}
                  <small>
                    {p.sku}
                    {p.track_stock
                      ? ` · in stock ${qtyText(p.stock_quantity)} ${p.unit ?? ""}`
                      : " · doesn't track stock"}
                  </small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {!!chosen.length && (
        <ul className="count-chips" aria-label="Products to count">
          {chosen.map((p) => (
            <li key={p.public_id}>
              <span>{p.name}</span>
              <button
                type="button"
                className="icon-button"
                aria-label={`Remove ${p.name}`}
                onClick={() =>
                  setChosen((current) =>
                    current.filter((c) => c.public_id !== p.public_id),
                  )
                }
              >
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ───────────── Detail ─────────────

function CountDetail({
  id,
  setup,
  business,
}: {
  id: string;
  setup: OpsSetup;
  business: Business;
}) {
  const tenant = useClient((s) => s.tenant);
  const doc = useQuery({
    queryKey: [countKeys.detail, tenant, id],
    queryFn: ({ signal }) => getCount(id, signal),
  });
  const back = (
    <Link className="button secondary" to="/stock-counts">
      <ArrowLeft size={17} className="flip-rtl" />
      All counts
    </Link>
  );
  if (doc.error)
    return (
      <>
        <PageTitle
          eyebrow="STOCK COUNT"
          title="Stock count"
          description="This count could not be opened."
          action={back}
        />
        <ErrorBox error={doc.error} />
      </>
    );
  if (!doc.data) return <Loading message="Loading stock count…" />;
  const count = doc.data;
  const branchName =
    count.branch?.name ??
    setup.branches.find((b) => b.public_id === count.branch?.public_id)?.name;
  return (
    <>
      <PageTitle
        eyebrow="STOCK COUNT"
        title={count.number}
        description={
          count.status === "in_progress"
            ? "Scan or type what you find. Changes save automatically."
            : "This count is closed. The report below is final."
        }
        action={back}
      />
      <section className="panel count-header">
        <div className="po-header">
          <div>
            <StatusPill status={count.status} />
            {count.blind && <span className="badge">Blind count</span>}
          </div>
          <dl className="po-facts">
            <div>
              <dt>Branch · stockroom</dt>
              <dd>
                {branchName ? `${branchName} · ` : ""}
                {count.warehouse?.name ?? "—"}
              </dd>
            </div>
            <div>
              <dt>Counting</dt>
              <dd>{scopeText(count)}</dd>
            </div>
            <div>
              <dt>Started</dt>
              <dd>
                {entryTime(count.created_at, business.timezone)}
                {count.created_by ? ` · ${count.created_by}` : ""}
              </dd>
            </div>
            {count.note && (
              <div>
                <dt>Note</dt>
                <dd>{count.note}</dd>
              </div>
            )}
          </dl>
        </div>
        {count.status !== "in_progress" && <ClosedBanner count={count} business={business} />}
      </section>
      {count.status === "in_progress" ? (
        <CountSheet
          count={count}
          business={business}
          onRefresh={() => doc.refetch()}
        />
      ) : (
        <CountReport count={count} business={business} />
      )}
    </>
  );
}

function ClosedBanner({
  count,
  business,
}: {
  count: StockCountDetail;
  business: Business;
}) {
  return count.status === "completed" ? (
    <div className="alert compact count-banner-done" role="status">
      <CheckCircle2 size={18} />
      <span>
        Completed
        {count.completed_at
          ? ` ${entryTime(count.completed_at, business.timezone)}`
          : ""}
        {count.completed_by ? ` by ${count.completed_by}` : ""}. Stock was
        updated for every counted item.
        {count.completion_note ? ` Note: ${count.completion_note}` : ""}
      </span>
    </div>
  ) : (
    <div className="alert warn compact" role="status">
      <Ban size={18} />
      <span>
        Cancelled
        {count.cancelled_at
          ? ` ${entryTime(count.cancelled_at, business.timezone)}`
          : ""}
        {count.cancelled_by ? ` by ${count.cancelled_by}` : ""}
        {count.cancel_reason ? `: ${count.cancel_reason}` : "."} No stock was
        changed.
      </span>
    </div>
  );
}

function SummaryCards({
  summary,
  progress,
  currency,
  viewCost,
}: {
  summary: StockCountSummary | null;
  progress: { total: number; counted: number };
  currency: string;
  viewCost: boolean;
}) {
  const counted = summary?.counted ?? progress.counted;
  const total = summary?.total ?? progress.total;
  const money = (v: string | null | undefined) =>
    viewCost && v !== null && v !== undefined
      ? `${currency} ${signedMoney(v)}`
      : null;
  const qtyOf = (v: string | undefined) =>
    v === undefined ? "—" : signedQty(varianceOf(v, "0"));
  return (
    <div className="count-summary">
      <article className="stat">
        <span>Counted</span>
        <strong className="stat-small">
          {counted.toLocaleString()} of {total.toLocaleString()}
        </strong>
        <small>
          {(summary?.uncounted ?? total - counted).toLocaleString()} not counted
        </small>
      </article>
      {summary?.with_variance !== undefined && (
        <article className="stat">
          <span>With a difference</span>
          <strong className="stat-small">
            {summary.with_variance.toLocaleString()}
          </strong>
          <small>items where count ≠ system</small>
        </article>
      )}
      {summary?.surplus_quantity !== undefined && (
        <article className="stat">
          <span>Surplus (found extra)</span>
          <strong className="stat-small amount-down">
            {qtyOf(summary.surplus_quantity)}
          </strong>
          <small>{money(summary.surplus_value) ?? "units"}</small>
        </article>
      )}
      {summary?.shortage_quantity !== undefined && (
        <article className="stat">
          <span>Shortage (missing)</span>
          <strong className="stat-small amount-up">
            {qtyOf(summary.shortage_quantity)}
          </strong>
          <small>{money(summary.shortage_value) ?? "units"}</small>
        </article>
      )}
      {viewCost && summary?.net_value != null && (
        <article className="stat">
          <span>Net value</span>
          <strong className="stat-small">
            {currency} {signedMoney(summary.net_value)}
          </strong>
          <small>at current average cost</small>
        </article>
      )}
    </div>
  );
}

function FilterTabs({
  value,
  onChange,
  showVariance,
}: {
  value: LineFilter;
  onChange: (f: LineFilter) => void;
  showVariance: boolean;
}) {
  const keys: LineFilter[] = showVariance
    ? ["all", "uncounted", "counted", "variance"]
    : ["all", "uncounted", "counted"];
  return (
    <div className="tabs count-tabs" role="tablist" aria-label="Show lines">
      {keys.map((k) => (
        <button
          key={k}
          type="button"
          role="tab"
          aria-selected={value === k}
          className={value === k ? "active" : ""}
          onClick={() => onChange(k)}
        >
          {filterLabels[k]}
        </button>
      ))}
    </div>
  );
}

// ───────────── Autosave queue ─────────────

type SaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "saved" }
  | { status: "error"; error: unknown };

/**
 * Edits go into a pending map keyed by product; a debounced flush PUTs them (≤500 per
 * request). An entry is dropped only when the server confirmed exactly that value, so a
 * change made while a save is in flight is sent next. Failures keep everything pending.
 */
function useCountAutosave(
  id: string,
  onSaved: (r: Awaited<ReturnType<typeof saveLines>>) => void,
) {
  const pending = useRef(new Map<string, LineChange>());
  const inflight = useRef<Promise<boolean> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const savedCb = useRef(onSaved);
  useEffect(() => {
    savedCb.current = onSaved;
  });
  const [state, setState] = useState<SaveState>({ status: "idle" });
  const [unsaved, setUnsaved] = useState(0);
  // Re-render on every queue change (the map lives in a ref; its size alone can stay equal).
  const [, setTick] = useState(0);
  const sync = () => {
    setUnsaved(pending.current.size);
    setTick((t) => t + 1);
  };

  const flush = useCallback(async function flushNow(): Promise<boolean> {
    clearTimeout(timer.current);
    if (inflight.current) {
      // Wait for the save in flight; if it failed, report that instead of hammering.
      if (!(await inflight.current)) return false;
      return pending.current.size ? flushNow() : true;
    }
    if (!pending.current.size) return true;
    const batch = [...pending.current.values()];
    setState({ status: "saving" });
    const run = (async () => {
      try {
        const r = await saveLines(id, batch);
        for (const c of batch)
          if (pending.current.get(c.product) === c)
            pending.current.delete(c.product);
        sync();
        savedCb.current(r);
        setState({ status: "saved" });
        return true;
      } catch (error) {
        setState({ status: "error", error });
        return false;
      }
    })();
    inflight.current = run;
    const ok = await run;
    inflight.current = null;
    if (ok && pending.current.size) return flushNow();
    return ok;
  }, [id]);

  const queue = useCallback(
    (change: LineChange, delay = 700) => {
      const prev = pending.current.get(change.product);
      // A new object every time: the in-flight batch compares by identity.
      pending.current.set(change.product, { ...prev, ...change });
      sync();
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), delay);
    },
    [flush],
  );
  const discard = useCallback(() => {
    clearTimeout(timer.current);
    pending.current.clear();
    sync();
    setState({ status: "idle" });
  }, []);

  // Warn before closing the tab with unsaved counts.
  const dirty = unsaved > 0 || state.status === "saving";
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);
  // Leaving the page inside the app: send whatever is still queued.
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (pending.current.size)
        void saveLines(id, [...pending.current.values()]).catch(() => {});
    },
    [id],
  );
  // Back online after being offline: send what is queued. (Only on the transition, so a
  // validation error is never retried in a loop.)
  const online = useOnline();
  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current && pending.current.size) void flush();
    wasOnline.current = online;
  }, [online, flush]);
  // Phones: switching apps or locking the screen saves straight away.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden" && pending.current.size)
        void flush();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [flush]);

  return {
    queue,
    flush,
    discard,
    state,
    unsaved,
    pendingFor: (product: string) => pending.current.get(product),
  };
}

// ───────────── Counting screen (in progress) ─────────────

type ScanMessage = { kind: "error" | "ok"; text: string } | null;

function CountSheet({
  count,
  business,
  onRefresh,
}: {
  count: StockCountDetail;
  business: Business;
  onRefresh: () => void;
}) {
  const tenant = useClient((s) => s.tenant);
  const notify = useClient((s) => s.notify);
  const client = useQueryClient();
  const online = useOnline();
  const seeExpected = count.can.see_expected;
  const viewCost = count.can.view_cost;
  const canCount = count.can.count || count.can.manage;
  const [filter, setFilter] = useState<LineFilter>("all");
  const [category, setCategory] = useState("");
  const [page, setPage] = useState(1);
  const [scan, setScan] = useState("");
  const term = useDebounced(scan, 350);
  const [message, setMessage] = useState<ScanMessage>(null);
  const [scanning, setScanning] = useState(false);
  const [confirmAdd, setConfirmAdd] = useState<StockCountProduct | null>(null);
  const [lastScanned, setLastScanned] = useState<StockCountLine | null>(null);
  const [flash, setFlash] = useState<{ product: string; at: number } | null>(
    null,
  );
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [invalid, setInvalid] = useState<Record<string, string>>({});
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<
    Record<string, { line: StockCountLine; at: number }>
  >({});
  // Progress from the latest save; null → the count detail's own figure.
  const [savedProgress, setProgress] = useState<{
    total: number;
    counted: number;
  } | null>(null);
  const progress = savedProgress ?? count.progress;
  const [reviewing, setReviewing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const scanRef = useRef<HTMLInputElement>(null);
  const lastInputRef = useRef<HTMLInputElement>(null);
  // Codes wait here so a fast scanner never loses a scan while a lookup is running.
  const scanQueue = useRef<string[]>([]);
  const draining = useRef(false);
  // Products added during the count: once saved, the table reloads to show them.
  const added = useRef(new Map<string, StockCountLine>());
  // Newest saved line per product, readable from queued scans (which run in an older render).
  const savedRef = useRef(new Map<string, { line: StockCountLine; at: number }>());
  const { ref: printRef, ...printer } = usePrinter();
  const categories = useCategories();
  const showVariance = seeExpected;
  const effectiveFilter = !showVariance && filter === "variance" ? "all" : filter;
  // Plain typing filters the table; a scanner's Enter clears the box before this fires.
  const search = term;

  const lines = useQuery({
    queryKey: [
      countKeys.lines,
      tenant,
      count.public_id,
      effectiveFilter,
      search,
      category,
      page,
    ],
    queryFn: ({ signal }) =>
      getLines(
        count.public_id,
        {
          filter: effectiveFilter,
          search,
          category,
          page,
          per_page: LINES_PER_PAGE,
        },
        signal,
      ),
    placeholderData: (previous) => previous,
  });
  const fetchedAt = lines.dataUpdatedAt;

  const autosave = useCountAutosave(count.public_id, (r) => {
    const now = Date.now();
    for (const l of r.lines)
      savedRef.current.set(l.product.public_id, { line: l, at: now });
    setSaved((current) => {
      const next = { ...current };
      for (const l of r.lines) next[l.product.public_id] = { line: l, at: now };
      return next;
    });
    if (r.progress) setProgress(r.progress);
    setLastScanned((current) => {
      if (!current) return current;
      const fresh = r.lines.find(
        (l) => l.product.public_id === current.product.public_id,
      );
      return fresh ?? current;
    });
    // Newly added products are not in the fetched page yet.
    if (r.lines.filter((l) => added.current.delete(l.product.public_id)).length)
      client.invalidateQueries({ queryKey: [countKeys.lines] });
  });

  /** Server line merged with the newest saved copy (saved after the page was fetched). */
  const current = (line: StockCountLine): StockCountLine => {
    const s = saved[line.product.public_id];
    return s && s.at >= fetchedAt ? s.line : line;
  };
  /** The value the counter last entered (queued, else saved). */
  const countedOf = (line: StockCountLine) => {
    const p = autosave.pendingFor(line.product.public_id);
    return p ? p.counted_quantity : current(line).counted_quantity;
  };
  const noteOf = (line: StockCountLine) => {
    const p = autosave.pendingFor(line.product.public_id);
    return p && p.note !== undefined ? p.note : current(line).note;
  };

  function setCounted(line: StockCountLine, text: string) {
    const product = line.product.public_id;
    setDrafts((d) => ({ ...d, [product]: text }));
    if (!text.trim()) {
      setInvalid((v) => ({ ...v, [product]: "" }));
      return;
    }
    try {
      const value = parseCounted(text, line.product.type);
      setInvalid((v) => ({ ...v, [product]: "" }));
      if (!sameQty(value, countedOf(line)))
        autosave.queue({ product, counted_quantity: value });
    } catch (e) {
      setInvalid((v) => ({
        ...v,
        [product]: e instanceof Error ? e.message : "Check this number.",
      }));
    }
  }
  function endEdit(line: StockCountLine) {
    const product = line.product.public_id;
    // An empty box goes back to the saved value; "Recount" is the way to clear a count.
    if (!invalid[product])
      setDrafts((d) => {
        const next = { ...d };
        delete next[product];
        return next;
      });
  }
  function bump(line: StockCountLine, delta: bigint, base?: string | null) {
    const product = line.product.public_id;
    const next = bumpCounted(base !== undefined ? base : countedOf(line), delta);
    setDrafts((d) => {
      const n = { ...d };
      delete n[product];
      return n;
    });
    setInvalid((v) => ({ ...v, [product]: "" }));
    autosave.queue({ product, counted_quantity: next });
    return next;
  }
  function recount(line: StockCountLine) {
    const product = line.product.public_id;
    setDrafts((d) => {
      const n = { ...d };
      delete n[product];
      return n;
    });
    setInvalid((v) => ({ ...v, [product]: "" }));
    autosave.queue({ product, counted_quantity: null }, 0);
  }
  function setNote(line: StockCountLine, text: string) {
    const product = line.product.public_id;
    setNoteDrafts((d) => ({ ...d, [product]: text }));
    autosave.queue(
      {
        product,
        counted_quantity: countedOf(line),
        note: text.trim() || null,
      },
      1200,
    );
  }

  function focusScan() {
    requestAnimationFrame(() => scanRef.current?.focus());
  }
  function highlight(line: StockCountLine) {
    setLastScanned(line);
    setFlash({ product: line.product.public_id, at: Date.now() });
  }
  /** Enter in the scan box: clear it at once and queue the code (scanners are fast). */
  function onScan() {
    const code = scan.trim();
    if (!code) return;
    setScan("");
    scanQueue.current.push(code);
    void drainScans();
  }
  async function drainScans() {
    if (draining.current) return;
    draining.current = true;
    setScanning(true);
    try {
      while (scanQueue.current.length) {
        const code = scanQueue.current.shift()!;
        // A product outside the count waits for the add/skip answer; later codes wait too.
        if ((await handleCode(code)) === "paused") break;
      }
    } finally {
      draining.current = false;
      setScanning(false);
    }
  }
  async function handleCode(code: string): Promise<"done" | "paused"> {
    setMessage(null);
    try {
      const started = Date.now();
      const r = await lookupCode(count.public_id, code);
      const known =
        r.line ?? (r.product ? added.current.get(r.product.public_id) : undefined);
      if (known) {
        // The lookup is server truth unless a save finished after it started.
        const s = savedRef.current.get(known.product.public_id);
        const line = s && s.at >= started ? s.line : known;
        const queued = autosave.pendingFor(line.product.public_id);
        const base = queued ? queued.counted_quantity : line.counted_quantity;
        highlight(line);
        if (line.product.type === "standard") {
          const next = bump(line, 1000n, base);
          setMessage({
            kind: "ok",
            text: `${line.product.name}: ${qtyText(next)} counted`,
          });
          focusScan();
        } else {
          setMessage({
            kind: "ok",
            text: `${line.product.name} is sold by weight — enter the quantity.`,
          });
          requestAnimationFrame(() => lastInputRef.current?.focus());
        }
        return "done";
      }
      if (r.product) {
        if (!r.product.track_stock) {
          setMessage({
            kind: "error",
            text: `${r.product.name} doesn't track stock, so it can't be counted.`,
          });
          focusScan();
          return "done";
        }
        setConfirmAdd({
          public_id: r.product.public_id,
          name: r.product.name,
          sku: r.product.sku,
          type: r.product.type,
          barcode: null,
          category: null,
        });
        return "paused";
      }
      setMessage({
        kind: "error",
        text: `No product with barcode or SKU “${code}”.`,
      });
      // Typed text (not a scan) comes back selected, so the next scan replaces it.
      setScan((s) => s || code);
      requestAnimationFrame(() => scanRef.current?.select());
    } catch (e) {
      setMessage({
        kind: "error",
        text: `${code}: ${e instanceof Error ? e.message : "lookup failed."}`,
      });
      focusScan();
    }
    return "done";
  }
  /** After the add/skip answer, carry on with any codes scanned meanwhile. */
  function resumeScans() {
    focusScan();
    if (scanQueue.current.length) void drainScans();
  }
  function addScanned(product: StockCountProduct) {
    const line: StockCountLine = {
      product,
      expected_quantity: null,
      current_quantity: null,
      counted_quantity: null,
      counted_by: null,
      counted_at: null,
      variance_quantity: null,
      unit_cost: null,
      variance_value: null,
      note: null,
    };
    setConfirmAdd(null);
    added.current.set(product.public_id, line);
    highlight(line);
    if (product.type === "standard") {
      autosave.queue({ product: product.public_id, counted_quantity: "1.000" }, 0);
      setMessage({ kind: "ok", text: `${product.name} added with 1 counted.` });
      resumeScans();
    } else {
      setMessage({
        kind: "ok",
        text: `${product.name} added — enter the quantity.`,
      });
      requestAnimationFrame(() => lastInputRef.current?.focus());
      if (scanQueue.current.length) void drainScans();
    }
  }
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 1600);
    return () => clearTimeout(t);
  }, [flash]);

  async function printSheet() {
    printer.setError(undefined);
    setPreparing(true);
    try {
      await autosave.flush();
      const all = await allLines(count.public_id);
      printer.print({ mode: "sheet", lines: all });
    } catch (e) {
      printer.setError(e);
    } finally {
      setPreparing(false);
    }
  }
  async function openReview() {
    if (Object.values(invalid).some(Boolean)) {
      setMessage({
        kind: "error",
        text: "Fix the quantities marked in red before completing.",
      });
      return;
    }
    const ok = await autosave.flush();
    if (ok) setReviewing(true);
  }

  const rows = (lines.data?.data ?? []).map(current);
  const saveState = autosave.state;
  return (
    <>
      <section className="count-scan" aria-label="Scan or search">
        <ProgressBar counted={progress.counted} total={progress.total} />
        <form
          className="count-scan-row"
          onSubmit={(e) => {
            e.preventDefault();
            onScan();
          }}
        >
          <div className="input-icon">
            <ScanBarcode size={18} />
            <input
              ref={scanRef}
              autoFocus
              type="search"
              enterKeyHint="go"
              autoComplete="off"
              aria-label="Scan barcode or search products"
              placeholder="Scan or type barcode, SKU, name"
              value={scan}
              disabled={!canCount}
              onChange={(e) => {
                setScan(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <button className="button" disabled={!scan.trim() || !canCount}>
            {scanning ? "Finding…" : "Count"}
          </button>
        </form>
        <div className="count-scan-status">
          {message && (
            <span
              className={message.kind === "error" ? "danger-text" : "muted"}
              role={message.kind === "error" ? "alert" : "status"}
            >
              {message.text}
            </span>
          )}
          <SaveStatus
            state={saveState}
            unsaved={autosave.unsaved}
            online={online}
            onRetry={() => void autosave.flush()}
          />
        </div>
        {lastScanned && (
          <LastScanned
            line={current(lastScanned)}
            inputRef={lastInputRef}
            value={
              drafts[lastScanned.product.public_id] ??
              qtyText(countedOf(lastScanned))
            }
            error={invalid[lastScanned.product.public_id]}
            onChange={(t) => setCounted(lastScanned, t)}
            onBlur={() => endEdit(lastScanned)}
            onDone={() => {
              endEdit(lastScanned);
              focusScan();
            }}
            onBump={(d) => bump(lastScanned, d)}
            onClose={() => {
              setLastScanned(null);
              focusScan();
            }}
          />
        )}
      </section>
      {saveState.status === "error" && (
        <div className="alert error compact" role="alert">
          <span>
            Not saved: {errorMessage(saveState.error)} Your entries are kept on
            this screen.
          </span>
          <button
            type="button"
            className="text-button"
            onClick={() => void autosave.flush()}
          >
            Retry
          </button>
          {saveState.error instanceof ApiError &&
            saveState.error.status === 422 && (
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  autosave.discard();
                  setDrafts({});
                  setInvalid({});
                  setNoteDrafts({});
                  client.invalidateQueries({ queryKey: [countKeys.lines] });
                }}
              >
                Discard unsaved changes
              </button>
            )}
        </div>
      )}
      <div className="count-toolbar">
        <FilterTabs
          value={effectiveFilter}
          showVariance={showVariance}
          onChange={(f) => {
            setFilter(f);
            setPage(1);
          }}
        />
        <div className="row count-toolbar-actions">
          {!categories.error && !!categories.data?.length && (
            <label className="count-category">
              <span className="sr-only">Category</span>
              <select
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All categories</option>
                {categories.data.map((c) => (
                  <option key={c.public_id} value={c.public_id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            className="icon-button"
            aria-label="Refresh lines"
            title="Refresh"
            onClick={() => {
              lines.refetch();
              setProgress(null);
              onRefresh();
            }}
          >
            <RefreshCw size={17} className={lines.isFetching ? "spin" : ""} />
          </button>
        </div>
      </div>
      <ErrorBox error={lines.error} />
      <section className="panel count-lines">
        {lines.isPending ? (
          <Loading message="Loading items…" />
        ) : !rows.length ? (
          <div className="empty">
            <h3>
              {search
                ? `Nothing matches “${search}”.`
                : effectiveFilter === "uncounted"
                  ? "Everything has been counted."
                  : effectiveFilter === "counted"
                    ? "Nothing counted yet."
                    : effectiveFilter === "variance"
                      ? "No differences so far."
                      : "No items in this count."}
            </h3>
          </div>
        ) : (
          <>
            <LinesTable
              rows={rows}
              editable={canCount}
              seeExpected={seeExpected}
              viewCost={viewCost}
              flash={flash?.product}
              countedOf={countedOf}
              noteOf={noteOf}
              drafts={drafts}
              noteDrafts={noteDrafts}
              invalid={invalid}
              onCounted={setCounted}
              onEndEdit={endEdit}
              onNote={setNote}
              onRecount={recount}
              onEnter={() => focusScan()}
            />
            <Pager
              page={page}
              last={lines.data?.last_page ?? 1}
              busy={lines.isFetching}
              onPage={setPage}
            />
          </>
        )}
      </section>
      <ErrorBox error={printer.error} />
      <div className="row mt po-actions">
        <button
          type="button"
          className="button secondary"
          disabled={preparing}
          onClick={printSheet}
        >
          <Printer size={16} />
          {preparing ? "Preparing…" : "Print count sheet"}
        </button>
        {count.can.manage && (
          <>
            <button
              type="button"
              className="button"
              disabled={!online || saveState.status === "saving"}
              onClick={openReview}
            >
              <CheckCircle2 size={16} />
              Review &amp; complete
            </button>
            <button
              type="button"
              className="button secondary danger-button"
              disabled={!online}
              onClick={() => setCancelling(true)}
            >
              <Ban size={16} />
              Cancel count
            </button>
          </>
        )}
      </div>
      {printer.doc && (
        <div className="print-staging" aria-hidden="true">
          <StockCountSheet
            ref={printRef}
            mode={printer.doc.mode}
            count={{ ...count, progress }}
            lines={printer.doc.lines}
            business={business}
          />
        </div>
      )}
      <Modal
        open={!!confirmAdd}
        onOpenChange={(v) => {
          if (!v) {
            setConfirmAdd(null);
            resumeScans();
          }
        }}
        title="Add to this count?"
        description="This product isn't on the count yet. Adding it counts it like any other item."
      >
        {confirmAdd && (
          <>
            <p>
              <strong>{confirmAdd.name}</strong>
              <small className="table-subtext">{confirmAdd.sku}</small>
            </p>
            <div className="row mt">
              <button
                type="button"
                className="button secondary"
                onClick={() => {
                  setConfirmAdd(null);
                  resumeScans();
                }}
              >
                Don't add
              </button>
              <button
                type="button"
                className="button"
                autoFocus
                onClick={() => addScanned(confirmAdd)}
              >
                <Plus size={16} />
                Add {confirmAdd.name}
              </button>
            </div>
          </>
        )}
      </Modal>
      <Modal
        wide
        open={reviewing}
        onOpenChange={setReviewing}
        title={`Review ${count.number}`}
        description="Check the differences. Completing updates stock for every counted item — it can't be undone."
      >
        {reviewing && (
          <ReviewComplete
            count={count}
            business={business}
            onCompleted={(done) => {
              setReviewing(false);
              for (const key of [
                countKeys.list,
                countKeys.lines,
                "movements",
                "products",
                "pos-products",
                "purchase-products",
                "count-scope-products",
                "setup-checklist",
              ])
                client.invalidateQueries({ queryKey: [key] });
              client.setQueryData(
                [countKeys.detail, tenant, count.public_id],
                done,
              );
              notify(
                done.replayed
                  ? `${done.number} was already completed.`
                  : `${done.number} completed. Stock is updated.`,
              );
            }}
          />
        )}
      </Modal>
      <Modal
        open={cancelling}
        onOpenChange={setCancelling}
        title={`Cancel ${count.number}?`}
        description="Nothing counted so far will change stock. A cancelled count can't be reopened."
      >
        {cancelling && (
          <CancelCountForm
            count={count}
            onBack={() => setCancelling(false)}
            onCancelled={(done) => {
              autosave.discard();
              setCancelling(false);
              client.invalidateQueries({ queryKey: [countKeys.list] });
              client.setQueryData(
                [countKeys.detail, tenant, count.public_id],
                done,
              );
              notify(`${count.number} cancelled.`);
            }}
          />
        )}
      </Modal>
    </>
  );
}

function errorMessage(e: unknown) {
  if (e instanceof ApiError)
    return Object.values(e.errors).flat().join(" ") || e.message;
  return e instanceof Error ? e.message : "Something went wrong.";
}

function SaveStatus({
  state,
  unsaved,
  online,
  onRetry,
}: {
  state: SaveState;
  unsaved: number;
  online: boolean;
  onRetry: () => void;
}) {
  let body: ReactNode;
  if (state.status === "error")
    body = (
      <>
        <span className="danger-text">Not saved</span>{" "}
        <button type="button" className="text-button" onClick={onRetry}>
          Retry
        </button>
      </>
    );
  else if (state.status === "saving" || unsaved > 0)
    body = <span className="muted">Saving…</span>;
  else if (state.status === "saved")
    body = (
      <span className="count-saved">
        <CheckCircle2 size={14} /> All changes saved
      </span>
    );
  else body = null;
  return (
    <span className="count-save-status" aria-live="polite">
      {!online && <span className="danger-text">Offline · </span>}
      {body}
    </span>
  );
}

/** Big, thumb-friendly editor for the item just scanned (it may be on another page). */
function LastScanned({
  line,
  inputRef,
  value,
  error,
  onChange,
  onBlur,
  onDone,
  onBump,
  onClose,
}: {
  line: StockCountLine;
  inputRef: React.RefObject<HTMLInputElement | null>;
  value: string;
  error?: string;
  onChange: (t: string) => void;
  onBlur: () => void;
  onDone: () => void;
  onBump: (delta: bigint) => void;
  onClose: () => void;
}) {
  const whole = line.product.type === "standard";
  return (
    <div className="count-last" aria-label="Last scanned item">
      <div className="count-last-name">
        <strong>{line.product.name}</strong>
        <small>
          {[line.product.sku, line.product.barcode].filter(Boolean).join(" · ")}
        </small>
      </div>
      <div className="count-last-qty">
        {whole && (
          <button
            type="button"
            className="icon-button"
            aria-label={`One less ${line.product.name}`}
            onClick={() => onBump(-1000n)}
          >
            <Minus size={18} />
          </button>
        )}
        <input
          ref={inputRef}
          className="cell-input"
          inputMode={whole ? "numeric" : "decimal"}
          enterKeyHint="done"
          aria-label={`Counted quantity of ${line.product.name}`}
          aria-invalid={!!error}
          placeholder="Qty"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onDone();
            }
          }}
        />
        {whole && (
          <button
            type="button"
            className="icon-button"
            aria-label={`One more ${line.product.name}`}
            onClick={() => onBump(1000n)}
          >
            <Plus size={18} />
          </button>
        )}
        <button
          type="button"
          className="icon-button"
          aria-label="Close last scanned item"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </div>
      {error && <small className="danger-text count-last-error">{error}</small>}
    </div>
  );
}

function LinesTable({
  rows,
  editable,
  seeExpected,
  viewCost,
  flash,
  countedOf,
  noteOf,
  drafts,
  noteDrafts,
  invalid,
  onCounted,
  onEndEdit,
  onNote,
  onRecount,
  onEnter,
  closed = false,
}: {
  rows: StockCountLine[];
  editable: boolean;
  seeExpected: boolean;
  viewCost: boolean;
  flash?: string;
  countedOf: (l: StockCountLine) => string | null;
  noteOf: (l: StockCountLine) => string | null;
  drafts?: Record<string, string>;
  noteDrafts?: Record<string, string>;
  invalid?: Record<string, string>;
  onCounted?: (l: StockCountLine, text: string) => void;
  onEndEdit?: (l: StockCountLine) => void;
  onNote?: (l: StockCountLine, text: string) => void;
  onRecount?: (l: StockCountLine) => void;
  onEnter?: () => void;
  /** Completed/cancelled: show the frozen variance and value. */
  closed?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="responsive-table">
      <table className="khata-table count-table">
        <thead>
          <tr>
            <th>Product</th>
            {seeExpected && <th className="num">{closed ? "Expected" : "System"}</th>}
            <th className={editable ? "" : "num"}>Counted</th>
            {seeExpected && <th className="num">Difference</th>}
            {seeExpected && viewCost && <th className="num">Value</th>}
            <th>Note</th>
            {editable && (
              <th>
                <span className="sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((l) => {
            const product = l.product.public_id;
            const counted = countedOf(l);
            const changedLocally = !sameQty(counted, l.counted_quantity);
            // Before the first count the system figure is live (current); after, it's the snapshot.
            const base = l.expected_quantity ?? l.current_quantity;
            const diff =
              !changedLocally && l.variance_quantity !== null
                ? varianceOf(l.variance_quantity, "0")
                : varianceOf(counted, base);
            const value =
              !changedLocally && l.variance_value !== null
                ? l.variance_value
                : diff !== null
                  ? varianceValue(diff, l.unit_cost)
                  : null;
            const error = invalid?.[product];
            const whole = l.product.type === "standard";
            return (
              <tr
                key={product}
                className={[
                  flash === product ? "count-row-flash" : "",
                  counted === null ? "count-row-open" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                <td className="wrap" data-label="Product">
                  <strong className="count-name">{l.product.name}</strong>
                  <small>
                    {[l.product.sku, l.product.barcode, l.product.category]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                  {isSerialized(l.product) && (
                    <small className="serial-count-note">
                      {t("count.serialNote")}
                    </small>
                  )}
                </td>
                {seeExpected && (
                  <td className="num" data-label={closed ? "Expected" : "System"}>
                    {base === null ? "—" : qtyText(base)}
                    {!closed && l.expected_quantity === null && base !== null && (
                      <small>now</small>
                    )}
                  </td>
                )}
                <td data-label="Counted" className={editable ? "" : "num"}>
                  {editable ? (
                    <>
                      <input
                        className="cell-input"
                        inputMode={whole ? "numeric" : "decimal"}
                        enterKeyHint="next"
                        aria-label={`Counted quantity of ${l.product.name}`}
                        aria-invalid={!!error}
                        placeholder="—"
                        value={drafts?.[product] ?? qtyText(counted)}
                        onChange={(e) => onCounted?.(l, e.target.value)}
                        onBlur={() => onEndEdit?.(l)}
                        data-count-input
                        onKeyDown={(e) => {
                          if (e.key !== "Enter") return;
                          e.preventDefault();
                          onEndEdit?.(l);
                          // Enter walks down the sheet; after the last row, back to the scan box.
                          const next = e.currentTarget
                            .closest("tr")
                            ?.nextElementSibling?.querySelector<HTMLInputElement>(
                              "input[data-count-input]",
                            );
                          if (next) next.focus();
                          else onEnter?.();
                        }}
                      />
                      {error && <small className="danger-text">{error}</small>}
                    </>
                  ) : counted === null ? (
                    <span className="muted">Not counted</span>
                  ) : (
                    qtyText(counted)
                  )}
                </td>
                {seeExpected && (
                  <td
                    data-label="Difference"
                    className={`num ${diff !== null && diff > 0n ? "amount-down" : diff !== null && diff < 0n ? "amount-up" : ""}`}
                  >
                    {counted === null ? "—" : signedQty(diff)}
                  </td>
                )}
                {seeExpected && viewCost && (
                  <td className="num" data-label="Value">
                    {counted === null || value === null
                      ? "—"
                      : signedMoney(value)}
                  </td>
                )}
                <td data-label="Note">
                  {editable ? (
                    <input
                      className="cell-input count-note"
                      maxLength={255}
                      aria-label={`Note for ${l.product.name}`}
                      placeholder="Note"
                      value={noteDrafts?.[product] ?? noteOf(l) ?? ""}
                      onChange={(e) => onNote?.(l, e.target.value)}
                    />
                  ) : (
                    <span className="wrap-text">{noteOf(l) ?? ""}</span>
                  )}
                  {l.counted_by && (
                    <small className="table-subtext">
                      Counted by {l.counted_by}
                    </small>
                  )}
                </td>
                {editable && (
                  <td className="count-actions">
                    {counted !== null && (
                      <button
                        type="button"
                        className="text-button"
                        aria-label={`Recount ${l.product.name}`}
                        title="Clear this count and count again"
                        onClick={() => onRecount?.(l)}
                      >
                        <RotateCcw size={14} /> Recount
                      </button>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ───────────── Review & complete ─────────────

function ReviewComplete({
  count,
  business,
  onCompleted,
}: {
  count: StockCountDetail;
  business: Business;
  onCompleted: (count: StockCountDetail) => void;
}) {
  const { t } = useI18n();
  const tenant = useClient((s) => s.tenant);
  const online = useOnline();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const attempt = useRef<Attempt>(null);
  const lock = useRef(false);
  // Fresh numbers: the summary is computed live from what was just saved.
  const live = useQuery({
    queryKey: [countKeys.detail, tenant, count.public_id, "review"],
    queryFn: ({ signal }) => getCount(count.public_id, signal),
    gcTime: 0,
  });
  const differences = useQuery({
    queryKey: [countKeys.lines, tenant, count.public_id, "review-variance"],
    queryFn: ({ signal }) =>
      allLines(count.public_id, { filter: "variance" }, signal),
    gcTime: 0,
  });
  const detail = live.data ?? count;
  const summary = detail.summary;
  // A quantity-only count can't say which IMEI / serial is missing: the server refuses
  // to complete while a serial item has a difference.
  const serialDiffs = (differences.data ?? []).filter((l) => {
    if (!isSerialized(l.product)) return false;
    const v =
      l.variance_quantity !== null
        ? varianceOf(l.variance_quantity, "0")
        : varianceOf(l.counted_quantity, l.expected_quantity ?? l.current_quantity);
    return v !== null && v !== 0n;
  });
  const serialBlocked =
    error instanceof ApiError &&
    Object.values(error.errors)
      .flat()
      .some((m) => /serial/i.test(m));
  const viewCost = detail.can.view_cost;
  const counted = summary?.counted ?? detail.progress.counted;
  const uncounted =
    summary?.uncounted ?? detail.progress.total - detail.progress.counted;
  async function complete() {
    if (lock.current) return;
    setError(undefined);
    try {
      if (!online) throw new Error("Completing a count needs a connection.");
      if (!counted)
        throw new Error("Count at least one item before completing.");
      const body = { note: note.trim() || null };
      lock.current = true;
      setBusy(true);
      const done = await completeCount(count.public_id, {
        ...body,
        idempotency_key: attemptKey(attempt, { id: count.public_id, ...body }),
      });
      attempt.current = null;
      onCompleted(done);
    } catch (e) {
      setError(e);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <section aria-label="Review stock count">
      <ErrorBox error={live.error} />
      {live.isPending ? (
        <Loading message="Adding up the count…" />
      ) : (
        <SummaryCards
          summary={summary}
          progress={detail.progress}
          currency={business.currency}
          viewCost={viewCost}
        />
      )}
      {uncounted > 0 && (
        <div className="alert warn compact" role="status">
          {uncounted.toLocaleString()} item{uncounted === 1 ? "" : "s"} not
          counted — {uncounted === 1 ? "its" : "their"} stock will stay
          unchanged.
        </div>
      )}
      <h3 className="mt">Differences</h3>
      <ErrorBox error={differences.error} />
      {differences.isPending ? (
        <Loading message="Loading differences…" />
      ) : !differences.data?.length ? (
        <p className="muted">
          No differences — every counted item matches the system.
        </p>
      ) : (
        <div className="count-review-lines">
          <LinesTable
            rows={differences.data}
            editable={false}
            seeExpected
            viewCost={viewCost}
            countedOf={(l) => l.counted_quantity}
            noteOf={(l) => l.note}
          />
        </div>
      )}
      <label>
        Completion note (optional)
        <textarea
          rows={2}
          maxLength={1000}
          value={note}
          placeholder="Recounted shortages twice"
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      {!!serialDiffs.length && !serialBlocked && (
        <div className="alert warn compact" role="status">
          {t("count.serialWarn", {
            names: serialDiffs.map((l) => l.product.name).join(", "),
          })}
        </div>
      )}
      {serialBlocked ? (
        <div className="alert error serial-blocked" role="alert">
          <div>
            <strong>{t("count.serialBlockedTitle")}</strong>
            <p>{Object.values(error.errors).flat().join(" ")}</p>
            <p>{t("count.serialBlockedHelp")}</p>
            <Link to="/catalog">{t("count.openCatalog")}</Link>
          </div>
        </div>
      ) : (
        <ErrorBox error={error} />
      )}
      <button
        type="button"
        className="button full mt"
        disabled={busy || !online || live.isPending || !counted}
        onClick={complete}
      >
        <CheckCircle2 size={17} />
        {busy ? "Completing…" : "Complete count & update stock"}
      </button>
    </section>
  );
}

function CancelCountForm({
  count,
  onCancelled,
  onBack,
}: {
  count: StockCountDetail;
  onCancelled: (count: StockCountDetail) => void;
  onBack: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setError(undefined);
        const text = reason.trim();
        if (text.length < 3 || text.length > 500) {
          setError(new Error("Write a reason of 3–500 characters."));
          return;
        }
        setBusy(true);
        try {
          onCancelled(await cancelCount(count.public_id, text));
        } catch (err) {
          setError(err);
        } finally {
          setBusy(false);
        }
      }}
    >
      <ErrorBox error={error} />
      <label>
        Reason for cancelling
        <input
          required
          minLength={3}
          maxLength={500}
          autoFocus
          value={reason}
          placeholder="Started in the wrong stockroom"
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <div className="row mt">
        <button type="button" className="button secondary" onClick={onBack}>
          Keep counting
        </button>
        <button className="button danger-button" disabled={busy}>
          {busy ? "Cancelling…" : "Cancel count"}
        </button>
      </div>
    </form>
  );
}

// ───────────── Closed count: variance report ─────────────

function CountReport({
  count,
  business,
}: {
  count: StockCountDetail;
  business: Business;
}) {
  const tenant = useClient((s) => s.tenant);
  const seeExpected = count.can.see_expected;
  const viewCost = count.can.view_cost;
  const [filter, setFilter] = useState<LineFilter>(
    count.status === "completed" && seeExpected ? "variance" : "all",
  );
  const [search, setSearch] = useState("");
  const term = useDebounced(search, 300);
  const [page, setPage] = useState(1);
  const [preparing, setPreparing] = useState(false);
  const { ref: printRef, ...printer } = usePrinter();
  const effectiveFilter = !seeExpected && filter === "variance" ? "all" : filter;
  const lines = useQuery({
    queryKey: [
      countKeys.lines,
      tenant,
      count.public_id,
      effectiveFilter,
      term,
      page,
    ],
    queryFn: ({ signal }) =>
      getLines(
        count.public_id,
        { filter: effectiveFilter, search: term, page, per_page: LINES_PER_PAGE },
        signal,
      ),
    placeholderData: (previous) => previous,
  });
  async function print() {
    printer.setError(undefined);
    setPreparing(true);
    try {
      const all = await allLines(count.public_id, {
        filter: seeExpected ? "variance" : "counted",
      });
      printer.print({ mode: "report", lines: all });
    } catch (e) {
      printer.setError(e);
    } finally {
      setPreparing(false);
    }
  }
  return (
    <>
      <section className="mt">
        <SummaryCards
          summary={count.summary}
          progress={count.progress}
          currency={business.currency}
          viewCost={viewCost}
        />
      </section>
      <div className="count-toolbar">
        <FilterTabs
          value={effectiveFilter}
          showVariance={seeExpected}
          onChange={(f) => {
            setFilter(f);
            setPage(1);
          }}
        />
        <label className="count-category">
          <span className="sr-only">Search items</span>
          <input
            type="search"
            placeholder="Search name, SKU or barcode"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </label>
      </div>
      <ErrorBox error={lines.error} />
      <section className="panel count-lines">
        {lines.isPending ? (
          <Loading message="Loading items…" />
        ) : !lines.data?.data.length ? (
          <div className="empty">
            <h3>
              {effectiveFilter === "variance"
                ? "No differences — every counted item matched."
                : "No items to show."}
            </h3>
          </div>
        ) : (
          <>
            <LinesTable
              closed
              rows={lines.data.data}
              editable={false}
              seeExpected={seeExpected}
              viewCost={viewCost}
              countedOf={(l) => l.counted_quantity}
              noteOf={(l) => l.note}
            />
            <Pager
              page={page}
              last={lines.data.last_page}
              busy={lines.isFetching}
              onPage={setPage}
            />
          </>
        )}
      </section>
      <ErrorBox error={printer.error} />
      <div className="row mt po-actions">
        <button
          type="button"
          className="button secondary"
          disabled={preparing}
          onClick={print}
        >
          <Printer size={16} />
          {preparing ? "Preparing…" : "Print variance report"}
        </button>
      </div>
      {printer.doc && (
        <div className="print-staging" aria-hidden="true">
          <StockCountSheet
            ref={printRef}
            mode={printer.doc.mode}
            count={count}
            lines={printer.doc.lines}
            business={business}
          />
        </div>
      )}
    </>
  );
}
