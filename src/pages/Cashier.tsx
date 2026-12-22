import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import type { OpsSetup } from "../lib/operations";
import { ProductImage } from "../components/ProductImage";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import {
  ScanBarcode,
  Plus,
  Minus,
  Trash2,
  ShoppingBag,
  Keyboard,
  Pause,
  RotateCcw,
  Printer,
  Star,
  CloudDownload,
  RefreshCw,
  Check,
  Settings2,
  X,
  Wallet,
  Repeat,
  Wrench,
  Maximize2,
  Minimize2,
} from "lucide-react";
import { useOperations } from "../hooks/useOperations";
import { headerForBranch, savedPaper } from "../hooks/useReceiptBranding";
import { useCheckoutLease } from "../hooks/useCheckoutLease";
import { toggleFocusMode, useFocusMode } from "../lib/focusMode";
import {
  attemptKey,
  creditAccess,
  creditState,
  isSerialized,
  ops,
  query,
} from "../lib/operations";
import type {
  Product,
  CartLine,
  Page,
  Customer,
  PaperWidth,
  ReturnResult,
  SaleDocument,
  SalePayload,
} from "../lib/operations";
import { exchangeNet } from "../lib/refunds";
import type { ExchangeCredit, ExchangeResult, WireRefund } from "../lib/refunds";
import { CustomerLookup } from "../components/CustomerLookup";
import {
  ExchangeCreditBlock,
  ExchangeSettle,
  ExchangeSummaryRows,
  FindSaleDialog,
  ReturnDoneDialog,
} from "../components/ExchangeReturn";
import { json, ApiError, errorText, useClient } from "../lib/api";
import { deliverable, deviceName, getRepair, repairKeys } from "../lib/repairs";
import { businessStore } from "../lib/offline";
import { networkFailure, readSnapshot } from "../lib/sessionCache";
import type { LocalReceipt } from "../lib/offline";
import {
  cacheCatalog,
  cachedProducts,
  persistSale,
  syncSales,
} from "../lib/posStorage";
import { cartTotals, scaled, formatted, linePrice } from "../lib/decimal";
import {
  defaultShortcuts,
  migrateShortcuts,
  useShortcuts,
  validShortcuts,
} from "../lib/shortcuts";
import type { ShortcutMap, ShortcutAction } from "../lib/shortcuts";
import { printElement } from "../lib/printing";
import { Receipt } from "../components/Receipt";
import { Modal, ErrorBox, Loading } from "../components/ui";
import { OperationLocation } from "../components/OperationLocation";
import { ExpiryBadge } from "../components/ExpiryBadge";
import { useExpiryAlerts } from "../hooks/useExpiryAlerts";
import { findScaleProduct } from "../lib/scaleScan";
import { CartLineSerials, SerialPicker } from "../components/SerialPicker";
import { VariantPicker, VariantsBadge } from "../components/VariantPicker";
import type { VariantChoice } from "../components/VariantPicker";
import { gridEntries, priceRange } from "../lib/variants";
import type { GridEntry } from "../lib/variants";
import {
  businessDate,
  findAvailableSerial,
  warrantyEnd,
} from "../lib/serials";
import type { AvailableSerial } from "../lib/serials";
import { methodText, tr, useI18n } from "../i18n/core";
import type { MessageKey } from "../i18n/core";
type DialogName =
  | "customer"
  | "discount"
  | "hold"
  | "held"
  | "payment"
  | "calculator"
  | "guide"
  | "settings"
  | "new"
  | "shift"
  | "walkthrough"
  | "exchange"
  | null;
