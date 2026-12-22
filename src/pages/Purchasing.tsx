import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Ban, PackageCheck, Pencil, Plus, Send } from "lucide-react";
import { useOperations } from "../hooks/useOperations";
import { ApiError, json, useClient } from "../lib/api";
import { attemptKey, ops, query } from "../lib/operations";
import type { OpsSetup, Page } from "../lib/operations";
import { formatted } from "../lib/decimal";
import { entryTime, scaledOr0, useOnline } from "../lib/ledger";
import {
  buildLines,
  branchOf,
  warehouseOf,
  poStatusLabels,
  purchasingAccess,
  qty,
  unwrap,
} from "../lib/purchasing";
import type {
  DraftLine,
  GoodsReceipt,
  GoodsReceiptRow,
  PurchaseOrder,
  PurchaseOrderRow,
  PurchaseOrderStatus,
} from "../lib/purchasing";
import { LinesEditor, SupplierPicker } from "../components/PurchaseLines";
import type { SupplierChoice } from "../components/PurchaseLines";
import { GoodsReceiptForm, GoodsReceiptView } from "../components/GoodsReceipt";
import { ModuleOff } from "../components/ModuleOff";
import { ErrorBox, Loading, Modal, PageTitle } from "../components/ui";

type Business = { name: string; currency: string; timezone: string };
type Attempt = { fingerprint: string; key: string } | null;
type Tab = "orders" | "receipts";

/**
 * Purchasing (kharidari): one route, two tabs — "Purchase orders" (optional planning
 * documents) and "Goods received" (the stock-adding receipts, with or without an order).
 * The tab lives in the URL (?tab=receipts) so it survives reloads and can be linked.
 */
export function PurchasingPage() {
  const o = useOperations();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const access = purchasingAccess(o.setup.data, o.business.permissions);
  const tabs: [Tab, string][] = [
    ...(access.create || access.receive
      ? [["orders", "Purchase orders"] as [Tab, string]]
      : []),
    ...(access.receive
      ? [["receipts", "Goods received"] as [Tab, string]]
      : []),
  ];
  const wanted = params.get("tab") === "receipts" ? "receipts" : "orders";
  const tab = tabs.some(([k]) => k === wanted) ? wanted : tabs[0]?.[0];
  const [orderForm, setOrderForm] = useState<PurchaseOrder | "new" | null>(
    null,
  );
  const [orderDetail, setOrderDetail] = useState<string | null>(null);
  const [receiving, setReceiving] = useState<{ order?: PurchaseOrder } | null>(
    null,
  );
  const [receiptView, setReceiptView] = useState<{
    id?: string;
    receipt?: GoodsReceipt;
  } | null>(null);
  if (o.setup.error) return <ErrorBox error={o.setup.error} />;
  if (o.setup.isPending || !o.setup.data) return <Loading />;
  const setup = o.setup.data;
  const business: Business = {
    name: o.business.tenant.name,
    currency: o.business.tenant.currency,
    timezone: o.business.tenant.timezone,
  };
  const createBranches = access.branchesFor("purchases.create");
  const receiveBranches = access.branchesFor("purchases.receive");
  const refresh = () => {
    for (const key of [
      "purchase-orders",
      "purchase-order",
      "goods-receipts",
      "suppliers",
      "supplier-ledger",
      "products",
      "operations-bootstrap",
    ])
      client.invalidateQueries({ queryKey: [key] });
  };
  return (
    <>
      <PageTitle
        title="Buying stock, start to finish."
        description="Order from suppliers when you want to plan ahead, then record goods as they arrive. Receiving adds stock straight away."
        action={
          (access.create || access.receive) && (
            <div className="row">
              {access.create && (
                <button
                  className="button secondary"
                  disabled={!createBranches.length}
                  onClick={() => setOrderForm("new")}
                >
                  <Plus size={17} />
                  New purchase order
                </button>
              )}
              {access.receive && (
                <button
                  className="button"
                  disabled={!receiveBranches.length}
                  onClick={() => setReceiving({})}
                >
                  <PackageCheck size={17} />
                  New goods receipt
                </button>
              )}
            </div>
          )
        }
      />
      {!access.purchases ? (
        <ModuleOff
          name="Purchasing"
          note="Purchasing adds purchase orders and goods receipts. It needs Suppliers and Inventory on too."
        />
      ) : !tab ? (
        <div className="alert" role="status">
          Your role does not include purchasing permissions. Ask the business
          owner for access.
        </div>
      ) : (
        <>
          <div className="tabs" role="tablist" aria-label="Purchasing sections">
            {tabs.map(([key, label]) => (
              <button
                key={key}
                role="tab"
                aria-selected={tab === key}
                className={tab === key ? "active" : ""}
                onClick={() =>
                  setParams(key === "orders" ? {} : { tab: key }, {
                    replace: true,
                  })
                }
              >
                {label}
              </button>
            ))}
          </div>
          {tab === "orders" ? (
            <OrdersList
              setup={setup}
              business={business}
              onOpen={setOrderDetail}
            />
          ) : (
            <ReceiptsList
              setup={setup}
              business={business}
              onOpen={(id) => setReceiptView({ id })}
            />
          )}
        </>
      )}
      <Modal
        wide
        open={!!orderForm}
        onOpenChange={(v) => {
          if (!v) setOrderForm(null);
        }}
        title={
          orderForm && orderForm !== "new"
            ? `Edit draft ${orderForm.number}`
            : "New purchase order"
        }
        description="A draft can be changed until you place it. Placing it doesn't change stock or what you owe."
      >
        {orderForm && (
          <OrderForm
            key={orderForm === "new" ? "new" : orderForm.public_id}
            setup={setup}
            business={business}
            branches={createBranches}
            order={orderForm === "new" ? undefined : orderForm}
            onSaved={(doc) => {
              refresh();
              setOrderForm(null);
              setOrderDetail(doc.public_id);
            }}
            onStale={(id) => {
              client.invalidateQueries({ queryKey: ["purchase-order"] });
              setOrderForm(null);
              setOrderDetail(id);
            }}
          />
        )}
      </Modal>
      <Modal
        wide
        open={!!orderDetail}
        onOpenChange={(v) => {
          if (!v) setOrderDetail(null);
        }}
        title="Purchase order"
        description="What was ordered, what has arrived so far, and the receipts posted against it."
      >
        {orderDetail && (
          <OrderDetail
            id={orderDetail}
            setup={setup}
            business={business}
            canCreate={(branch) =>
              createBranches.some((b) => b.public_id === branch)
            }
            canReceive={(branch) =>
              receiveBranches.some((b) => b.public_id === branch)
            }
            onChanged={refresh}
            onEdit={(order) => {
              setOrderDetail(null);
              setOrderForm(order);
            }}
            onReceive={(order) => {
              setOrderDetail(null);
              setReceiving({ order });
            }}
            onOpenReceipt={
              access.receive
                ? (id) => {
                    setOrderDetail(null);
                    setReceiptView({ id });
                  }
                : undefined
            }
          />
        )}
      </Modal>
      <Modal
        wide
        open={!!receiving}
        onOpenChange={(v) => {
          if (!v) setReceiving(null);
        }}
        title={
          receiving?.order
            ? `Receive goods · ${receiving.order.number}`
            : "New goods receipt"
        }
        description="Record what actually arrived. Stock goes up and the supplier balance is updated as soon as you post."
      >
        {receiving && (
          <GoodsReceiptForm
            key={receiving.order?.public_id ?? "standalone"}
            setup={setup}
            business={business}
            branches={receiveBranches}
            order={receiving.order}
            onPosted={(receipt) => {
              refresh();
              setReceiving(null);
              setReceiptView({ receipt });
            }}
          />
        )}
      </Modal>
      <Modal
        wide
        open={!!receiptView}
        onOpenChange={(v) => {
          if (!v) setReceiptView(null);
        }}
        title={
          receiptView?.receipt
            ? "Goods receipt posted"
            : "Goods receipt"
        }
        description="Stock was added when this receipt was posted. Print it for your records or to file with the supplier's bill."
      >
        {receiptView && (
          <GoodsReceiptView
            id={receiptView.id}
            receipt={receiptView.receipt}
            setup={setup}
            business={business}
            onDone={() => setReceiptView(null)}
          />
        )}
      </Modal>
    </>
  );
}