export function CashierPage() {
  const { t } = useI18n();
  const o = useOperations();
  const client = useQueryClient();
  const notify = useClient((s) => s.notify);
  const tenant = o.business.tenant.public_id;
  const user = o.me.user.public_id;
  const checkoutLease = useCheckoutLease(`${user}:${tenant}`);
  const fullScreen = useFocusMode((state) => state.on);
  const [online, setOnline] = useState(navigator.onLine);
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [discount, setDiscount] = useState("0.00");
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [dialog, setDialog] = useState<DialogName>(null);
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [hydratedScope, setHydratedScope] = useState("");
  const [practice, setPractice] = useState(false);
  const [compact, setCompact] = useState(false);
  const [mobileCart, setMobileCart] = useState(false);
  // Short screens collapse subtotal/discount/tax behind a toggle (CSS-only elsewhere).
  const [breakdown, setBreakdown] = useState(false);
  const [receipt, setReceipt] = useState<LocalReceipt | null>(null);
  const [pending, setPending] = useState(0);
  const [favoriteIds, setFavoriteIds] = useState<string[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [tab, setTab] = useState("all");
  const [category, setCategory] = useState("");
  const [shortcuts, setShortcuts] = useState<ShortcutMap>(defaultShortcuts);
  // This device's explicit paper choice; null → the business default from bootstrap.
  const [paperChoice, setPaperChoice] = useState<PaperWidth | null>(null);
  const printWidth: PaperWidth =
    paperChoice ?? o.setup.data?.default_paper ?? "80";
  const [cacheProgress, setCacheProgress] = useState("");
  // Serialized product whose "Select serial / IMEI" dialog is open.
  const [serialFor, setSerialFor] = useState<Product | null>(null);
  // Product group whose "Choose a variant" dialog is open (model / colour / storage).
  const [variantChoice, setVariantChoice] = useState<VariantChoice | null>(
    null,
  );
  // Exchange / return: items coming back, shown as a credit block in the cart (online only).
  const [exchange, setExchange] = useState<ExchangeCredit | null>(null);
  const [returnDone, setReturnDone] = useState<{
    result: ReturnResult;
    sale: SaleDocument;
  } | null>(null);
  const exchangeAttempt = useRef<{ fingerprint: string; key: string } | null>(
    null,
  );
  const scanner = useRef<HTMLInputElement>(null);
  const receiptRef = useRef<HTMLDivElement>(null);
  const guideRef = useRef<HTMLDivElement>(null);
  const lock = useRef(false);
  // Credit sales go straight to the server (never the offline outbox). An unchanged retry
  // after a dropped connection reuses this key so the server cannot record it twice.
  const creditAttempt = useRef<{ fingerprint: string; key: string } | null>(
    null,
  );
  // Repair delivery: `/pos?repair=<ticket>` links this sale to a repair ticket (online only).
  const [params, setParams] = useSearchParams();
  const repairId = params.get("repair") ?? "";
  const repair = useQuery({
    queryKey: [repairKeys.ticket, tenant, repairId],
    queryFn: ({ signal }) => getRepair(repairId, signal),
    enabled: !!repairId && online,
    retry: false,
  });
  const repairApplied = useRef("");
  const unlinkRepair = useCallback(
    () =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.delete("repair");
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  // One Enter = one add. `scanEdit` counts edits of the scan field; a submit consumes the
  // current count, so a repeated Enter/Find for the same typed text (key repeat, CR+LF
  // scanner suffix, impatient second press while the lookup is slow) is ignored.
  const scanEdit = useRef(0);
  const scanConsumed = useRef(-1);
  // Bumped whenever the cart is replaced (sale finished, held, resumed, cleared, loaded) so a
  // lookup still in flight cannot add its product to the next customer's cart.
  const saleEpoch = useRef(0);
  const cartKey = `${o.branch}:${o.warehouse}`;
  const scopeKey = `${user}:${tenant}:${cartKey}`;
  const ready = hydratedScope === scopeKey;
  useEffect(() => {
    if (dialog) setMobileCart(false);
  }, [dialog]);
  const totals = useMemo(() => {
    try {
      return {
        value: cartTotals(cart, discount, customer?.price_tier),
        error: null,
      };
    } catch (e) {
      return { value: null, error: e };
    }
  }, [cart, discount, customer?.price_tier]);
  useEffect(() => {
    const listener = () => setOnline(navigator.onLine);
    window.addEventListener("online", listener);
    window.addEventListener("offline", listener);
    return () => {
      window.removeEventListener("online", listener);
      window.removeEventListener("offline", listener);
    };
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 180);
    return () => clearTimeout(timer);
  }, [search]);
  const refreshPending = useCallback(async () => {
    const db = businessStore(tenant, user);
    try {
      setPending(await db.outbox.count());
    } finally {
      db.close();
    }
  }, [tenant, user]);
  useEffect(() => {
    if (!o.ready || !checkoutLease.held) return;
    let cancelled = false;
    const db = businessStore(tenant, user);
    Promise.all([
      db.carts.get(cartKey),
      db.metadata.get("pos-preferences"),
      db.metadata.get("walkthrough-seen"),
    ])
      .then(([saved, prefs, tutorial]) => {
        if (cancelled) return;
        saleEpoch.current++;
        setCart(saved?.lines ?? []);
        setCustomer(saved?.customer ?? null);
        setDiscount(saved?.discount ?? "0.00");
        const v = prefs?.value as
          | {
              favorites?: string[];
              recent?: string[];
              compact?: boolean;
              shortcuts?: ShortcutMap;
              width?: PaperWidth;
              /** Set once the cashier picked a paper on this device. */
              paperChosen?: boolean;
            }
          | undefined;
        setFavoriteIds(v?.favorites ?? []);
        setRecent(v?.recent ?? []);
        setCompact(v?.compact ?? false);
        if (v?.shortcuts) setShortcuts(migrateShortcuts(v.shortcuts));
        setPaperChoice(savedPaper(v));
        setHydratedScope(scopeKey);
        if (!tutorial) setDialog("walkthrough");
      })
      .catch(setError)
      .finally(() => db.close());
    // Count is advisory (the 15 s sync loop refreshes it); never leave the rejection unhandled.
    refreshPending().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    o.ready,
    tenant,
    user,
    cartKey,
    scopeKey,
    refreshPending,
    checkoutLease.held,
  ]);
  useEffect(() => {
    if (!ready || practice) return;
    const db = businessStore(tenant, user);
    db.carts
      .put({
        key: cartKey,
        lines: cart,
        customer,
        discount,
        updatedAt: new Date().toISOString(),
      })
      .catch(setError)
      .finally(() => db.close());
  }, [cart, customer, discount, ready, practice, tenant, user, cartKey]);
  useEffect(() => {
    if (!ready) return;
    const db = businessStore(tenant, user);
    db.metadata
      .put({
        key: "pos-preferences",
        value: {
          favorites: favoriteIds,
          recent,
          compact,
          shortcuts,
          ...(paperChoice ? { width: paperChoice, paperChosen: true } : {}),
        },
      })
      .catch(setError)
      .finally(() => db.close());
  }, [
    favoriteIds,
    recent,
    compact,
    shortcuts,
    paperChoice,
    tenant,
    user,
    ready,
  ]);
  useEffect(() => {
    const ticket = repair.data;
    if (!ready || !ticket || practice || ticket.branch.public_id !== o.branch)
      return;
    const key = `${ticket.public_id}:${scopeKey}`;
    const owner = ticket.customer.public_id;
    if (repairApplied.current === key || !owner) return;
    repairApplied.current = key;
    const epoch = saleEpoch.current;
    // The cart customer becomes the ticket's khata customer (its advance is store credit there).
    (async () => {
      for (const q of [ticket.customer.phone, ticket.customer.name]) {
        const rows = await ops<Page<Customer>>(
          "customers?" + query({ branch: o.branch, q }),
        );
        const found = rows.data.find((c) => c.public_id === owner);
        if (found) {
          if (epoch === saleEpoch.current) setCustomer(found);
          return;
        }
      }
    })().catch(() => {
      // Not fatal: the cashier can choose the customer by hand.
    });
  }, [ready, repair.data, practice, scopeKey, o.branch]);
  const products = useQuery({
    queryKey: [
      "pos-products",
      tenant,
      o.branch,
      o.warehouse,
      debounced,
      online,
    ],
    queryFn: async () => {
      if (!online)
        return cachedProducts(tenant, user, o.branch, o.warehouse, debounced);
      try {
        return (
          await ops<Page<Product>>(
            "products?" +
              query({
                branch: o.branch,
                warehouse: o.warehouse,
                q: debounced,
                per_page: 60,
              }),
          )
        ).data;
      } catch (e) {
        if (e instanceof ApiError) throw e;
        return cachedProducts(tenant, user, o.branch, o.warehouse, debounced);
      }
    },
    enabled: o.ready,
    networkMode: "always",
    retry: false,
  });
  const credit = creditAccess(o.setup.data, o.permissions);
  const creditLookup = (credit.sell || credit.collect) && !practice;
  // The customer saved with the cart carries a balance snapshot; re-read it before payment.
  const freshCustomer = useQuery({
    queryKey: ["pos-customer-credit", tenant, o.branch, customer?.public_id],
    queryFn: async ({ signal }) => {
      const c = customer!;
      const rows = await ops<Page<Customer>>(
        "customers?" + query({ branch: o.branch, q: c.phone || c.name }),
        { signal },
      );
      return rows.data.find((r) => r.public_id === c.public_id) ?? null;
    },
    enabled: o.ready && online && creditLookup && !!customer,
    retry: false,
  });
  const creditCustomer =
    freshCustomer.data && freshCustomer.data.public_id === customer?.public_id
      ? freshCustomer.data
      : customer;
  const creditInfo = creditState(creditCustomer);
  // Store credit (negative balance, e.g. a repair advance) can pay even when credit is off.
  const khataUsable = creditInfo.enabled || creditInfo.balance < 0n;
  const khataInfo = { ...creditInfo, enabled: khataUsable };
  const creditTender =
    credit.sell && !practice && online && !!customer && khataUsable
      ? {
          balance: formatted(creditInfo.balance),
          available: formatted(creditInfo.available),
          canOverride: credit.manage,
        }
      : null;
  const creditNote =
    !credit.sell || practice
      ? ""
      : !online
        ? t("pos.creditNeedsConnection")
        : !customer
          ? t("pos.creditChooseCustomer")
          : !khataUsable
            ? t("pos.creditOff")
            : "";
  // Expiry badges/toast (inventory add-on); a no-op when the module is off.
  const expiry = useExpiryAlerts({
    tenant,
    user,
    warehouse: o.warehouse,
    shift: o.setup.data?.shift?.public_id,
    online,
    enabled: !!o.setup.data?.modules.inventory,
  });
  const { warnIfExpired } = expiry;
  const add = useCallback((p: Product, qty = "1.000", clearSearch = true) => {
    setError(undefined);
    if (isSerialized(p)) {
      // One IMEI / serial per unit: the cashier picks the units; never sold offline.
      if (clearSearch) setSearch("");
      if (!online) setError(new Error(t("pos.serialOffline", { name: p.name })));
      else {
        // The picker replaces the small-screen cart sheet (one dialog at a time).
        setMobileCart(false);
        setSerialFor(p);
      }
      return;
    }
    warnIfExpired(p);
    setCart((current) => {
      const old = current.find((l) => l.product.public_id === p.public_id);
      return old
        ? current.map((l) =>
            l.product.public_id === p.public_id
              ? {
                  ...l,
                  quantity: formatted(
                    scaled(l.quantity, 3) + scaled(qty, 3),
                    3,
                  ),
                }
              : l,
          )
        : [...current, { product: p, quantity: qty, discount: "0.00" }];
    });
    setRecent((current) =>
      [p.public_id, ...current.filter((id) => id !== p.public_id)].slice(0, 30),
    );
    if (clearSearch) setSearch("");
    scanner.current?.focus();
  }, [warnIfExpired, online, t]);
  /** Replace the serials of a serialized product line (empty = remove the line). */
  const applySerials = useCallback(
    (p: Product, serials: string[]) => {
      setError(undefined);
      setCart((current) => {
        const quantity = formatted(BigInt(serials.length) * 1000n, 3);
        if (!serials.length)
          return current.filter((l) => l.product.public_id !== p.public_id);
        return current.some((l) => l.product.public_id === p.public_id)
          ? current.map((l) =>
              l.product.public_id === p.public_id
                ? { ...l, quantity, serials }
                : l,
            )
          : [...current, { product: p, quantity, discount: "0.00", serials }];
      });
      if (serials.length) {
        warnIfExpired(p);
        setRecent((current) =>
          [p.public_id, ...current.filter((id) => id !== p.public_id)].slice(
            0,
            30,
          ),
        );
      }
      setSerialFor(null);
      scanner.current?.focus();
    },
    [warnIfExpired],
  );
  /** Full product row for a unit found by its IMEI / serial (screen first, then server). */
  async function serialProduct(row: AvailableSerial) {
    const shown = products.data?.find((p) => p.public_id === row.product.public_id);
    if (shown) return shown;
    const rows = await ops<Page<Product>>(
      "products?" +
        query({
          branch: o.branch,
          warehouse: o.warehouse,
          q: row.product.sku,
          per_page: 20,
        }),
    );
    return rows.data.find((p) => p.public_id === row.product.public_id) ?? null;
  }
  /** Main scan box: the code is the IMEI / serial of one unit in stock here. */
  async function addScannedSerial(code: string, epoch: number) {
    let row: AvailableSerial | null;
    try {
      row = await findAvailableSerial(o.warehouse, code);
    } catch {
      return false;
    }
    if (!row || epoch !== saleEpoch.current) return false;
    const p = await serialProduct(row);
    if (!p || !p.active || epoch !== saleEpoch.current) return false;
    const line = cart.find((l) => l.product.public_id === p.public_id);
    if (line?.serials?.includes(row.serial))
      throw new Error(t("pos.serialInCart", { serial: row.serial }));
    applySerials(p, [...(line?.serials ?? []), row.serial]);
    notify(t("pos.serialScanned", { serial: row.serial, name: p.name }));
    return true;
  }
  async function scan() {
    const code = search.trim();
    if (!code) return;
    const token = scanEdit.current;
    if (scanConsumed.current === token) return;
    scanConsumed.current = token;
    const epoch = saleEpoch.current;
    // Clear at once so the next scan types into an empty field even while this lookup is
    // slow; on failure the text comes back (unless the cashier already typed something new).
    const typed = search;
    setSearch("");
    const fail = (e: unknown) => {
      if (scanConsumed.current === token) scanConsumed.current = -1;
      if (scanEdit.current === token) setSearch(typed);
      setError(e);
    };
    try {
      // Scale label (22 + PLU + grams): add the weighed product by weight.
      const weighed = await findScaleProduct({
        code,
        tenant,
        user,
        branch: o.branch,
        warehouse: o.warehouse,
        online,
        visible: products.data,
      });
      if (weighed && epoch === saleEpoch.current) {
        add(weighed.product, weighed.quantity, false);
        return;
      }
      // A 15-digit code is usually an IMEI: sell that exact unit when it is in stock here.
      const imeiLike = online && /^\d{15}$/.test(code);
      if (imeiLike && (await addScannedSerial(code, epoch))) return;
      let matches: Product[];
      if (!online)
        matches = await cachedProducts(
          tenant,
          user,
          o.branch,
          o.warehouse,
          code,
          true,
        );
      else
        matches = (
          await ops<Page<Product>>(
            "products?" +
              query({
                branch: o.branch,
                warehouse: o.warehouse,
                barcode: code,
                per_page: 2,
              }),
          )
        ).data;
      if (epoch !== saleEpoch.current) {
        fail(
          new Error(t("pos.saleChanged", { code })),
        );
        return;
      }
      if (matches.length === 1) {
        const p = matches[0];
        add(
          p,
          p.barcodes.find((b) => b.barcode === code)?.quantity ?? "1.000",
          false,
        );
      } else if (
        // Only trust the visible results when they belong to this exact text;
        // a fast scan can submit before the debounced search catches up.
        debounced === code &&
        !products.isPlaceholderData &&
        products.data?.length === 1
      )
        add(products.data[0], "1.000", false);
      else if (
        // Every visible result is a variant of one product group (e.g. "galaxy a15"
        // + Enter): choose the variant instead of failing.
        debounced === code &&
        !products.isPlaceholderData &&
        products.data?.length &&
        products.data.every(
          (p) => p.group && p.group.public_id === products.data![0].group?.public_id,
        )
      )
        setVariantChoice({
          group: products.data[0].group!,
          seed: products.data,
        });
      else if (
        online &&
        !imeiLike &&
        code.length >= 3 &&
        (await addScannedSerial(code, epoch))
      )
        return;
      else
        fail(
          new Error(t("pos.noBarcodeMatch")),
        );
    } catch (e) {
      fail(e);
    }
  }
  function quantity(id: string, delta: string) {
    setCart((items) =>
      items.flatMap((l) => {
        if (l.product.public_id !== id) return [l];
        const next = scaled(l.quantity, 3) + scaled(delta, 3);
        return next > 0n ? [{ ...l, quantity: formatted(next, 3) }] : [];
      }),
    );
  }
  // Exchanges/returns need internet, a real (non-practice) sale and the Returns module.
  // modules.returns is absent on servers that predate it: treat that as allowed.
  const canPrice = o.permissions.includes("products.change_price");
  const ticket = repair.data;
  const repairProblem = !repairId
    ? ""
    : !online
      ? t("repairs.pos.offline")
      : practice
        ? t("repairs.pos.practice")
        : repair.error
          ? errorText(repair.error)
          : !ticket
            ? t("repairs.pos.loading")
            : ticket.branch.public_id !== o.branch
              ? t("repairs.pos.otherBranch", { branch: ticket.branch.name })
              : ticket.sale || ticket.status === "delivered"
                ? t("repairs.pos.alreadyDelivered", { number: ticket.number })
                : !deliverable(ticket.status)
                  ? t("repairs.pos.notReady", {
                      number: ticket.number,
                      status: t(`repairs.status.${ticket.status}` as MessageKey),
                    })
                  : "";
  const exchangeBlocked = repairId
    ? t("repairs.pos.noExchange")
    : !online
    ? t("exchange.offline")
    : practice
      ? t("exchange.practice")
      : o.setup.data?.modules.returns === false
        ? t("exchange.moduleOff")
        : "";
  function focusSearch() {
    scanner.current?.focus();
    scanner.current?.select();
  }
  function showPayment() {
    if (repairId && repairProblem) {
      setError(new Error(repairProblem));
      return;
    }
    if (!practice && o.setup.data?.shift?.branch !== o.branch) {
      setError(
        new Error(t("pos.openShiftForPayment")),
      );
      return;
    }
    if (exchange && !online) {
      setError(new Error(t("exchange.offline")));
      return;
    }
    if ((cart.length || exchange) && !totals.error) {
      if (customer && creditLookup && online)
        freshCustomer.refetch().catch(() => {});
      setDialog("payment");
      setError(undefined);
    }
  }
  async function synchronize() {
    if (!online) {
      setError(new Error(t("pos.connectToSync")));
      return;
    }
    setBusy(true);
    try {
      const result = await syncSales(tenant, user);
      await refreshPending();
      client.invalidateQueries({ queryKey: ["pos-products"] });
      client.invalidateQueries({ queryKey: ["operations-bootstrap"] });
      notify(
        result.attention
          ? t("pos.syncedAttention", {
              count: result.synced,
              attention: result.attention,
            })
          : t("pos.synced", { count: result.synced }),
      );
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  async function finish(
    payments: SalePayload["payments"],
    overrideReason?: string,
  ) {
    if (
      !checkoutLease.held ||
      lock.current ||
      !totals.value ||
      !o.setup.data ||
      !cart.length
    )
      return;
    lock.current = true;
    setBusy(true);
    setError(undefined);
    try {
      if (!practice && o.setup.data.shift?.branch !== o.branch)
        throw new Error(t("pos.openShiftForSale"));
      if (repairId && repairProblem) throw new Error(repairProblem);
      const delivering = repairId ? ticket : undefined;
      // IMEI / serial items: one number per unit, and only sold online (checked live).
      const hasSerials = cart.some((l) => isSerialized(l.product));
      for (const l of cart)
        if (
          isSerialized(l.product) &&
          scaled(l.quantity, 3) !== BigInt(l.serials?.length ?? 0) * 1000n
        )
          throw new Error(
            t("pos.serialMissing", {
              name: l.product.name,
              count: l.serials?.length ?? 0,
              quantity: l.quantity.replace(/\.0+$/, ""),
            }),
          );
      if (hasSerials && !online && !practice)
        throw new Error(t("pos.serialOfflineCart"));
      const value = totals.value;
      // Send only canonical decimals the server accepts. A rejected payload is
      // otherwise queued and becomes an "attention" record after the cart clears.
      const lines = cart.map((l) => ({
        ...l,
        quantity: wireDecimal(
          l.quantity,
          3,
          7,
          t("pos.quantityFor", { name: l.product.name }),
        ),
        discount: wireDecimal(
          l.discount,
          2,
          10,
          t("pos.discountFor", { name: l.product.name }),
        ),
        price:
          l.price === undefined
            ? undefined
            : wireDecimal(
                l.price,
                2,
                10,
                t("repairs.pos.priceFor", { name: l.product.name }),
              ),
      }));
      const cartDiscount = wireDecimal(
        discount,
        2,
        10,
        t("pos.cartDiscount"),
      );
      const tender = normalizeTenders(payments, value.total);
      payments = tender.payments;
      const paid = tender.paid;
      const onCredit = payments.some((p) => p.method === "credit");
      const approval = onCredit
        ? checkCredit({
            payments,
            total: value.total,
            online,
            practice,
            access: credit,
            hasCustomer: !!customer,
            info: khataInfo,
            currency: o.business.tenant.currency,
            overrideReason,
          })
        : undefined;
      if (!online && payments.some((p) => p.method !== "cash"))
        throw new Error(t("pos.cashOnlyOffline"));
      const cash = payments
        .filter((p) => p.method === "cash")
        .reduce((a, p) => a + scaled(p.amount), 0n);
      if (paid - scaled(value.total) > cash)
        throw new Error(t("pos.changeFromCash"));
      const id = crypto.randomUUID();
      const payload: SalePayload = {
        idempotency_key: id,
        branch: o.branch,
        warehouse: o.warehouse,
        shift: o.setup.data!.shift?.public_id ?? crypto.randomUUID(),
        customer: customer?.public_id ?? null,
        lines: lines.map((l) => ({
          product: l.product.public_id,
          quantity: l.quantity,
          discount: l.discount,
          expected_unit_price: l.price ?? linePrice(l.product, customer?.price_tier),
          ...(l.price !== undefined ? { price_override: l.price } : {}),
          ...(isSerialized(l.product) ? { serials: l.serials ?? [] } : {}),
        })),
        cart_discount: cartDiscount,
        expected_total: value.total,
        payments,
        channel: online ? "online" : "offline",
        ...(onCredit && approval
          ? { credit_override_reason: approval }
          : {}),
        ...(delivering ? { repair_ticket: delivering.public_id } : {}),
      };
      if (onCredit || (hasSerials && !practice) || delivering) {
        // Never queued offline: the khata balance and limit, and which IMEI / serial units
        // are still in stock, are checked by the server now.
        const { idempotency_key: _, ...body } = payload;
        payload.idempotency_key = attemptKey(creditAttempt, body);
        let sale: SaleDocument;
        try {
          sale = await ops<SaleDocument>("sales", json("POST", payload));
        } catch (e) {
          if (networkFailure(e))
            throw new Error(
              t(
                delivering
                  ? "repairs.pos.dropped"
                  : onCredit
                    ? "pos.creditDropped"
                    : "pos.serialDropped",
              ),
            );
          throw e;
        }
        creditAttempt.current = null;
        if (delivering) {
          unlinkRepair();
          for (const key of [repairKeys.list, repairKeys.ticket, repairKeys.ready])
            client.invalidateQueries({ queryKey: [key] });
          notify(t("repairs.pos.deliveredNotice", { number: delivering.number }));
        }
        saleEpoch.current++;
        setCart([]);
        setDiscount("0.00");
        setCustomer(null);
        setDialog(null);
        setReceipt({
          id: sale.public_id,
          payload,
          document: sale,
          status: "synced",
          createdAt: isoNow(),
        });
        client.invalidateQueries({ queryKey: ["pos-products"] });
        client.invalidateQueries({ queryKey: ["operations-bootstrap"] });
        client.invalidateQueries({ queryKey: ["pos-customer-credit"] });
        client.invalidateQueries({ queryKey: ["pos-customers"] });
        client.invalidateQueries({ queryKey: ["customers"] });
        client.invalidateQueries({ queryKey: ["serials-available"] });
        return;
      }
      const today = businessDate(o.business.tenant.timezone);
      const document: SaleDocument = {
        public_id: id,
        receipt_number: `LOCAL-${id.slice(0, 8).toUpperCase()}`,
        business_name: o.business.tenant.name,
        branch_name:
          o.setup.data.branches.find((b) => b.public_id === o.branch)?.name ??
          "",
        // Same header the server would snapshot: business block + this branch's address.
        receipt_header: headerForBranch(o.setup.data, { id: o.branch }),
        cashier_name: o.me.user.name,
        currency: o.business.tenant.currency,
        finalized_at: isoNow(),
        subtotal: value.subtotal,
        line_discount: value.line_discount,
        cart_discount: value.cart_discount,
        tax_total: value.tax_total,
        total: value.total,
        change_due: formatted(paid - scaled(value.total)),
        amount_tendered: formatted(paid),
        channel: payload.channel ?? "online",
        customer: customer
          ? {
              public_id: customer.public_id,
              name: customer.name,
              phone: customer.phone,
            }
          : null,
        lines: lines.map((l, i) => ({
          name: l.product.name,
          sku: l.product.sku,
          quantity: l.quantity,
          unit_price: l.price ?? linePrice(l.product, customer?.price_tier),
          total: value.rows[i].total,
          tax: value.rows[i].tax,
          line_discount: value.rows[i].line_discount,
          cart_discount: value.rows[i].cart_discount,
          ...(l.serials?.length ? { serials: l.serials } : {}),
          ...(l.product.warranty_months || l.product.warranty_note
            ? {
                warranty_months: l.product.warranty_months ?? null,
                warranty_note: l.product.warranty_note ?? null,
                warranty_ends_at: warrantyEnd(l.product.warranty_months, today),
              }
            : {}),
        })),
        payments: payments.map((p) => ({
          ...p,
          reference: p.reference ?? null,
          verification:
            p.method === "cash" ? "cash_received" : "externally_recorded",
        })),
      };
      if (practice) {
        setReceipt({
          id,
          payload,
          document: {
            ...document,
            receipt_number: t("pos.practiceReceiptNumber"),
          },
          status: "pending",
          createdAt: isoNow(),
        });
        saleEpoch.current++;
        setCart([]);
        setDiscount("0.00");
        setCustomer(null);
        setDialog(null);
        notify(t("pos.practiceDone"));
        return;
      }
      if (!online && !o.setup.data.modules.offline_basic)
        throw new Error(t("pos.offlineNotEnabled"));
      if (!online) await readSnapshot(user, tenant, "operations");
      const saved = await persistSale(tenant, user, payload, document, cartKey);
      saleEpoch.current++;
      setCart([]);
      setDiscount("0.00");
      setCustomer(null);
      setDialog(null);
      setReceipt(saved);
      await refreshPending();
      if (online) {
        await syncSales(tenant, user);
        const db = businessStore(tenant, user);
        try {
          // syncSales joins an in-flight background run, whose queue snapshot
          // may predate this sale. Run once more if it was never attempted.
          const queued = await db.outbox.get(saved.id);
          if (queued && !queued.lastAttemptAt) await syncSales(tenant, user);
          setReceipt((await db.receipts.get(saved.id)) ?? saved);
        } finally {
          db.close();
        }
        await refreshPending();
        client.invalidateQueries({ queryKey: ["pos-products"] });
        client.invalidateQueries({ queryKey: ["operations-bootstrap"] });
      }
    } catch (e) {
      setError(e);
    } finally {
      lock.current = false;
      setBusy(false);
      focusSearch();
    }
  }
  function openExchange() {
    if (exchangeBlocked) setError(new Error(exchangeBlocked));
    else {
      setError(undefined);
      setDialog("exchange");
    }
  }
  /** Returned items picked: they join the cart as a credit; the sale's customer comes along. */
  async function pickExchange(credit: ExchangeCredit) {
    setExchange(credit);
    exchangeAttempt.current = null;
    setDialog(null);
    focusSearch();
    const owner = credit.sale.customer;
    if (customer || !owner?.public_id) return;
    const epoch = saleEpoch.current;
    try {
      const rows = await ops<Page<Customer>>(
        "customers?" + query({ branch: o.branch, q: owner.phone || owner.name }),
      );
      const found = rows.data.find((c) => c.public_id === owner.public_id);
      if (found && epoch === saleEpoch.current)
        setCustomer((current) => current ?? found);
    } catch {
      // Not fatal: the cashier can choose the customer by hand.
    }
  }
  function clearSale() {
    if (repairId) unlinkRepair();
    saleEpoch.current++;
    setCart([]);
    setDiscount("0.00");
    setCustomer(null);
    setExchange(null);
    setDialog(null);
  }
  /**
   * One server call for an exchange (return + new sale, linked), or a plain return when the
   * customer takes nothing new. Online only; an unchanged retry reuses the idempotency key.
   */
  async function settleExchange(settlement: {
    payments?: SalePayload["payments"];
    refunds?: WireRefund[];
    overrideReason?: string;
  }) {
    const shift = o.setup.data?.shift;
    if (!exchange || lock.current || !checkoutLease.held || !totals.value) return;
    lock.current = true;
    setBusy(true);
    setError(undefined);
    try {
      if (!online) throw new Error(t("exchange.offline"));
      if (!shift || shift.branch !== o.branch)
        throw new Error(t("pos.openShiftForSale"));
      const ex = exchange;
      const refunds = settlement.refunds;
      if (!cart.length) {
        // Nothing new: a normal return with its refund methods.
        const khata = refunds?.some((r) => r.method === "credit");
        const body = {
          shift: shift.public_id,
          reason: ex.reason,
          lines: ex.lines,
          ...(refunds ? { refunds } : {}),
          ...(khata && !ex.sale.customer?.public_id && customer
            ? { customer: customer.public_id }
            : {}),
        };
        const result = await ops<ReturnResult>(
          `sales/${ex.sale.public_id}/returns`,
          json("POST", {
            idempotency_key: attemptKey(exchangeAttempt, body),
            ...body,
          }),
        );
        exchangeAttempt.current = null;
        clearSale();
        setReturnDone({ result, sale: ex.sale });
      } else {
        const value = totals.value;
        const net = exchangeNet(ex, value.total);
        let payments: SalePayload["payments"] | undefined;
        let approval: string | undefined;
        if (net.direction === "pay") {
          const tender = normalizeTenders(settlement.payments ?? [], net.amount);
          payments = tender.payments;
          const onCredit = payments.some((p) => p.method === "credit");
          approval = onCredit
            ? checkCredit({
                payments,
                total: net.amount,
                online,
                practice,
                access: credit,
                hasCustomer: !!customer,
                info: khataInfo,
                currency: o.business.tenant.currency,
                overrideReason: settlement.overrideReason,
              })
            : undefined;
          const cash = payments
            .filter((p) => p.method === "cash")
            .reduce((a, p) => a + scaled(p.amount), 0n);
          if (tender.paid - scaled(net.amount) > cash)
            throw new Error(t("pos.changeFromCash"));
        }
        const body = {
          branch: o.branch,
          shift: shift.public_id,
          sale: ex.sale.public_id,
          reason: ex.reason,
          return_lines: ex.lines,
          new_sale: {
            warehouse: o.warehouse,
            customer: customer?.public_id ?? null,
            lines: wireSaleLines(cart, customer?.price_tier),
            cart_discount: wireDecimal(discount, 2, 10, t("pos.cartDiscount")),
            expected_total: value.total,
            ...(approval ? { credit_override_reason: approval } : {}),
          },
          ...(payments
            ? { settlement: { payments } }
            : refunds
              ? { settlement: { refunds } }
              : {}),
        };
        let result: ExchangeResult;
        try {
          result = await ops<ExchangeResult>(
            "exchanges",
            json("POST", {
              idempotency_key: attemptKey(exchangeAttempt, body),
              ...body,
            }),
          );
        } catch (e) {
          if (networkFailure(e)) throw new Error(t("exchange.dropped"));
          throw e;
        }
        exchangeAttempt.current = null;
        clearSale();
        setReceipt({
          id: result.sale.public_id,
          // Kept for the receipt record shape; exchanges never enter the offline outbox.
          payload: {
            idempotency_key: result.exchange.public_id,
            branch: body.branch,
            warehouse: body.new_sale.warehouse,
            shift: body.shift,
            customer: body.new_sale.customer,
            lines: body.new_sale.lines,
            cart_discount: body.new_sale.cart_discount,
            expected_total: body.new_sale.expected_total,
            payments: payments ?? [],
            channel: "online",
          },
          document: result.sale,
          status: "synced",
          createdAt: isoNow(),
        });
      }
      for (const key of [
        "pos-products",
        "operations-bootstrap",
        "pos-customer-credit",
        "pos-customers",
        "customers",
        "customer-ledger",
        "serials-available",
        "sale-history",
        "sale-document",
        "exchange-sales",
        "return-preview",
        "report-summary",
        "overview-today",
      ])
        client.invalidateQueries({ queryKey: [key] });
    } catch (e) {
      setError(networkFailure(e) ? new Error(t("exchange.dropped")) : e);
    } finally {
      lock.current = false;
      setBusy(false);
      focusSearch();
    }
  }
  useEffect(() => {
    if (!online || !ready) return;
    const run = () =>
      syncSales(tenant, user)
        .then(refreshPending)
        .catch(() => {});
    run();
    const t = setInterval(run, 15000);
    return () => clearInterval(t);
  }, [online, ready, tenant, user, refreshPending]);
  const actions: Record<ShortcutAction, () => void> = {
    search: focusSearch,
    customers: () => setDialog("customer"),
    discount: () => setDialog("discount"),
    hold: () => cart.length && !exchange && setDialog("hold"),
    held: () => setDialog("held"),
    payment: showPayment,
    cash: () =>
      online && totals.value && !exchange
        ? finish([{ method: "cash", amount: totals.value.total }])
        : showPayment(),
    exchange: openExchange,
    calculator: () => setDialog("calculator"),
    guide: () => setDialog("guide"),
    checkout: showPayment,
    print: () => {
      try {
        printElement(receiptRef.current, printWidth);
      } catch (e) {
        setError(e);
      }
    },
    newSale: () => setDialog("new"),
    quickSearch: focusSearch,
  };
  useShortcuts(
    shortcuts,
    actions,
    !!dialog ||
      !!receipt ||
      !!returnDone ||
      busy ||
      !!serialFor ||
      !!variantChoice,
  );
  useEffect(() => {
    if (!receipt) return;
    const print = (event: KeyboardEvent) => {
      if (
        event.ctrlKey &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "p"
      ) {
        event.preventDefault();
        try {
          printElement(receiptRef.current, printWidth);
        } catch (e) {
          setError(e);
        }
      }
    };
    window.addEventListener("keydown", print);
    return () => window.removeEventListener("keydown", print);
  }, [receipt, printWidth]);
  const displayed = (products.data ?? []).filter(
    (p) =>
      (!category || p.category_name === category) &&
      (tab === "all" ||
        (tab === "favorites"
          ? favoriteIds.includes(p.public_id)
          : recent.includes(p.public_id))),
  );
  // "All products": one card per product group (variants), except a search that found a
  // single variant (SKU / name) shows that variant. Favorites and recent list exact variants.
  const entries: GridEntry[] =
    tab === "all"
      ? gridEntries(displayed, { collapseSingle: !debounced.trim() })
      : displayed.map((product) => ({ kind: "product", product }));
  if (o.setup.error) return <ErrorBox error={o.setup.error} />;
  if (checkoutLease.status === "checking")
    return <Loading message={t("pos.preparing")} />;
  if (checkoutLease.status === "error")
    return (
      <div>
        <ErrorBox error={new Error(t("pos.lockCheckFailed"))} />
        <button className="button secondary" onClick={checkoutLease.retry}>
          {t("pos.retryLock")}
        </button>
      </div>
    );
  if (!checkoutLease.held)
    return (
      <ErrorBox
        error={
          new Error(
            checkoutLease.supported
              ? t("pos.otherTab")
              : t("pos.noWebLocks"),
          )
        }
      />
    );
  if (o.setup.isPending) return <Loading />;
  if (!o.setup.data?.branches.length)
    return (
      <ErrorBox
        error={new Error(t("pos.noBranch"))}
      />
    );
  if (!ready) return error ? <ErrorBox error={error} /> : <Loading />;
  const shift = o.setup.data.shift;
  const validShift = practice || shift?.branch === o.branch;
  const cartView = (
    <>
      <div className="cart-heading">
        <h2>
          {t("pos.currentSale")} <span>{cart.length}</span>
        </h2>
        <button
          className="icon-button"
          aria-label={t("pos.clearCart")}
          disabled={!cart.length && !exchange}
          onClick={() => setDialog("new")}
        >
          <Trash2 size={17} />
        </button>
      </div>
      <button
        className="customer-selector"
        aria-label={
          customer
            ? t("pos.customerChange", { name: customer.name })
            : t("pos.walkInChoose")
        }
        onClick={() => setDialog("customer")}
      >
        <span className="customer-selector-text">
          <span>
            {customer ? (
              <>
                <bdi>{customer.name}</bdi> · {customer.price_tier}
              </>
            ) : (
              t("pos.walkIn")
            )}
          </span>
          {customer && creditLookup && creditInfo.enabled && (
            <small>
              {t("pos.khataLine", {
                balance: formatted(creditInfo.balance),
                available: formatted(creditInfo.available),
              })}
            </small>
          )}
        </span>
        <Plus size={16} />
      </button>
      {!online && !practice && cart.some((l) => isSerialized(l.product)) && (
        <div className="alert warn compact" role="status">
          {t("pos.serialOfflineCart")}
        </div>
      )}
      {exchange && !online && (
        <div className="alert warn compact" role="status">
          {t("exchange.offline")}
        </div>
      )}
      {repairId && (
        <div
          className={`repair-link ${repairProblem && ticket ? "has-problem" : ""}`}
          role="status"
        >
          <Wrench size={18} />
          <div>
            <strong>
              {ticket
                ? t("repairs.pos.banner", {
                    number: ticket.number,
                    device: deviceName(ticket.device),
                  })
                : t("repairs.pos.bannerLoading")}
            </strong>
            {repairProblem && ticket && <small>{repairProblem}</small>}
            {repairProblem && !ticket && repairProblem !== t("repairs.pos.loading") && (
              <small>{repairProblem}</small>
            )}
            {ticket &&
              ticket.branch.public_id !== o.branch &&
              !cart.length &&
              !exchange && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => o.setBranch(ticket.branch.public_id)}
                >
                  {t("repairs.pos.switchBranch", { branch: ticket.branch.name })}
                </button>
              )}
            {ticket && !repairProblem && ticket.deposits_total !== "0.00" && (
              <small>
                {t("repairs.pos.advanceHint", {
                  currency: o.business.tenant.currency,
                  amount: ticket.deposits_total,
                })}
              </small>
            )}
            {ticket && !repairProblem && !cart.length && (
              <small className="muted">
                {canPrice ? t("repairs.pos.chargesHint") : t("repairs.pos.chargesNoPrice")}
              </small>
            )}
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label={t("repairs.pos.unlink")}
            onClick={unlinkRepair}
          >
            <X size={14} />
          </button>
        </div>
      )}
      <div className="cart-items">
        {exchange && (
          <ExchangeCreditBlock
            credit={exchange}
            currency={o.business.tenant.currency}
            onRemove={() => {
              setExchange(null);
              exchangeAttempt.current = null;
              focusSearch();
            }}
          />
        )}
        {!cart.length ? (
          exchange ? (
            <p className="muted exchange-hint">{t("exchange.addNewHint")}</p>
          ) : (
            <div className="empty">
              <ScanBarcode size={36} />
              <h3>{t("pos.readyNext")}</h3>
              <p>{t("pos.scanOrChoose")}</p>
            </div>
          )
        ) : (
          cart.map((l, i) => (
            <article className="cart-line" key={l.product.public_id}>
              <div className="row between">
                <strong>
                  <bdi>{l.product.name}</bdi>
                </strong>
                <button
                  className="icon-button"
                  aria-label={t("pos.remove", { name: l.product.name })}
                  onClick={() =>
                    setCart((items) =>
                      items.filter(
                        (item) =>
                          item.product.public_id !== l.product.public_id,
                      ),
                    )
                  }
                >
                  <X size={14} />
                </button>
              </div>
              <small>
                <bdi>{l.product.sku}</bdi> ·{" "}
                <bdi>
                  {l.price ?? linePrice(l.product, customer?.price_tier)} /{" "}
                  {l.product.unit}
                </bdi>
              </small>
              <div className="cart-line-bottom">
                <div className="quantity-stepper">
                  <button
                    aria-label={t("pos.decrease", { name: l.product.name })}
                    onClick={() =>
                      isSerialized(l.product)
                        ? applySerials(l.product, (l.serials ?? []).slice(0, -1))
                        : quantity(
                            l.product.public_id,
                            l.product.type === "weighted" ? "-0.100" : "-1.000",
                          )
                    }
                  >
                    <Minus size={14} />
                  </button>
                  <input
                    aria-label={t("pos.quantityFor", {
                      name: l.product.name,
                    })}
                    dir="ltr"
                    inputMode="decimal"
                    value={l.quantity}
                    readOnly={isSerialized(l.product)}
                    onChange={(e) => {
                      const value = e.target.value;
                      if (isSerialized(l.product)) return;
                      if (/^\d*(\.\d{0,3})?$/.test(value))
                        setCart((items) =>
                          items.map((item) =>
                            item.product.public_id === l.product.public_id
                              ? { ...item, quantity: value || "0" }
                              : item,
                          ),
                        );
                    }}
                    onBlur={() => {
                      try {
                        if (scaled(l.quantity, 3) <= 0n)
                          setCart((items) =>
                            items.filter(
                              (item) =>
                                item.product.public_id !== l.product.public_id,
                            ),
                          );
                      } catch (e) {
                        setError(e);
                      }
                    }}
                  />
                  <button
                    aria-label={t("pos.increase", { name: l.product.name })}
                    onClick={() =>
                      isSerialized(l.product)
                        ? add(l.product, "1.000", false)
                        : quantity(
                            l.product.public_id,
                            l.product.type === "weighted" ? "0.100" : "1.000",
                          )
                    }
                  >
                    <Plus size={14} />
                  </button>
                </div>
                <strong>
                  <bdi>{totals.value?.rows[i].total ?? "—"}</bdi>
                </strong>
              </div>
              <CartLineSerials
                line={l}
                onEdit={() => add(l.product, "1.000", false)}
                onRemove={(serial) =>
                  applySerials(
                    l.product,
                    (l.serials ?? []).filter((v) => v !== serial),
                  )
                }
              />
              {canPrice &&
                l.product.type === "service" &&
                !l.product.track_stock && (
                  <label className="line-discount line-price">
                    {t("repairs.pos.price")}
                    <input
                      aria-label={t("repairs.pos.priceFor", {
                        name: l.product.name,
                      })}
                      dir="ltr"
                      inputMode="decimal"
                      value={l.price ?? linePrice(l.product, customer?.price_tier)}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => {
                        if (/^\d*(\.\d{0,2})?$/.test(e.target.value))
                          setCart((items) =>
                            items.map((item) =>
                              item.product.public_id === l.product.public_id
                                ? { ...item, price: e.target.value || "0" }
                                : item,
                            ),
                          );
                      }}
                    />
                  </label>
                )}
              {o.permissions.includes("sales.discount") && (
                <label className="line-discount">
                  {t("pos.discount")}
                  <input
                    aria-label={t("pos.discountFor", {
                      name: l.product.name,
                    })}
                    dir="ltr"
                    inputMode="decimal"
                    value={l.discount}
                    onChange={(e) => {
                      if (/^\d*(\.\d{0,2})?$/.test(e.target.value))
                        setCart((items) =>
                          items.map((item) =>
                            item.product.public_id === l.product.public_id
                              ? { ...item, discount: e.target.value || "0" }
                              : item,
                          ),
                        );
                    }}
                  />
                </label>
              )}
            </article>
          ))
        )}
      </div>
      <div className={`cart-summary ${breakdown ? "breakdown-open" : ""}`}>
        <div className="summary-row">
          <span>{t("pos.subtotal")}</span>
          <bdi>{totals.value?.subtotal ?? "—"}</bdi>
        </div>
        <div className="summary-row">
          <button
            className="text-button"
            disabled={!o.permissions.includes("sales.discount")}
            onClick={() => setDialog("discount")}
          >
            {t("pos.discounts")}
          </button>
          <bdi>
            −
            {totals.value
              ? formatted(
                  scaled(totals.value.line_discount) +
                    scaled(totals.value.cart_discount),
                )
              : "—"}
          </bdi>
        </div>
        <div className="summary-row">
          <span>{t("pos.tax")}</span>
          <bdi>{totals.value?.tax_total ?? "—"}</bdi>
        </div>
        <div className="cart-total">
          <strong>
            {t("pos.total")} <small>{o.business.tenant.currency}</small>
          </strong>
          <button
            type="button"
            className="text-button breakdown-toggle"
            aria-expanded={breakdown}
            onClick={() => setBreakdown((v) => !v)}
          >
            {breakdown ? t("pos.hideDetails") : t("pos.details")}
          </button>
          <strong>
            <bdi>{totals.value?.total ?? "—"}</bdi>
          </strong>
        </div>
        {exchange && (
          <ExchangeSummaryRows
            credit={exchange}
            newTotal={totals.value?.total ?? null}
            currency={o.business.tenant.currency}
          />
        )}
        <ErrorBox error={totals.error} />
        <button
          className="button full pay-button"
          disabled={
            (!cart.length && !exchange) ||
            busy ||
            !validShift ||
            !!totals.error ||
            (!!exchange && !online) ||
            (!!repairId && !!repairProblem)
          }
          onClick={showPayment}
        >
          <Wallet size={19} />
          {exchange ? t("exchange.settle") : t("pos.takePayment")}{" "}
          <kbd>{shortcuts.payment}</kbd>
        </button>
        <div className="row between cart-actions">
          <button
            className="text-button"
            disabled={!cart.length || !!exchange}
            onClick={() => setDialog("hold")}
          >
            <Pause size={15} />
            {t("pos.holdSale")}
          </button>
          <button className="text-button" onClick={() => setDialog("held")}>
            <RotateCcw size={15} />
            {t("pos.heldSales")}
          </button>
          <button
            className="text-button"
            disabled={!!exchangeBlocked || busy}
            title={exchangeBlocked || undefined}
            onClick={openExchange}
          >
            <Repeat size={15} />
            {t("exchange.button")}
          </button>
        </div>
        {exchangeBlocked && (
          <small className="muted exchange-unavailable">
            {exchangeBlocked}
          </small>
        )}
      </div>
    </>
  );
  // With returned items in the cart the mobile bar shows what actually changes hands.
  const barNet = exchange ? exchangeNet(exchange, totals.value?.total ?? "0.00") : null;
  return (
    <div className={`cashier ${compact ? "cashier-compact" : ""}`}>
      <header className="cashier-toolbar">
        <div>
          <span className="eyebrow">{t("pos.eyebrow")}</span>
          <h1>{o.business.tenant.name}</h1>
        </div>
        <div className="row cashier-tools">
          <button
            type="button"
            className="button secondary"
            aria-pressed={fullScreen}
            onClick={toggleFocusMode}
          >
            {fullScreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
            {t(fullScreen ? "pos.exitFullScreen" : "pos.fullScreen")}
          </button>
          <span className={`status-pill ${online ? "" : "offline-pill"}`}>
            {online ? t("pos.online") : t("pos.offline")} ·{" "}
            {t("pos.pendingCount", { count: pending })}
          </span>
          <button
            className="icon-button"
            aria-label={t("pos.sync")}
            disabled={busy || !online}
            onClick={synchronize}
          >
            <RefreshCw size={18} />
          </button>
          <Link className="button secondary" to="/sync">
            {t("pos.syncIssues")}
          </Link>
          <button
            className="icon-button"
            aria-label={t("pos.settings")}
            onClick={() => setDialog("settings")}
          >
            <Settings2 size={18} />
          </button>
          <button
            className="icon-button"
            aria-label={t("pos.showShortcuts")}
            onClick={() => setDialog("guide")}
          >
            <Keyboard size={19} />
          </button>
        </div>
      </header>
      {practice && (
        <div className="alert">
          {t("pos.practiceBanner")}
        </div>
      )}
      <ErrorBox error={error} />
      <div className="cashier-location-row">
        <OperationLocation
          setup={o.setup.data}
          branch={o.branch}
          warehouse={o.warehouse}
          onBranch={o.setBranch}
          onWarehouse={o.setWarehouse}
          disabled={!!cart.length || !!exchange || busy}
        />
        <button className="button secondary" onClick={() => setDialog("shift")}>
          {shift?.branch === o.branch
            ? t("pos.manageShift")
            : t("pos.openRegisterShift")}
        </button>
      </div>
      {!validShift && (
        <div className="alert">
          <Wallet size={18} />
          {t("pos.openShiftAlert")}
        </div>
      )}
      <div className="cashier-layout">
        <section className="cashier-products">
          <form
            className="scanner-search"
            onSubmit={(e) => {
              e.preventDefault();
              scan();
            }}
          >
            <ScanBarcode size={22} />
            <input
              ref={scanner}
              autoFocus
              data-scanner
              aria-label={t("pos.scanLabel")}
              value={search}
              onChange={(e) => {
                scanEdit.current++;
                setSearch(e.target.value);
              }}
              placeholder={t("pos.scanPlaceholder")}
              autoComplete="off"
              enterKeyHint="search"
            />
            <kbd>{shortcuts.search}</kbd>
            <button type="submit" className="button secondary">
              {t("pos.find")}
            </button>
          </form>
          <div className="pos-filters">
            <div className="tabs">
              {(
                [
                  ["all", t("pos.allProducts")],
                  ["favorites", t("pos.favorites")],
                  ["recent", t("pos.recent")],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  className={tab === key ? "active" : ""}
                  onClick={() => setTab(key)}
                >
                  {label}
                </button>
              ))}
            </div>
            <select
              aria-label={t("pos.filterCategory")}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="">{t("pos.allCategories")}</option>
              {[
                ...new Set(
                  (products.data ?? [])
                    .map((p) => p.category_name)
                    .filter(Boolean),
                ),
              ].map((c) => (
                <option key={c!}>{c}</option>
              ))}
            </select>
          </div>
          <ErrorBox error={products.error} />
          {products.isPending ? (
            <Loading />
          ) : !displayed.length ? (
            <div className="empty">
              <ShoppingBag size={32} />
              <h3>{t("pos.noProducts")}</h3>
              <p>
                {tab === "favorites"
                  ? t("pos.starHint")
                  : t("pos.tryAnother")}
              </p>
              <Link className="text-button" to="/catalog">
                {t("pos.openCatalog")}
              </Link>
            </div>
          ) : (
            <div className="pos-product-grid">
              {entries.map((entry) => {
                if (entry.kind === "group") {
                  const { group, variants } = entry;
                  const range = priceRange(variants, customer?.price_tier);
                  const photo = variants.find((v) => v.image)?.image ?? null;
                  return (
                    <article
                      className="pos-product-card variant-group-card"
                      key={`group:${group.public_id}`}
                    >
                      <button
                        className="product-add"
                        aria-haspopup="dialog"
                        aria-label={t("variants.groupCardLabel", {
                          name: group.name,
                          count: variants.length,
                        })}
                        onClick={() => {
                          setError(undefined);
                          setVariantChoice({ group, seed: variants });
                        }}
                      >
                        <ProductImage
                          image={photo}
                          name={group.name}
                          className="cashier-product-photo"
                        />
                        <strong>
                          <bdi>{group.name}</bdi>
                        </strong>
                        <small>
                          <bdi>
                            {group.options.map((o) => o.name).join(" · ")}
                          </bdi>
                        </small>
                        <span className="product-price">
                          <bdi>
                            {range && range.min !== range.max
                              ? t("variants.priceRange", {
                                  currency: o.business.tenant.currency,
                                  min: range.min,
                                  max: range.max,
                                })
                              : `${o.business.tenant.currency} ${range?.min ?? ""}`}
                          </bdi>
                        </span>
                        <VariantsBadge count={variants.length} />
                      </button>
                    </article>
                  );
                }
                const p = entry.product;
                return (
                <article className="pos-product-card" key={p.public_id}>
                  <button className="product-add" onClick={() => add(p)}>
                    <ProductImage
                      image={p.image}
                      name={p.name}
                      className="cashier-product-photo"
                    />
                    <strong>
                      <bdi>{p.name}</bdi>
                    </strong>
                    <small>
                      <bdi>{p.sku}</bdi>
                    </small>
                    <span className="product-price">
                      <bdi>
                        {o.business.tenant.currency}{" "}
                        {linePrice(p, customer?.price_tier)}
                      </bdi>
                    </span>
                    <small>
                      {p.track_stock
                        ? t("pos.inStock", {
                            quantity: p.stock_quantity,
                            unit: p.unit,
                          })
                        : t("pos.nonStock")}
                    </small>
                    <ExpiryBadge alert={expiry.byProduct.get(p.public_id)} />
                    {isSerialized(p) && (
                      <span className={`serial-badge ${online ? "" : "offline"}`}>
                        {!online
                          ? t("pos.serialNeedsInternet")
                          : p.serial_tracking === "imei"
                            ? t("serial.badgeImei")
                            : t("serial.badgeSerial")}
                      </span>
                    )}
                  </button>
                  <button
                    className={`favorite-button ${favoriteIds.includes(p.public_id) ? "selected" : ""}`}
                    aria-label={t(
                      favoriteIds.includes(p.public_id)
                        ? "pos.unfavorite"
                        : "pos.favorite",
                      { name: p.name },
                    )}
                    onClick={() =>
                      setFavoriteIds((ids) =>
                        ids.includes(p.public_id)
                          ? ids.filter((id) => id !== p.public_id)
                          : [...ids, p.public_id],
                      )
                    }
                  >
                    <Star size={16} />
                  </button>
                </article>
                );
              })}
            </div>
          )}
          <footer className="pos-catalog-footer">
            <button
              className="text-button"
              disabled={!online || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const db = businessStore(tenant, user);
                  try {
                    if (await db.outbox.count())
                      throw new Error(t("pos.syncBeforeCatalog"));
                  } finally {
                    db.close();
                  }
                  const count = await cacheCatalog(
                    tenant,
                    user,
                    o.branch,
                    o.warehouse,
                    (count) =>
                      setCacheProgress(t("pos.cachedProgress", { count })),
                  );
                  setCacheProgress(t("pos.cachedReady", { count }));
                  notify(t("pos.catalogRefreshed"));
                } catch (e) {
                  setError(e);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <CloudDownload size={16} />
              {t("pos.prepareOffline")}
            </button>
            <small>{cacheProgress || t("pos.cacheHint")}</small>
          </footer>
        </section>
        <aside className="cashier-cart">{cartView}</aside>
      </div>
      <button
        className="mobile-cart-summary button"
        onClick={() => setMobileCart(true)}
      >
        <ShoppingBag size={20} />
        {t(cart.length === 1 ? "pos.items.one" : "pos.items.other", {
          count: cart.length,
        })}
        {barNet ? (
          <span className="mobile-cart-net">
            <small>
              {barNet.direction === "pay"
                ? t("exchange.toPay")
                : barNet.direction === "refund"
                  ? t("exchange.toRefund")
                  : t("exchange.even")}
            </small>
            <bdi>
              {o.business.tenant.currency} {barNet.amount}
            </bdi>
          </span>
        ) : (
          <bdi>
            {o.business.tenant.currency} {totals.value?.total ?? "0.00"}
          </bdi>
        )}
      </button>
      <Modal
        open={mobileCart}
        onOpenChange={setMobileCart}
        title={t("pos.currentSaleCount", { count: cart.length })}
        description={t("pos.reviewItems")}
      >
        {cartView}
      </Modal>
      <VariantPicker
        choice={variantChoice}
        tenant={tenant}
        user={user}
        branch={o.branch}
        warehouse={o.warehouse}
        online={online}
        tier={customer?.price_tier}
        currency={o.business.tenant.currency}
        onPick={(p) => {
          // The chosen variant is an ordinary product: serialized ones open the serial
          // picker next, everything else goes straight into the cart.
          setVariantChoice(null);
          add(p, "1.000", false);
        }}
        onClose={() => {
          setVariantChoice(null);
          focusSearch();
        }}
      />
      <SerialPicker
        product={serialFor}
        warehouse={o.warehouse}
        online={online}
        initial={
          cart.find((l) => l.product.public_id === serialFor?.public_id)
            ?.serials ?? []
        }
        onConfirm={applySerials}
        onClose={() => {
          setSerialFor(null);
          focusSearch();
        }}
      />
      <Modal
        open={dialog === "payment"}
        onOpenChange={(v) => {
          if (!v) setDialog(null);
        }}
        title={exchange ? t("exchange.settleTitle") : t("pos.takePayment")}
        description={
          exchange
            ? t("exchange.settleDesc")
            : practice
              ? t("pos.paymentDescPractice")
              : online
                ? t("pos.paymentDescOnline")
                : t("pos.paymentDescOffline")
        }
      >
        {totals.value &&
          (exchange ? (
            <ExchangeSettle
              credit={exchange}
              newTotal={cart.length ? totals.value.total : "0.00"}
              currency={o.business.tenant.currency}
              busy={busy}
              error={error}
              creditAllowed={!!o.setup.data.modules.customer_credit}
              creditTo={exchange.sale.customer?.name ?? customer?.name ?? null}
              onRefund={(refunds) => settleExchange({ refunds })}
              onEven={() => settleExchange({})}
              payForm={
                <PaymentForm
                  total={exchangeNet(exchange, totals.value.total).amount}
                  currency={o.business.tenant.currency}
                  busy={busy}
                  online={online}
                  error={error}
                  credit={creditTender}
                  creditNote={creditNote}
                  onSubmit={(payments, overrideReason) =>
                    settleExchange({ payments, overrideReason })
                  }
                />
              }
            />
          ) : (
            <PaymentForm
              total={totals.value.total}
              currency={o.business.tenant.currency}
              busy={busy}
              online={online}
              error={error}
              credit={creditTender}
              creditNote={creditNote}
              onSubmit={finish}
            />
          ))}
      </Modal>
      <FindSaleDialog
        open={dialog === "exchange"}
        branch={o.branch}
        timezone={o.business.tenant.timezone}
        onPick={pickExchange}
        onClose={() => {
          setDialog(null);
          focusSearch();
        }}
      />
      <ReturnDoneDialog
        done={returnDone}
        paper={printWidth}
        onClose={() => {
          setReturnDone(null);
          setError(undefined);
          focusSearch();
        }}
      />
      <Modal
        open={dialog === "discount"}
        onOpenChange={(v) => {
          if (!v) setDialog(null);
        }}
        title={t("pos.cartDiscount")}
        description={t("pos.cartDiscountDesc")}
      >
        <label>
          {t("pos.discountAmount")}
          <input
            inputMode="decimal"
            dir="ltr"
            value={discount}
            disabled={!o.permissions.includes("sales.discount")}
            onChange={(e) => {
              if (/^\d*(\.\d{0,2})?$/.test(e.target.value))
                setDiscount(e.target.value || "0");
            }}
          />
        </label>
        <ErrorBox error={totals.error} />
        <button className="button full mt" onClick={() => setDialog(null)}>
          {t("pos.applyDiscount")}
        </button>
      </Modal>
      <Modal
        open={dialog === "customer"}
        onOpenChange={(v) => {
          if (!v) setDialog(null);
        }}
        title={t("pos.chooseCustomer")}
        description={t("pos.walkInNoProfile")}
      >
        <CustomerLookup
          branch={o.branch}
          online={online}
          showCredit={creditLookup}
          onChoose={(c) => {
            setCustomer(c);
            setDialog(null);
          }}
        />
      </Modal>
      <Modal
        open={dialog === "new"}
        onOpenChange={(v) => {
          if (!v) setDialog(null);
        }}
        title={t("pos.newSaleTitle")}
        description={t("pos.newSaleDesc")}
      >
        <button
          className="button full mt"
          onClick={() => {
            clearSale();
            focusSearch();
          }}
        >
          {t("pos.clearAndContinue")}
        </button>
      </Modal>
      <Modal
        open={dialog === "hold" || dialog === "held"}
        onOpenChange={(v) => {
          if (!v) setDialog(null);
        }}
        title={
          dialog === "hold" ? t("pos.holdTitle") : t("pos.resumeTitle")
        }
        description={t("pos.holdDesc")}
      >
        <HeldCarts
          branch={o.branch}
          tenant={tenant}
          user={user}
          mode={dialog === "hold" ? "hold" : "list"}
          cart={cart}
          customer={customer}
          discount={discount}
          online={online}
          onHold={() => {
            if (repairId) unlinkRepair();
            saleEpoch.current++;
            setCart([]);
            setCustomer(null);
            setDiscount("0.00");
            setDialog(null);
            notify(t("pos.cartHeld"));
          }}
          onResume={(lines, c, d) => {
            if (repairId) unlinkRepair();
            saleEpoch.current++;
            setCart(lines);
            setCustomer(c);
            setDiscount(d);
            setDialog(null);
          }}
        />
      </Modal>
      <Modal
        open={dialog === "calculator"}
        onOpenChange={(v) => {
          if (!v) setDialog(null);
        }}
        title={t("pos.calcTitle")}
        description={t("pos.calcDesc")}
      >
        <Calculator />
      </Modal>
      <Modal
        open={dialog === "guide"}
        onOpenChange={(v) => {
          if (!v) setDialog(null);
        }}
        title={t("pos.guideTitle")}
        description={t("pos.guideDesc")}
      >
        <div ref={guideRef}>
          <h2>{t("pos.guideHeading")}</h2>
          {(Object.entries(shortcuts) as [ShortcutAction, string][]).map(
            ([action, key]) => (
              <div className="detail-row" key={action}>
                <span>{t(`shortcut.${action}`)}</span>
                <kbd>{key}</kbd>
              </div>
            ),
          )}
        </div>
        <button
          className="button secondary full mt"
          onClick={() => {
            try {
              printElement(guideRef.current, "a4");
            } catch (e) {
              setError(e);
            }
          }}
        >
          <Printer size={16} />
          {t("pos.printGuide")}
        </button>
      </Modal>
      <Modal
        open={dialog === "settings"}
        onOpenChange={(v) => {
          if (!v) setDialog(null);
        }}
        title={t("pos.settingsTitle")}
        description={t("pos.settingsDesc")}
      >
        <label className="check-label">
          <input
            type="checkbox"
            checked={compact}
            onChange={(e) => setCompact(e.target.checked)}
          />
          {t("pos.compact")}
        </label>
        <label className="check-label">
          <input
            type="checkbox"
            checked={practice}
            disabled={!!cart.length || busy}
            onChange={(e) => setPractice(e.target.checked)}
          />
          {t("pos.practiceMode")}
        </label>
        <label>
          {t("pos.receiptPaper")}
          <select
            value={printWidth}
            onChange={(e) => setPaperChoice(e.target.value as PaperWidth)}
          >
            <option value="58">{t("paper.58")}</option>
            <option value="80">{t("paper.80")}</option>
            <option value="a4">{t("paper.a4")}</option>
          </select>
          {!paperChoice && (
            <small className="muted">{t("pos.paperDefault")}</small>
          )}
        </label>
        <p className="muted">{t("pos.printingNote")}</p>
        <ShortcutEditor
          value={shortcuts}
          onSave={(v) => {
            setShortcuts(v);
            notify(t("pos.shortcutsSaved"));
          }}
        />
        <button
          className="button secondary full mt"
          onClick={() => setDialog("walkthrough")}
        >
          {t("pos.replayWalkthrough")}
        </button>
      </Modal>
      <Modal
        open={dialog === "shift"}
        onOpenChange={(v) => {
          if (!v) setDialog(null);
        }}
        title={validShift ? t("pos.shiftTitle") : t("pos.openRegisterTitle")}
        description={t("pos.shiftDesc")}
      >
        <ShiftForm
          setup={o.setup.data}
          branch={o.branch}
          online={online}
          pending={pending}
          onSaved={() => {
            client.invalidateQueries({ queryKey: ["operations-bootstrap"] });
            setDialog(null);
            notify(t("pos.registerUpdated"));
          }}
        />
      </Modal>
      <Modal
        open={dialog === "walkthrough"}
        onOpenChange={(v) => {
          if (!v) setDialog(null);
        }}
        title={t("pos.walkthroughTitle")}
        description={t("pos.walkthroughDesc")}
      >
        <Walkthrough
          onDone={async () => {
            const db = businessStore(tenant, user);
            try {
              await db.metadata.put({ key: "walkthrough-seen", value: true });
            } catch (e) {
              setError(e);
            } finally {
              db.close();
            }
            setDialog(null);
            focusSearch();
          }}
        />
      </Modal>
      <Modal
        open={!!receipt}
        onOpenChange={(v) => {
          if (!v) {
            setReceipt(null);
            setError(undefined);
            focusSearch();
          }
        }}
        title={
          practice
            ? t("pos.practiceComplete")
            : receipt?.document.exchange
              ? t("exchange.done")
              : receipt?.status === "synced"
              ? t("pos.saleCompleted")
              : receipt?.status === "attention"
                ? t("pos.saleNeedsReview")
                : t("pos.saleSavedLocally")
        }
        description={
          practice
            ? t("pos.receiptDescPractice")
            : receipt?.status === "synced"
              ? t("pos.receiptDescSynced")
              : t("pos.receiptDescLocal")
        }
      >
        {receipt && (
          <>
            <ErrorBox error={error} />
            <Receipt
              ref={receiptRef}
              sale={receipt.document}
              pending={receipt.status !== "synced" && !practice}
            />
            <div className="row mt">
              <button
                className="button secondary"
                onClick={() => {
                  try {
                    printElement(receiptRef.current, printWidth);
                  } catch (e) {
                    setError(e);
                  }
                }}
              >
                <Printer size={17} />
                {t("pos.printReceipt")}
              </button>
              <button
                className="button"
                onClick={() => {
                  setReceipt(null);
                  setError(undefined);
                  focusSearch();
                }}
              >
                {t("pos.nextCustomer")}
                <Check size={17} />
              </button>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}

// Event-time timestamp for receipts (kept out of render code paths).
function isoNow() {
  return new Date().toISOString();
}
/**
 * Client-side mirror of the server's credit (khata) rules. Throws a cashier-readable
 * error, or returns the override reason to send when a credit manager exceeds the limit.
 */
function checkCredit({
  payments,
  total,
  online,
  practice,
  access,
  hasCustomer,
  info,
  currency,
  overrideReason,
}: {
  payments: SalePayload["payments"];
  total: string;
  online: boolean;
  practice: boolean;
  access: { sell: boolean; manage: boolean };
  hasCustomer: boolean;
  info: { enabled: boolean; available: bigint };
  currency: string;
  overrideReason?: string;
}): string | undefined {
  const creditRows = payments.filter((p) => p.method === "credit");
  if (!online) throw new Error(tr("pos.creditNeedsConnectionShort"));
  if (practice) throw new Error(tr("pos.practiceNoCredit"));
  if (!access.sell) throw new Error(tr("pos.noCreditPermission"));
  if (!hasCustomer) throw new Error(tr("pos.creditChooseCustomerFirst"));
  if (creditRows.length !== 1) throw new Error(tr("pos.singleCreditLine"));
  if (!info.enabled) throw new Error(tr("pos.creditNotEnabled"));
  const onKhata = scaled(creditRows[0].amount);
  const others = payments
    .filter((p) => p.method !== "credit")
    .reduce((a, p) => a + scaled(p.amount), 0n);
  if (onKhata > scaled(total) - others)
    throw new Error(tr("pos.creditMoreThanDue"));
  if (onKhata <= info.available) return undefined;
  if (!access.manage)
    throw new Error(
      tr("pos.overLimit", {
        amount: `${currency} ${formatted(info.available)}`,
      }),
    );
  const reason = overrideReason?.trim() ?? "";
  if (reason.length < 5 || reason.length > 500)
    throw new Error(tr("pos.overrideReasonNeeded"));
  return reason;
}
/**
 * Canonical tender rows (amounts, references) and what they add up to. Throws a
 * cashier-readable error when a row is invalid or the rows do not cover `total`.
 */
function normalizeTenders(rows: SalePayload["payments"], total: string) {
  const payments = rows.map((p) => {
    const amount = wireDecimal(p.amount, 2, 10, tr("pos.paymentAmount"));
    if (p.method === "cash" || p.method === "credit")
      return { method: p.method, amount };
    const reference = (p.reference ?? "").trim();
    if (!reference) throw new Error(tr("pos.needsReference"));
    if (reference.length > 120) throw new Error(tr("pos.referenceTooLong"));
    return { method: p.method, amount, reference };
  });
  const zeroCashSale =
    scaled(total) === 0n && payments.length === 1 && payments[0].method === "cash";
  if (!zeroCashSale && payments.some((p) => scaled(p.amount) <= 0n))
    throw new Error(tr("pos.amountPositive"));
  let paid = 0n;
  for (const p of payments) paid += scaled(p.amount);
  if (paid < scaled(total)) throw new Error(tr("pos.belowTotal"));
  return { payments, paid };
}
/** Cart lines in the `POST sales` line shape (canonical decimals, one serial per unit). */
function wireSaleLines(cart: CartLine[], tier?: string) {
  return cart.map((l) => {
    if (
      isSerialized(l.product) &&
      scaled(l.quantity, 3) !== BigInt(l.serials?.length ?? 0) * 1000n
    )
      throw new Error(
        tr("pos.serialMissing", {
          name: l.product.name,
          count: l.serials?.length ?? 0,
          quantity: l.quantity.replace(/\.0+$/, ""),
        }),
      );
    return {
      product: l.product.public_id,
      quantity: wireDecimal(
        l.quantity,
        3,
        7,
        tr("pos.quantityFor", { name: l.product.name }),
      ),
      discount: wireDecimal(
        l.discount,
        2,
        10,
        tr("pos.discountFor", { name: l.product.name }),
      ),
      ...(l.price !== undefined
        ? (() => {
            const price = wireDecimal(
              l.price,
              2,
              10,
              tr("repairs.pos.priceFor", { name: l.product.name }),
            );
            return { expected_unit_price: price, price_override: price };
          })()
        : { expected_unit_price: linePrice(l.product, tier) }),
      ...(isSerialized(l.product) ? { serials: l.serials ?? [] } : {}),
    };
  });
}
// Canonicalize a cashier-typed decimal ("5." -> "5.000") within the server's digit limits.
function wireDecimal(
  value: string,
  precision: number,
  wholeDigits: number,
  label: string,
) {
  const text = formatted(scaled(value || "0", precision), precision);
  if (text.startsWith("-") || text.split(".")[0].length > wholeDigits)
    throw new Error(tr("pos.outOfRange", { label }));
  return text;
}
function PaymentForm({
  total,
  currency,
  busy,
  online,
  error,
  credit,
  creditNote,
  onSubmit,
}: {
  total: string;
  currency: string;
  busy: boolean;
  online: boolean;
  error: unknown;
  /** Offered only online, with permission and a customer whose credit limit is above 0. */
  credit: { balance: string; available: string; canOverride: boolean } | null;
  creditNote: string;
  onSubmit: (p: SalePayload["payments"], overrideReason?: string) => void;
}) {
  const { t } = useI18n();
  const [rows, setRows] = useState<SalePayload["payments"]>([
    { method: "cash", amount: total },
  ]);
  const [override, setOverride] = useState("");
  let paid = 0n;
  let onKhata = 0n;
  let invalid = false;
  try {
    for (const r of rows) {
      paid += scaled(r.amount);
      if (r.method === "credit") onKhata += scaled(r.amount);
    }
  } catch {
    invalid = true;
  }
  const change = paid - scaled(total);
  const hasCredit = rows.some((r) => r.method === "credit");
  const creditRows = rows.filter((r) => r.method === "credit").length;
  const nonCredit = paid - onKhata;
  const remaining = scaled(total) - nonCredit;
  const overLimit =
    hasCredit && !!credit && !invalid && onKhata > scaled(credit.available);
  const reasonOk =
    override.trim().length >= 5 && override.trim().length <= 500;
  const creditProblem = !hasCredit
    ? ""
    : !online || !credit
      ? t("pos.creditNeedsConnectionShort")
      : creditRows > 1
        ? t("pos.singleCreditLine")
        : !invalid && onKhata <= 0n
          ? t("pos.enterKhataAmount")
          : !invalid && change > 0n
            ? t("pos.creditNoChange")
            : overLimit && !credit.canOverride
              ? t("pos.overLimit", {
                  amount: `${currency} ${credit.available}`,
                })
              : "";
  const blocked = !!creditProblem || (overLimit && !reasonOk);
  const putOnKhata = (amount: bigint) =>
    setRows((items) => [
      ...(amount === scaled(total)
        ? []
        : items.filter((r) => r.method !== "credit")),
      { method: "credit", amount: formatted(amount) },
    ]);
  const update = (
    index: number,
    patch: Partial<SalePayload["payments"][number]>,
  ) =>
    setRows((items) =>
      items.map((r, i) => (i === index ? { ...r, ...patch } : r)),
    );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(rows, overLimit ? override.trim() : undefined);
      }}
    >
      <div className="payment-amount">
        <bdi>
          {currency} {total}
        </bdi>
      </div>
      <ErrorBox error={error} />
      {rows.map((row, i) => (
        <div className="tender-row" key={i}>
          <div className="form-grid">
            <label>
              {t("pos.paymentMethod")}
              <select
                aria-label={t("pos.paymentMethodN", { n: i + 1 })}
                value={row.method}
                disabled={!online}
                onChange={(e) =>
                  update(i, { method: e.target.value as typeof row.method })
                }
              >
                <option value="cash">{t("pos.cashReceived")}</option>
                <option value="external_card">{t("pos.cardManual")}</option>
                <option value="bank_transfer">{t("pos.bankManual")}</option>
                {(credit || row.method === "credit") && (
                  <option
                    value="credit"
                    disabled={!credit || (row.method !== "credit" && hasCredit)}
                  >
                    {methodText(t, "credit")}
                  </option>
                )}
              </select>
            </label>
            <label>
              {row.method === "credit"
                ? t("pos.amountOnKhata")
                : t("pos.amountReceived")}
              <input
                aria-label={
                  row.method === "credit"
                    ? t("pos.amountOnKhataN", { n: i + 1 })
                    : t("pos.amountReceivedN", { n: i + 1 })
                }
                dir="ltr"
                autoFocus={i === 0}
                required
                inputMode="decimal"
                value={row.amount}
                onChange={(e) => update(i, { amount: e.target.value })}
              />
            </label>
          </div>
          {row.method !== "cash" && row.method !== "credit" && (
            <label>
              {t("pos.externalRef")}
              <input
                aria-label={t("pos.transactionRefN", { n: i + 1 })}
                dir="ltr"
                required
                maxLength={120}
                value={row.reference ?? ""}
                onChange={(e) => update(i, { reference: e.target.value })}
              />
              <small className="muted">{t("pos.confirmExternal")}</small>
            </label>
          )}
          {rows.length > 1 && (
            <button
              type="button"
              className="text-button danger-text"
              onClick={() =>
                setRows((items) => items.filter((_, j) => j !== i))
              }
            >
              {t("pos.removePayment")}
            </button>
          )}
        </div>
      ))}
      {rows.length === 1 && rows[0].method === "cash" && (
        <div className="denominations">
          {["100", "500", "1000", "5000"].map((amount) => (
            <button
              type="button"
              key={amount}
              className="button secondary"
              onClick={() => update(0, { amount: amount + ".00" })}
            >
              {amount}
            </button>
          ))}
          <button
            type="button"
            className="button secondary"
            onClick={() => update(0, { amount: total })}
          >
            {t("pos.exactAmount")}
          </button>
        </div>
      )}
      <button
        type="button"
        className="text-button mt"
        disabled={!online || rows.length >= 10}
        onClick={() =>
          setRows((items) => [
            ...items,
            {
              method: "external_card",
              amount: change < 0n ? formatted(-change) : "0.00",
              reference: "",
            },
          ])
        }
      >
        {t("pos.splitPayment")}
      </button>
      {credit && (
        <div className="credit-actions">
          <button
            type="button"
            className="text-button"
            onClick={() => putOnKhata(scaled(total))}
          >
            {t("pos.fullOnKhata")}
          </button>
          {!invalid && nonCredit > 0n && remaining > 0n && remaining !== onKhata && (
            <button
              type="button"
              className="text-button"
              onClick={() => putOnKhata(remaining)}
            >
              {t("pos.restOnKhata", { amount: formatted(remaining) })}
            </button>
          )}
          <small className="muted">
            {t("pos.khataAvailable", {
              balance: credit.balance,
              currency,
              available: credit.available,
            })}
          </small>
        </div>
      )}
      {!credit && creditNote && !hasCredit && (
        <p className="muted credit-note">{creditNote}</p>
      )}
      {creditProblem && (
        <div className="alert error compact" role="alert">
          {creditProblem}
        </div>
      )}
      {!creditProblem && overLimit && credit && (
        <div className="alert warn compact" role="status">
          <span>
            {t("pos.overLimitBy", {
              over: `${currency} ${formatted(onKhata - scaled(credit.available))}`,
              available: `${currency} ${credit.available}`,
            })}
          </span>
        </div>
      )}
      {!creditProblem && overLimit && credit?.canOverride && (
        <label>
          {t("pos.overrideReason")}
          <textarea
            dir="auto"
            required
            minLength={5}
            maxLength={500}
            rows={2}
            value={override}
            onChange={(e) => setOverride(e.target.value)}
          />
        </label>
      )}
      <div className="payment-amount" role="status" aria-live="polite">
        <span>
          {change < 0n
            ? t("pos.stillDue")
            : hasCredit
              ? t("pos.changeDueCash")
              : t("pos.changeDue")}
        </span>
        <strong>
          <bdi>{formatted(change < 0n ? -change : change)}</bdi>
        </strong>
      </div>
      <button
        className="button full pay-button"
        disabled={busy || invalid || change < 0n || blocked}
      >
        {busy
          ? hasCredit
            ? t("pos.savingCredit")
            : t("pos.saving")
          : t("pos.completeSale")}
      </button>
    </form>
  );
}
function HeldCarts({
  branch,
  tenant,
  user,
  mode,
  cart,
  customer,
  discount,
  online,
  onHold,
  onResume,
}: {
  branch: string;
  tenant: string;
  user: string;
  mode: "hold" | "list";
  cart: CartLine[];
  customer: Customer | null;
  discount: string;
  online: boolean;
  onHold: () => void;
  onResume: (
    lines: CartLine[],
    customer: Customer | null,
    discount: string,
  ) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [items, setItems] = useState<
    {
      key: string;
      name?: string;
      lines: CartLine[];
      customer: Customer | null;
      discount: string;
    }[]
  >([]);
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const db = businessStore(tenant, user);
    db.carts
      .toArray()
      .then((rows) =>
        setItems(rows.filter((r) => r.key.startsWith(`held:${branch}:`))),
      )
      .catch(setError)
      .finally(() => db.close());
  }, [tenant, user, branch]);
  async function hold() {
    setBusy(true);
    try {
      let id: string = crypto.randomUUID();
      if (online) {
        const saved = await ops<{ public_id: string }>(
          "held-sales",
          json("POST", {
            branch,
            name: name || t("pos.heldDefaultName"),
            payload: {
              lines: cart.map((l) => ({
                product: l.product.public_id,
                quantity: wireDecimal(
                  l.quantity,
                  3,
                  7,
                  t("pos.quantityFor", { name: l.product.name }),
                ),
                discount: wireDecimal(
                  l.discount,
                  2,
                  10,
                  t("pos.discountFor", { name: l.product.name }),
                ),
                ...(l.serials?.length ? { serials: l.serials } : {}),
              })),
              customer: customer?.public_id ?? null,
              cart_discount: wireDecimal(
                discount,
                2,
                10,
                t("pos.cartDiscount"),
              ),
            },
          }),
        );
        id = saved.public_id;
      }
      const db = businessStore(tenant, user);
      try {
        await db.carts.put({
          key: `held:${branch}:${id}`,
          name: name || t("pos.heldDefaultName"),
          lines: cart,
          customer,
          discount,
          updatedAt: new Date().toISOString(),
        });
      } finally {
        db.close();
      }
      onHold();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  async function resume(item: (typeof items)[number]) {
    if (cart.length) {
      setError(
        new Error(t("pos.resumeFirst")),
      );
      return;
    }
    setBusy(true);
    try {
      onResume(item.lines, item.customer, item.discount);
      const db = businessStore(tenant, user);
      try {
        await db.carts.delete(item.key);
      } finally {
        db.close();
      }
      if (online)
        await ops(`held-sales/${item.key.split(":").at(-1)}`, {
          method: "DELETE",
        }).catch(() => {});
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <ErrorBox error={error} />
      {mode === "hold" ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            hold();
          }}
        >
          <label>
            {t("pos.cartLabel")}
            <input
              dir="auto"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("pos.cartLabelPlaceholder")}
              maxLength={100}
            />
          </label>
          <p className="muted">
            {t(online ? "pos.holdSavedServer" : "pos.holdSavedDevice", {
              items: t(
                cart.length === 1 ? "pos.items.one" : "pos.items.other",
                { count: cart.length },
              ),
            })}
          </p>
          <button className="button full mt" disabled={busy || !cart.length}>
            {t("pos.holdCart")}
          </button>
        </form>
      ) : items.length ? (
        items.map((item) => (
          <div className="list-row" key={item.key}>
            <div>
              <strong>
                <bdi>{item.name ?? t("pos.heldDefaultName")}</bdi>
              </strong>
              <small>
                {t("pos.heldItemsDevice", {
                  items: t(
                    item.lines.length === 1
                      ? "pos.items.one"
                      : "pos.items.other",
                    { count: item.lines.length },
                  ),
                })}
              </small>
            </div>
            <button
              className="button secondary"
              disabled={busy || !!cart.length}
              onClick={() => resume(item)}
            >
              {t("pos.resume")}
            </button>
          </div>
        ))
      ) : (
        <p className="empty">{t("pos.noHeld")}</p>
      )}
    </>
  );
}
function Calculator() {
  const { t } = useI18n();
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [operation, setOperation] = useState("+");
  let result = "—";
  try {
    const x = scaled(a);
    const y = scaled(b);
    if (operation === "÷" && y === 0n) throw new Error(t("pos.divideZero"));
    result = formatted(
      operation === "+"
        ? x + y
        : operation === "-"
          ? x - y
          : operation === "×"
            ? (x * y) / 100n
            : y
              ? (x * 100n) / y
              : 0n,
    );
  } catch (e) {
    result = e instanceof Error ? e.message : t("pos.invalidAmount");
  }
  return (
    <>
      <label>
        {t("pos.firstAmount")}
        <input
          inputMode="decimal"
          dir="ltr"
          value={a}
          onChange={(e) => setA(e.target.value)}
        />
      </label>
      <label>
        {t("pos.operation")}
        <select
          value={operation}
          onChange={(e) => setOperation(e.target.value)}
        >
          {["+", "-", "×", "÷"].map((op) => (
            <option key={op}>{op}</option>
          ))}
        </select>
      </label>
      <label>
        {t("pos.secondAmount")}
        <input
          inputMode="decimal"
          dir="ltr"
          value={b}
          onChange={(e) => setB(e.target.value)}
        />
      </label>
      <p className="payment-amount" role="status">
        <bdi>{result}</bdi>
      </p>
    </>
  );
}
function ShortcutEditor({
  value,
  onSave,
}: {
  value: ShortcutMap;
  onSave: (v: ShortcutMap) => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(value);
  const invalid = validShortcuts(draft);
  // lib/shortcuts reports English text; show the cashier's language instead.
  const error = !invalid
    ? null
    : new Set(Object.values(draft)).size !== Object.values(draft).length
      ? t("pos.shortcutDuplicate")
      : t("pos.shortcutInvalid");
  return (
    <details className="mt">
      <summary>{t("pos.customizeShortcuts")}</summary>
      {(Object.entries(draft) as [ShortcutAction, string][]).map(
        ([action, key]) => (
          <label key={action}>
            {t(`shortcut.${action}`)}
            <input
              dir="ltr"
              value={key}
              onChange={(e) => setDraft({ ...draft, [action]: e.target.value })}
            />
          </label>
        ),
      )}
      <ErrorBox error={error ? new Error(error) : null} />
      <button
        className="button secondary full mt"
        disabled={!!error}
        onClick={() => onSave(draft)}
      >
        {t("pos.saveShortcuts")}
      </button>
    </details>
  );
}
function Walkthrough({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const [step, setStep] = useState(0);
  const steps: [MessageKey, MessageKey][] = [
    ["pos.walk1Title", "pos.walk1Body"],
    ["pos.walk2Title", "pos.walk2Body"],
    ["pos.walk3Title", "pos.walk3Body"],
    ["pos.walk4Title", "pos.walk4Body"],
  ];
  return (
    <>
      <p className="eyebrow">
        {t("pos.stepOf", { step: step + 1, total: steps.length })}
      </p>
      <h3>{t(steps[step][0])}</h3>
      <p className="muted mt">{t(steps[step][1])}</p>
      <div className="row between mt">
        <button className="text-button" onClick={onDone}>
          {t("pos.skipWalkthrough")}
        </button>
        <button
          className="button"
          onClick={() =>
            step === steps.length - 1 ? onDone() : setStep(step + 1)
          }
        >
          {step === steps.length - 1 ? t("pos.readyToBegin") : t("pos.nextTip")}
        </button>
      </div>
    </>
  );
}
function ShiftForm({
  setup,
  branch,
  online,
  pending,
  onSaved,
}: {
  setup: OpsSetup;
  branch: string;
  online: boolean;
  pending: number;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const [register, setRegister] = useState(
    setup.registers.find((r) => r.branch === branch)?.public_id ?? "",
  );
  const [amount, setAmount] = useState("0.00");
  const [type, setType] = useState("cash_in");
  const [reason, setReason] = useState("");
  const [action, setAction] = useState<"cash" | "close">("cash");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [key] = useState(crypto.randomUUID());
  const shift = setup.shift?.branch === branch ? setup.shift : null;
  const client = useQueryClient();
  // Bootstrap lists active registers only; a refreshed list may drop the chosen one.
  const registers = setup.registers.filter((r) => r.branch === branch);
  const selected = registers.some((r) => r.public_id === register)
    ? register
    : (registers[0]?.public_id ?? "");
  async function submit() {
    setBusy(true);
    setError(undefined);
    try {
      if (!online)
        throw new Error(t("pos.shiftNeedsConnection"));
      if (!shift)
        await ops(
          "shifts",
          json("POST", {
            branch,
            register: selected,
            opening_float: amount,
            idempotency_key: key,
          }),
        );
      else if (action === "close") {
        if (pending)
          throw new Error(t("pos.syncBeforeClose"));
        await ops(
          `shifts/${shift.public_id}/close`,
          json("POST", {
            actual_cash: amount,
            idempotency_key: key,
            note: reason,
          }),
        );
      } else
        await ops(
          `shifts/${shift.public_id}/cash-events`,
          json("POST", { amount, type, reason, idempotency_key: key }),
        );
      onSaved();
    } catch (e) {
      setError(e);
      // e.g. the register was deactivated in Settings: reload the active list.
      if (e instanceof ApiError && e.errors.register)
        void client.invalidateQueries({ queryKey: ["operations-bootstrap"] });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <ErrorBox error={error} />
      {shift ? (
        <>
          <p className="muted">
            {t("pos.openingFloatValue", { amount: shift.opening_float })}
            <br />
            {t("pos.expectedCash", { amount: shift.expected_cash })}
          </p>
          <label>
            {t("pos.action")}
            <select
              value={action}
              onChange={(e) => {
                setAction(e.target.value as typeof action);
                setAmount("0.00");
              }}
            >
              <option value="cash">{t("pos.recordCashMovement")}</option>
              <option value="close">{t("pos.closeReconcile")}</option>
            </select>
          </label>
          {action === "cash" && (
            <label>
              {t("pos.movement")}
              <select value={type} onChange={(e) => setType(e.target.value)}>
                <option value="cash_in">{t("pos.cashIn")}</option>
                <option value="cash_out">{t("pos.cashOut")}</option>
                <option value="cash_expense">{t("pos.cashExpense")}</option>
              </select>
            </label>
          )}
        </>
      ) : (
        <label>
          {t("pos.register")}
          <select
            value={selected}
            onChange={(e) => setRegister(e.target.value)}
          >
            {registers.map((r) => (
              <option key={r.public_id} value={r.public_id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        {!shift
          ? t("pos.openingFloat")
          : action === "close"
            ? t("pos.actualCash")
            : t("pos.cashAmount")}
        <input
          required
          inputMode="decimal"
          dir="ltr"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </label>
      {shift && (
        <label>
          {action === "close" ? t("pos.closingNote") : t("pos.reason")}
          <input
            dir="auto"
            value={reason}
            required={action === "cash"}
            minLength={action === "cash" ? 3 : 0}
            maxLength={255}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
      )}
      <button
        className="button full mt"
        disabled={busy || !online || (!shift && !selected)}
      >
        {!shift
          ? t("pos.openShift")
          : action === "close"
            ? t("pos.closeShift")
            : t("pos.recordCashMovement")}
      </button>
    </form>
  );
}