function useSearchTerm() {
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setTerm(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  return { search, setSearch, term };
}

function StatusPill({ status }: { status: PurchaseOrderStatus }) {
  return (
    <span className={`po-status po-status-${status}`}>
      {poStatusLabels[status] ?? status}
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

function OrdersList({
  setup,
  business,
  onOpen,
}: {
  setup: OpsSetup;
  business: Business;
  onOpen: (id: string) => void;
}) {
  const tenant = useClient((s) => s.tenant);
  const [status, setStatus] = useState<PurchaseOrderStatus | "">("");
  const [supplier, setSupplier] = useState<SupplierChoice | null>(null);
  const [branch, setBranch] = useState("");
  const { search, setSearch, term } = useSearchTerm();
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: [
      "purchase-orders",
      tenant,
      status,
      supplier?.public_id,
      branch,
      term,
      page,
    ],
    queryFn: ({ signal }) =>
      ops<Page<PurchaseOrderRow>>(
        "purchase-orders?" +
          query({
            status,
            supplier: supplier?.public_id,
            branch,
            q: term,
            page,
          }),
        { signal },
      ),
    placeholderData: (previous) => previous,
  });
  return (
    <>
      <div className="purchase-filters">
        <label>
          Status
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as typeof status);
              setPage(1);
            }}
          >
            <option value="">All statuses</option>
            {Object.entries(poStatusLabels).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <SupplierPicker
          anyLabel="All suppliers"
          value={supplier}
          onChange={(v) => {
            setSupplier(v);
            setPage(1);
          }}
        />
        {setup.branches.length > 1 && (
          <label>
            Branch
            <select
              value={branch}
              onChange={(e) => {
                setBranch(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All branches</option>
              {setup.branches.map((b) => (
                <option key={b.public_id} value={b.public_id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="grow">
          Search orders
          <input
            type="search"
            placeholder="Order number or reference"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </label>
      </div>
      <ErrorBox error={list.error} />
      <section className="panel">
        {list.isPending ? (
          <Loading />
        ) : !list.data?.data.length ? (
          <div className="empty">
            <h3>No purchase orders{status || term ? " match" : " yet"}.</h3>
            <p>
              Orders are optional — for everyday buys you can go straight to a
              goods receipt.
            </p>
          </div>
        ) : (
          <>
            <div className="responsive-table">
              <table className="khata-table">
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Supplier</th>
                    <th>Branch</th>
                    <th>Status</th>
                    <th>Expected</th>
                    <th className="num">Ordered value</th>
                    <th className="num">Received value</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.data.map((r) => (
                    <tr key={r.public_id}>
                      <td>
                        {r.number}
                        <small>
                          {entryTime(r.created_at, business.timezone)}
                          {r.reference ? ` · ${r.reference}` : ""}
                        </small>
                      </td>
                      <td className="wrap">{r.supplier.name}</td>
                      <td>{branchOf(r, setup.branches).name}</td>
                      <td>
                        <StatusPill status={r.status} />
                      </td>
                      <td>{r.expected_date ?? "—"}</td>
                      <td className="num">{r.total_ordered}</td>
                      <td className="num">{r.total_received_value}</td>
                      <td>
                        <button
                          className="text-button"
                          aria-label={`View order ${r.number}`}
                          onClick={() => onOpen(r.public_id)}
                        >
                          View
                        </button>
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
              onPage={setPage}
            />
          </>
        )}
      </section>
    </>
  );
}

function ReceiptsList({
  setup,
  business,
  onOpen,
}: {
  setup: OpsSetup;
  business: Business;
  onOpen: (id: string) => void;
}) {
  const tenant = useClient((s) => s.tenant);
  const [supplier, setSupplier] = useState<SupplierChoice | null>(null);
  const [branch, setBranch] = useState("");
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: ["goods-receipts", tenant, supplier?.public_id, branch, page],
    queryFn: ({ signal }) =>
      ops<Page<GoodsReceiptRow>>(
        "goods-receipts?" +
          query({ supplier: supplier?.public_id, branch, page }),
        { signal },
      ),
    placeholderData: (previous) => previous,
  });
  return (
    <>
      <div className="purchase-filters">
        <SupplierPicker
          anyLabel="All suppliers"
          value={supplier}
          onChange={(v) => {
            setSupplier(v);
            setPage(1);
          }}
        />
        {setup.branches.length > 1 && (
          <label>
            Branch
            <select
              value={branch}
              onChange={(e) => {
                setBranch(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All branches</option>
              {setup.branches.map((b) => (
                <option key={b.public_id} value={b.public_id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <ErrorBox error={list.error} />
      <section className="panel">
        {list.isPending ? (
          <Loading />
        ) : !list.data?.data.length ? (
          <div className="empty">
            <h3>No goods received yet.</h3>
            <p>
              Use “New goods receipt” when stock arrives — with or without a
              purchase order.
            </p>
          </div>
        ) : (
          <>
            <div className="responsive-table">
              <table className="khata-table">
                <thead>
                  <tr>
                    <th>Receipt</th>
                    <th>Supplier</th>
                    <th>Branch</th>
                    <th>Order</th>
                    <th className="num">Total</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.data.map((r) => (
                    <tr key={r.public_id}>
                      <td>
                        {r.number}
                        <small>{entryTime(r.created_at, business.timezone)}</small>
                      </td>
                      <td className="wrap">{r.supplier.name}</td>
                      <td>{branchOf(r, setup.branches).name}</td>
                      <td>{r.purchase_order?.number ?? "—"}</td>
                      <td className="num">
                        {business.currency} {r.total}
                      </td>
                      <td>
                        <button
                          className="text-button"
                          aria-label={`View goods receipt ${r.number}`}
                          onClick={() => onOpen(r.public_id)}
                        >
                          View
                        </button>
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
              onPage={setPage}
            />
          </>
        )}
      </section>
    </>
  );
}

function OrderDetail({
  id,
  setup,
  business,
  canCreate,
  canReceive,
  onChanged,
  onEdit,
  onReceive,
  onOpenReceipt,
}: {
  id: string;
  setup: OpsSetup;
  business: Business;
  canCreate: (branch: string) => boolean;
  canReceive: (branch: string) => boolean;
  onChanged: () => void;
  onEdit: (order: PurchaseOrder) => void;
  onReceive: (order: PurchaseOrder) => void;
  onOpenReceipt?: (id: string) => void;
}) {
  const tenant = useClient((s) => s.tenant);
  const notify = useClient((s) => s.notify);
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [cancelling, setCancelling] = useState(false);
  const doc = useQuery({
    queryKey: ["purchase-order", tenant, id],
    queryFn: async ({ signal }) =>
      unwrap<PurchaseOrder>(
        await ops<unknown>(`purchase-orders/${id}`, { signal }),
        "purchase_order",
      ),
  });
  if (doc.error) return <ErrorBox error={doc.error} />;
  if (!doc.data) return <Loading message="Loading order…" />;
  const order = doc.data;
  const branch = branchOf(order, setup.branches);
  const warehouse = warehouseOf(order, setup.warehouses);
  const editable = order.status === "draft";
  const cancellable = ["draft", "ordered", "partially_received"].includes(
    order.status,
  );
  const receivable = ["ordered", "partially_received"].includes(order.status);
  const mayCreate = canCreate(branch.id);
  const mayReceive = canReceive(branch.id);
  async function placeOrder() {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await ops(`purchase-orders/${order.public_id}/place`, json("POST", {}));
      notify(`Order ${order.number} placed.`);
      await doc.refetch();
      onChanged();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label={`Purchase order ${order.number}`}>
      <div className="po-header">
        <div>
          <h3>{order.number}</h3>
          <StatusPill status={order.status} />
        </div>
        <dl className="po-facts">
          <div>
            <dt>Supplier</dt>
            <dd>{order.supplier.name}</dd>
          </div>
          <div>
            <dt>Branch · stockroom</dt>
            <dd>
              {branch.name}
              {warehouse.name !== "—" ? ` · ${warehouse.name}` : ""}
            </dd>
          </div>
          <div>
            <dt>Expected</dt>
            <dd>{order.expected_date ?? "—"}</dd>
          </div>
          <div>
            <dt>Your reference</dt>
            <dd>{order.reference ?? "—"}</dd>
          </div>
        </dl>
      </div>
      {order.note && <p className="muted">Note: {order.note}</p>}
      {order.status === "cancelled" && (
        <div className="alert warn compact" role="status">
          Cancelled
          {order.cancelled_at
            ? ` on ${entryTime(order.cancelled_at, business.timezone)}`
            : ""}
          {order.cancel_reason ? `: ${order.cancel_reason}` : "."} Goods
          already received against it stay recorded.
        </div>
      )}
      <ErrorBox error={error} />
      <div className="responsive-table">
        <table className="khata-table">
          <thead>
            <tr>
              <th>Product</th>
              <th className="num">Ordered</th>
              <th className="num">Received</th>
              <th className="num">Remaining</th>
              <th className="num">Unit cost</th>
              <th className="num">Line total</th>
            </tr>
          </thead>
          <tbody>
            {order.lines.map((l) => {
              const remaining =
                scaledOr0(l.quantity_ordered, 3) -
                scaledOr0(l.quantity_received, 3);
              return (
                <tr key={l.public_id}>
                  <td className="wrap">
                    {l.product.name}
                    <small>{l.product.sku}</small>
                  </td>
                  <td className="num">{qty(l.quantity_ordered)}</td>
                  <td className="num">{qty(l.quantity_received)}</td>
                  <td className="num">
                    {remaining > 0n ? qty(remaining) : "0"}
                    {remaining < 0n && <small>+{qty(-remaining)} extra</small>}
                  </td>
                  <td className="num">{l.unit_cost}</td>
                  <td className="num">{l.line_total}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="lines-total">
        Ordered {business.currency} {order.total_ordered} · received{" "}
        {business.currency} {order.total_received_value}
      </p>
      <h3 className="mt">Goods received against this order</h3>
      {!order.goods_receipts.length ? (
        <p className="muted">Nothing received yet.</p>
      ) : (
        <ul className="grn-links">
          {order.goods_receipts.map((g) => (
            <li key={g.public_id}>
              {onOpenReceipt ? (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => onOpenReceipt(g.public_id)}
                >
                  {g.number}
                </button>
              ) : (
                g.number
              )}{" "}
              <small className="muted">
                {entryTime(g.created_at, business.timezone)}
              </small>
            </li>
          ))}
        </ul>
      )}
      <div className="row mt po-actions">
        {editable && mayCreate && (
          <button
            type="button"
            className="button secondary"
            onClick={() => onEdit(order)}
          >
            <Pencil size={16} />
            Edit draft
          </button>
        )}
        {editable && mayCreate && (
          <button
            type="button"
            className="button"
            disabled={busy || !online}
            onClick={placeOrder}
          >
            <Send size={16} />
            {busy ? "Placing…" : "Place order"}
          </button>
        )}
        {receivable && mayReceive && (
          <button
            type="button"
            className="button"
            disabled={!online}
            onClick={() => onReceive(order)}
          >
            <PackageCheck size={16} />
            Receive goods
          </button>
        )}
        {cancellable && mayCreate && (
          <button
            type="button"
            className="button secondary danger-button"
            disabled={busy || !online}
            onClick={() => setCancelling(true)}
          >
            <Ban size={16} />
            Cancel order
          </button>
        )}
      </div>
      <Modal
        open={cancelling}
        onOpenChange={setCancelling}
        title={`Cancel ${order.number}?`}
        description="No more goods can be received against a cancelled order. Receipts already posted stay as they are."
      >
        <CancelForm
          order={order}
          onCancelled={async () => {
            setCancelling(false);
            notify(`Order ${order.number} cancelled.`);
            await doc.refetch();
            onChanged();
          }}
          onBack={() => setCancelling(false)}
        />
      </Modal>
    </section>
  );
}

function CancelForm({
  order,
  onCancelled,
  onBack,
}: {
  order: PurchaseOrder;
  onCancelled: () => void;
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
        if (text.length < 5 || text.length > 500) {
          setError(new Error("Write a reason of 5–500 characters."));
          return;
        }
        setBusy(true);
        try {
          await ops(
            `purchase-orders/${order.public_id}/cancel`,
            json("POST", { reason: text }),
          );
          onCancelled();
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
          minLength={5}
          maxLength={500}
          autoFocus
          value={reason}
          placeholder="Supplier can't deliver"
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <div className="row mt">
        <button type="button" className="button secondary" onClick={onBack}>
          Keep order
        </button>
        <button className="button danger-button" disabled={busy}>
          {busy ? "Cancelling…" : "Cancel order"}
        </button>
      </div>
    </form>
  );
}

function OrderForm({
  setup,
  business,
  branches,
  order,
  onSaved,
  onStale,
}: {
  setup: OpsSetup;
  business: Business;
  /** Branches where the user holds `purchases.create`. */
  branches: { public_id: string; name: string }[];
  order?: PurchaseOrder;
  onSaved: (doc: PurchaseOrder) => void;
  onStale: (id: string) => void;
}) {
  const online = useOnline();
  const [supplier, setSupplier] = useState<SupplierChoice | null>(
    order?.supplier ?? null,
  );
  const [branch, setBranch] = useState(() => {
    const fromOrder = order ? branchOf(order, setup.branches).id : "";
    if (branches.some((b) => b.public_id === fromOrder)) return fromOrder;
    const shiftBranch = setup.shift?.branch;
    return branches.some((b) => b.public_id === shiftBranch)
      ? shiftBranch!
      : (branches[0]?.public_id ?? "");
  });
  const firstWarehouse = (b: string) =>
    setup.warehouses.find((w) => w.branch === b)?.public_id ?? "";
  const [warehouse, setWarehouse] = useState(() => {
    const fromOrder = order ? warehouseOf(order, setup.warehouses).id : "";
    return setup.warehouses.some(
      (w) => w.public_id === fromOrder && w.branch === branch,
    )
      ? fromOrder
      : firstWarehouse(branch);
  });
  const [expected, setExpected] = useState(order?.expected_date ?? "");
  const [reference, setReference] = useState(order?.reference ?? "");
  const [note, setNote] = useState(order?.note ?? "");
  const [lines, setLines] = useState<DraftLine[]>(
    () =>
      order?.lines.map((l) => ({
        key: l.public_id,
        product: l.product,
        quantity: qty(l.quantity_ordered),
        unit_cost: l.unit_cost,
      })) ?? [],
  );
  const [error, setError] = useState<unknown>();
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const attempt = useRef<Attempt>(null);
  const lock = useRef(false);
  async function submit() {
    if (lock.current) return;
    setError(undefined);
    try {
      if (!online) throw new Error("Saving an order needs a connection.");
      if (!supplier) throw new Error("Choose the supplier.");
      if (!branch || !warehouse)
        throw new Error("Choose the branch and stockroom the goods are for.");
      const built = buildLines(lines, false);
      const body = {
        supplier: supplier.public_id,
        branch,
        warehouse,
        expected_date: expected || null,
        reference: reference.trim() || null,
        note: note.trim() || null,
        lines: built.lines,
        ...(order ? { version: order.version } : {}),
      };
      lock.current = true;
      setBusy(true);
      const result = await ops<unknown>(
        order ? `purchase-orders/${order.public_id}` : "purchase-orders",
        json(order ? "PUT" : "POST", {
          ...body,
          idempotency_key: attemptKey(attempt, body),
        }),
      );
      attempt.current = null;
      onSaved(unwrap<PurchaseOrder>(result, "purchase_order"));
    } catch (e) {
      if (order && e instanceof ApiError && e.status === 409) {
        setStale(true);
        setError(
          new Error(
            "Someone else changed this order after you opened it, so your changes were not saved. Reload the order to see the latest version, then make your edits again.",
          ),
        );
      } else setError(e);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const total = (() => {
    try {
      return formatted(buildLines(lines, false).total);
    } catch {
      return null;
    }
  })();
  return (
    <form
      aria-label="Purchase order"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {!online && (
        <div className="alert warn compact" role="status">
          Saving an order needs a connection.
        </div>
      )}
      <div className="form-grid">
        <div className="span-two">
          <SupplierPicker value={supplier} onChange={setSupplier} />
        </div>
        <label>
          Branch
          <select
            value={branch}
            onChange={(e) => {
              setBranch(e.target.value);
              setWarehouse(firstWarehouse(e.target.value));
            }}
          >
            {branches.map((b) => (
              <option key={b.public_id} value={b.public_id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Deliver to stockroom
          <select
            value={warehouse}
            onChange={(e) => setWarehouse(e.target.value)}
          >
            {setup.warehouses
              .filter((w) => w.branch === branch)
              .map((w) => (
                <option key={w.public_id} value={w.public_id}>
                  {w.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Expected delivery (optional)
          <input
            type="date"
            value={expected}
            onChange={(e) => setExpected(e.target.value)}
          />
        </label>
        <label>
          Your reference (optional)
          <input
            maxLength={120}
            value={reference}
            placeholder="Supplier quotation no."
            onChange={(e) => setReference(e.target.value)}
          />
        </label>
      </div>
      <LinesEditor
        lines={lines}
        setLines={setLines}
        supplier={supplier?.public_id ?? ""}
        branch={branch}
        warehouse={warehouse}
        currency={business.currency}
      />
      <label>
        Note (optional)
        <textarea
          rows={2}
          maxLength={1000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <ErrorBox error={error} />
      {stale && order && (
        <button
          type="button"
          className="button secondary mt"
          onClick={() => onStale(order.public_id)}
        >
          Reload order
        </button>
      )}
      <button
        className="button full mt"
        disabled={busy || !online || !lines.length || stale}
      >
        {busy
          ? "Saving…"
          : order
            ? "Save draft"
            : `Save draft order${total ? ` · ${business.currency} ${total}` : ""}`}
      </button>
    </form>
  );
}
