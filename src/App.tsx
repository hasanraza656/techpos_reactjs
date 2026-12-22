import {
  createContext,
  useContext,
  useEffect,
  useState,
  lazy,
  Suspense,
} from "react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  NavLink,
  Outlet,
  useNavigate,
  useLocation,
  Link,
} from "react-router-dom";
import {
  LayoutDashboard,
  Sparkles,
  SlidersHorizontal,
  Languages,
  Users,
  CreditCard,
  Shield,
  Menu,
  Search,
  Bell,
  LogOut,
  Wifi,
  WifiOff,
  ChevronRight,
  Store,
  AlertTriangle,
  CheckCircle2,
  ArrowUpRight,
  Sun,
  Moon,
  ScanBarcode,
  Package,
  ClipboardList,
  RefreshCw,
  ReceiptText,
  ChartColumn,
  Lightbulb,
  Truck,
  PackagePlus,
  ClipboardCheck,
  Tags,
  CalendarClock,
  ScanSearch,
  Wrench,
} from "lucide-react";
const IntelligencePage = lazy(() =>
  import("./pages/Intelligence").then((m) => ({ default: m.IntelligencePage })),
);
const SettingsPage = lazy(() =>
  import("./pages/Settings").then((m) => ({ default: m.SettingsPage })),
);
import { SetupChecklist } from "./components/SetupChecklist";
import { SetupResume } from "./components/SetupResume";
import { shouldPromptSetup } from "./lib/setupReminder";
import { useFocusMode } from "./lib/focusMode";
import { ExpiryAlertCards, TodayOverview } from "./components/TodayOverview";
import { RepairsReadyCard } from "./components/RepairsReadyCard";
const SalesPage = lazy(() =>
  import("./pages/Sales").then((m) => ({ default: m.SalesPage })),
);
const ReportsPage = lazy(() =>
  import("./pages/Sales").then((m) => ({ default: m.ReportsPage })),
);
const CashierPage = lazy(() =>
  import("./pages/Cashier").then((m) => ({ default: m.CashierPage })),
);
const CatalogPage = lazy(() =>
  import("./pages/Catalog").then((m) => ({ default: m.CatalogPage })),
);
const InventoryPage = lazy(() =>
  import("./pages/Catalog").then((m) => ({ default: m.InventoryPage })),
);
const CustomersPage = lazy(() =>
  import("./pages/Operations").then((m) => ({ default: m.CustomersPage })),
);
const StockCountsPage = lazy(() =>
  import("./pages/StockCounts").then((m) => ({ default: m.StockCountsPage })),
);
const BarcodeLabelsPage = lazy(() =>
  import("./pages/BarcodeLabels").then((m) => ({
    default: m.BarcodeLabelsPage,
  })),
);
const SerialLookupPage = lazy(() =>
  import("./pages/SerialLookup").then((m) => ({
    default: m.SerialLookupPage,
  })),
);
const ExpiryPage = lazy(() =>
  import("./pages/Expiry").then((m) => ({ default: m.ExpiryPage })),
);
const RepairsPage = lazy(() =>
  import("./pages/Repairs").then((m) => ({ default: m.RepairsPage })),
);
const SuppliersPage = lazy(() =>
  import("./pages/Suppliers").then((m) => ({ default: m.SuppliersPage })),
);
const PurchasingPage = lazy(() =>
  import("./pages/Purchasing").then((m) => ({ default: m.PurchasingPage })),
);
const SyncPage = lazy(() =>
  import("./pages/Operations").then((m) => ({ default: m.SyncPage })),
);
const AuthPage = lazy(() =>
  import("./pages/Auth").then((m) => ({ default: m.AuthPage })),
);
const OnboardingPage = lazy(() =>
  import("./pages/Configuration").then((m) => ({ default: m.OnboardingPage })),
);
const ModulesPage = lazy(() =>
  import("./pages/Configuration").then((m) => ({ default: m.ModulesPage })),
);
const LabelsPage = lazy(() =>
  import("./pages/Configuration").then((m) => ({ default: m.LabelsPage })),
);
const RolesPage = lazy(() =>
  import("./pages/Configuration").then((m) => ({ default: m.RolesPage })),
);
const SubscriptionPage = lazy(() =>
  import("./pages/Subscriptions").then((m) => ({
    default: m.SubscriptionPage,
  })),
);
const PlatformPage = lazy(() =>
  import("./pages/platform/Portal").then((m) => ({ default: m.PlatformPage })),
);
const TeamPage = lazy(() =>
  import("./pages/Identity").then((m) => ({ default: m.TeamPage })),
);
const InvitationPage = lazy(() =>
  import("./pages/Identity").then((m) => ({ default: m.InvitationPage })),
);
const AccountPage = lazy(() =>
  import("./pages/Identity").then((m) => ({ default: m.AccountPage })),
);
import { api, json, useClient, ApiError } from "./lib/api";
import { liveQuery } from "dexie";
import { businessStore, clearBusinessData, deviceId } from "./lib/offline";
import { assertNoPendingSales } from "./lib/offline";
import {
  cachedMe,
  cachedBusiness,
  cachedOperations,
} from "./lib/sessionCache";
import type { OpsSetup } from "./lib/operations";
import { SUPPLIER_KEYS } from "./lib/purchasing";
import type { Business, Me } from "./lib/types";
import { ErrorBox, Loading, Modal, PageTitle } from "./components/ui";
import { LanguageToggle } from "./components/LanguageSwitcher";
import { I18nProvider } from "./i18n";
import { translate, useI18n } from "./i18n/core";
import type { MessageKey } from "./i18n/core";
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
      staleTime: 15000,
      refetchOnWindowFocus: false,
    },
  },
});
const Workspace = createContext<{ me: Me; business: Business } | null>(null);
export const useWorkspace = () => {
  const c = useContext(Workspace);
  if (!c) throw new Error("Missing workspace");
  return c;
};
// `permission` hides pages whose data endpoints require a business-wide
// permission; branch-scoped operational pages stay visible and self-gate.
// `module` + `anyOf` hide add-on pages until the operations bootstrap says the module
// is on and the member holds one of the keys (business-wide or in any branch).
// `anyOf` without `module` only needs one of the keys.
const nav: {
  to: string;
  name: MessageKey;
  icon: typeof LayoutDashboard;
  permission?: string;
  module?: "suppliers" | "purchases" | "inventory" | "repairs";
  anyOf?: readonly string[];
}[] = [
  { to: "/", name: "nav.overview", icon: LayoutDashboard },
  { to: "/pos", name: "nav.cashier", icon: ScanBarcode },
  { to: "/catalog", name: "nav.catalog", icon: Package },
  {
    to: "/barcode-labels",
    name: "nav.barcodeLabels",
    icon: Tags,
    anyOf: ["products.view"],
  },
  { to: "/inventory", name: "nav.inventory", icon: ClipboardList },
  {
    to: "/expiry",
    name: "nav.expiry",
    icon: CalendarClock,
    module: "inventory",
    anyOf: ["inventory.view", "products.view"],
  },
  {
    to: "/stock-counts",
    name: "nav.stockCounts",
    icon: ClipboardCheck,
    module: "inventory",
    anyOf: ["inventory.count", "inventory.adjust"],
  },
  { to: "/customers", name: "nav.customers", icon: Users },
  {
    to: "/suppliers",
    name: "nav.suppliers",
    icon: Truck,
    module: "suppliers",
    anyOf: SUPPLIER_KEYS,
  },
  {
    to: "/purchasing",
    name: "nav.purchasing",
    icon: PackagePlus,
    module: "purchases",
    anyOf: ["purchases.create", "purchases.receive"],
  },
  {
    to: "/repairs",
    name: "repairs.nav",
    icon: Wrench,
    module: "repairs",
    anyOf: ["repairs.manage"],
  },
  { to: "/sales", name: "nav.sales", icon: ReceiptText },
  {
    to: "/serial-lookup",
    name: "nav.serialLookup",
    icon: ScanSearch,
    anyOf: ["sales.view", "inventory.view"],
  },
  { to: "/reports", name: "nav.reports", icon: ChartColumn },
  { to: "/intelligence", name: "nav.intelligence", icon: Lightbulb },
  { to: "/sync", name: "nav.sync", icon: RefreshCw },
  {
    to: "/onboarding",
    name: "nav.onboarding",
    icon: Sparkles,
    permission: "onboarding.manage",
  },
  { to: "/settings", name: "nav.settings", icon: SlidersHorizontal },
  { to: "/modules", name: "nav.modules", icon: SlidersHorizontal },
  { to: "/labels", name: "nav.labels", icon: Languages },
  {
    to: "/roles",
    name: "nav.roles",
    icon: Users,
    permission: "roles.manage",
  },
  {
    to: "/team",
    name: "nav.team",
    icon: Users,
    permission: "employees.view",
  },
  { to: "/account", name: "nav.account", icon: Shield },
  {
    to: "/subscription",
    name: "nav.subscription",
    icon: CreditCard,
    permission: "subscriptions.view",
  },
];
function Shell() {
  const { t } = useI18n();
  const location = useLocation();
  // Full screen applies to the cashier only; other pages always keep their menus.
  const focusWanted = useFocusMode((state) => state.on);
  const onPos = location.pathname === "/pos";
  const me = useQuery({
    queryKey: ["me"],
    queryFn: cachedMe,
    networkMode: "always",
  });
  const client = useQueryClient();
  const navigate = useNavigate();
  const { tenant, setTenant, notify } = useClient();
  const [mobile, setMobile] = useState(false);
  const [search, setSearch] = useState("");
  const [online, setOnline] = useState(navigator.onLine);
  const [pending, setPending] = useState(0);
  const [dark, setDark] = useState(
    localStorage.getItem("techpos:theme") === "dark",
  );
  const [logoutError, setLogoutError] = useState<unknown>();
  const business = useQuery({
    queryKey: ["business", tenant],
    queryFn: () => cachedBusiness(me.data!, tenant),
    networkMode: "always",
    enabled: !!tenant && !!me.data,
  });
  const ops = useQuery<OpsSetup>({
    queryKey: ["operations-bootstrap", tenant],
    queryFn: () => cachedOperations(me.data!.user.public_id, tenant),
    networkMode: "always",
    enabled: !!tenant && !!me.data && !!business.data,
  });
  useEffect(() => {
    if (
      me.data &&
      !me.data.tenants.some(
        (t) => t.public_id === tenant && t.status === "active",
      )
    ) {
      const saved = localStorage.getItem(
        `techpos:active-business:${me.data.user.public_id}`,
      );
      setTenant(
        me.data.tenants.find(
          (t) => t.public_id === saved && t.status === "active",
        )?.public_id ??
          me.data.tenants.find((t) => t.status === "active")?.public_id ??
          "",
      );
    }
    if (
      me.data &&
      tenant &&
      me.data.tenants.some(
        (t) => t.public_id === tenant && t.status === "active",
      )
    )
      localStorage.setItem(
        `techpos:active-business:${me.data.user.public_id}`,
        tenant,
      );
  }, [me.data, tenant, setTenant]);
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
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("techpos:theme", dark ? "dark" : "light");
  }, [dark]);
  useEffect(() => {
    if (!tenant || !me.data) return;
    const db = businessStore(tenant, me.data.user.public_id);
    const subscription = liveQuery(() => db.outbox.count()).subscribe({
      next: setPending,
      error: () => setPending(0),
    });
    api(
      "devices",
      json("POST", {
        device_identifier: deviceId(),
        name: navigator.userAgent.slice(0, 90),
        schema_version: 1,
      }),
    ).catch(() => {});
    return () => {
      subscription.unsubscribe();
      db.close();
    };
  }, [tenant, me.data]);
  async function switchTenant(value: string) {
    try {
      await client.cancelQueries();
      client.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
      setTenant(value);
      await api("business/switch", json("POST", {}));
      navigate("/");
    } catch (e) {
      notify(e instanceof Error ? e.message : t("shell.switchFailed"));
    }
  }
  async function logout() {
    try {
      if (me.data) await assertNoPendingSales(me.data.user.public_id);
      await api("auth/logout", json("POST", {}));
      if (me.data) await clearBusinessData(me.data.user.public_id);
      client.clear();
      setTenant("");
      navigate("/login");
    } catch (e) {
      setLogoutError(e);
    }
  }
  // Add-on pages (suppliers/purchasing/stock count) show only once the bootstrap confirms
  // the module; the query is shared with every page that uses useOperations().
  const setup = ops.data;
  const granted = (anyOf: readonly string[]) =>
    anyOf.some(
      (key) =>
        !!business.data?.permissions.includes(key) ||
        !!setup?.branches.some((b) => b.permissions.includes(key)),
    );
  const moduleVisible = (
    module: "suppliers" | "purchases" | "inventory" | "repairs",
    anyOf: readonly string[],
  ) =>
    !!setup?.modules[module] &&
    (module !== "purchases" || !!setup.modules.suppliers) &&
    anyOf.some(
      (key) =>
        !!business.data?.permissions.includes(key) ||
        setup.branches.some((b) => b.permissions.includes(key)),
    );
  if (me.error instanceof ApiError && me.error.status === 401)
    return <Navigate to="/login" replace />;
  const activeTenants =
    me.data?.tenants.filter((t) => t.status === "active") ?? [];
  if (me.isPending || (!tenant && activeTenants.length)) return <Loading />;
  if (me.error)
    return (
      <main className="standalone">
        <ErrorBox error={me.error} />
        <button className="button" onClick={() => me.refetch()}>
          {t("common.tryAgain")}
        </button>
      </main>
    );
  if (!me.data) return null;
  // Memberships of suspended/closed businesses never become the active tenant,
  // so treat "none active" like "none" instead of spinning forever.
  if (!activeTenants.length)
    return (
      <main className="standalone">
        <ErrorBox error={logoutError} />
        <h1>{t("shell.noMembership")}</h1>
        <p>{t("shell.noMembershipHelp")}</p>
        <button className="button" onClick={logout}>
          {t("shell.signOut")}
        </button>
      </main>
    );
  if (
    location.pathname === "/" &&
    business.data &&
    business.data.permissions.includes("onboarding.manage") &&
    shouldPromptSetup(business.data.tenant.public_id, business.data.onboarding)
  )
    return <Navigate to="/onboarding" replace />;
  const visibleNav = nav.filter(
    (n) =>
      (!n.permission ||
        !business.data ||
        business.data.permissions.includes(n.permission)) &&
      (n.module
        ? moduleVisible(n.module, n.anyOf ?? [])
        : !n.anyOf || granted(n.anyOf)),
  );
  // Match the page name in the current language and in English, so either works.
  const term = search.trim().toLowerCase();
  const matches = visibleNav.filter(
    (n) =>
      t(n.name).toLowerCase().includes(term) ||
      translate("en", n.name).toLowerCase().includes(term),
  );
  const menu = (
    <>
      <Link to="/" className="brand">
        <span className="brand-mark">
          T<span>•</span>
        </span>
        {/* Brand wordmark stays one left-to-right word in RTL layouts. */}
        <span dir="ltr">
          tech<span className="brand-light">pos</span>
        </span>
      </Link>
      <div className="business-select">
        <label>{t("shell.yourBusinessCaption")}</label>
        <select
          aria-label={t("shell.yourBusiness")}
          value={tenant}
          onChange={(e) => switchTenant(e.target.value)}
        >
          {activeTenants.map((t) => (
            <option key={t.public_id} value={t.public_id}>
              {t.name}
            </option>
          ))}
        </select>
      </div>
      <p className="nav-caption">{t("shell.workspaceCaption")}</p>
      <nav aria-label={t("shell.mainNav")}>
        {visibleNav.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.to === "/"}
            onClick={() => setMobile(false)}
          >
            <n.icon size={19} />
            {t(n.name)}
          </NavLink>
        ))}
        {(me.data.user.is_superadmin || me.data.user.platform_access) && (
          <NavLink to="/platform" onClick={() => setMobile(false)}>
            <Shield size={19} />
            {t("nav.platform")}
          </NavLink>
        )}
      </nav>
      <div className="sidebar-bottom">
        <span className="avatar">{me.data.user.name.slice(0, 1)}</span>
        <div>
          <strong>{me.data.user.name}</strong>
          <small>
            {business.data
              ? t("shell.plan", { plan: business.data.plan.name })
              : t("shell.yourPlan")}
          </small>
        </div>
        <button
          className="icon-button"
          aria-label={t("shell.signOut")}
          onClick={logout}
        >
          <LogOut size={18} />
        </button>
      </div>
    </>
  );
  return (
    <div
      className={`app-layout ${onPos ? "pos-screen" : ""} ${onPos && focusWanted ? "pos-focus" : ""}`}
    >
      <a href="#main-content" className="skip-link">
        {t("shell.skip")}
      </a>
      <aside className="sidebar">{menu}</aside>
      <Modal
        open={mobile}
        onOpenChange={setMobile}
        title={t("shell.mobileTitle")}
        description={t("shell.mobileDesc")}
      >
        {menu}
      </Modal>
      <div className="app-body">
        <header className="topbar">
          <button
            className="icon-button mobile-menu"
            aria-label={t("shell.openNav")}
            onClick={() => setMobile(true)}
          >
            <Menu />
          </button>
          <div className="global-search">
            <Search size={18} />
            <input
              aria-label={t("shell.searchLabel")}
              placeholder={t("shell.searchPlaceholder")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <div className="search-results">
                {matches.map((n) => (
                  <Link key={n.to} to={n.to} onClick={() => setSearch("")}>
                    {t(n.name)}
                    <ChevronRight size={14} className="flip-rtl" />
                  </Link>
                ))}
                {!matches.length && <p>{t("shell.noMatch")}</p>}
              </div>
            )}
          </div>
          <div className="row topbar-actions">
            {!onPos && (
              <Link to="/pos" className="button topbar-pos">
                <ScanBarcode size={18} aria-hidden="true" />
                {t("shell.openPos")}
              </Link>
            )}
            <span className={`connection ${online ? "" : "is-offline"}`}>
              {online ? <Wifi size={15} /> : <WifiOff size={15} />}
              <span>
                {online ? t("shell.connected") : t("shell.offline")} ·{" "}
                {t("shell.queued", { count: pending })}
              </span>
            </span>
            <LanguageToggle />
            <button
              className="icon-button"
              onClick={() => setDark(!dark)}
              aria-label={dark ? t("shell.lightTheme") : t("shell.darkTheme")}
            >
              {dark ? <Sun size={19} /> : <Moon size={19} />}
            </button>
          </div>
        </header>
        <main id="main-content" className="main-content">
          <ErrorBox error={logoutError} />
          {!me.data.user.email_verified_at && (
            <div className="alert">
              <Bell size={18} />
              <span>{t("shell.verifyEmail")}</span>
              <button
                className="text-button"
                onClick={() =>
                  api<{ message: string }>(
                    "auth/verification-notification",
                    json("POST", {}),
                  )
                    .then((r) => notify(r.message))
                    .catch((e) => notify(e.message))
                }
              >
                {t("shell.resend")}
              </button>
            </div>
          )}
          {business.isPending ? (
            <Loading />
          ) : business.error ? (
            <>
              <ErrorBox error={business.error} />
              <button className="button" onClick={() => business.refetch()}>
                {t("common.retry")}
              </button>
            </>
          ) : (
            business.data && (
              <Workspace.Provider
                value={{ me: me.data, business: business.data }}
              >
                <Outlet />
              </Workspace.Provider>
            )
          )}
        </main>
        <footer className="app-footer">
          <span>{t("shell.footerTagline")}</span>
          <span>{t("shell.footerHint")}</span>
        </footer>
      </div>
    </div>
  );
}
function Overview() {
  const { t } = useI18n();
  const { me, business } = useWorkspace();
  const canSetup = business.permissions.includes("onboarding.manage");
  return (
    <>
      <PageTitle
        eyebrow={t("overview.eyebrow")}
        title={t("overview.hello", { name: me.user.name.split(" ")[0] })}
        description={t("overview.description")}
        action={
          canSetup && (
            <Link to="/onboarding" className="button">
              <Sparkles size={17} />
              {t("overview.personalize")}
            </Link>
          )
        }
      />
      <SetupResume />
      <div className="welcome-panel">
        <div>
          <span className="badge">{t("overview.badge")}</span>
          <h2>
            {t("overview.headline1")}
            <br />
            {t("overview.headline2")}
          </h2>
          <p>
            {t("overview.lead1")}
            <br className="desktop-only" /> {t("overview.lead2")}
          </p>
          {canSetup && (
            <Link to="/onboarding" className="button white">
              {t("overview.continueSetup")}
              <ArrowUpRight size={17} className="flip-rtl" />
            </Link>
          )}
        </div>
        <div className="workspace-art" aria-hidden="true">
          <div className="art-icon">
            <Store size={55} />
          </div>
          <div className="art-line">
            <CheckCircle2 />
            {t("overview.artReady")}
          </div>
          <div className="art-line">
            <Shield />
            {t("overview.artData")}
          </div>
        </div>
      </div>
      <TodayOverview />
      <ExpiryAlertCards />
      <RepairsReadyCard />
      <SetupChecklist />
      <div className="stats-grid mt">
        <article className="stat">
          <span>{t("overview.currentPlan")}</span>
          <strong>{business.plan.name}</strong>
          <small>
            <bdi>
              {t("overview.perMonth", {
                amount: Number(
                  business.plan.prices[0]?.amount ?? 0,
                ).toLocaleString("en-PK"),
              })}
            </bdi>
          </small>
        </article>
        <article className="stat">
          <span>{t("overview.locations")}</span>
          <strong>
            {business.branches.length.toString().padStart(2, "0")}
          </strong>
          <small>
            {t("overview.ofBranches", {
              limit: business.plan.limits.branches,
            })}
          </small>
        </article>
        <article className="stat">
          <span>{t("overview.timezone")}</span>
          <strong className="stat-small">
            <bdi>{business.tenant.timezone}</bdi>
          </strong>
          <small>{t("overview.utc")}</small>
        </article>
      </div>
      <div className="section-heading">
        <h2>{t("overview.nextSteps")}</h2>
        <span className="muted">{t("overview.fits")}</span>
      </div>
      <div className="cards-grid">
        {[
          {
            to: "/modules",
            icon: SlidersHorizontal,
            title: t("overview.modulesTitle"),
            body: t("overview.modulesBody"),
          },
          {
            to: "/roles",
            icon: Users,
            title: t("overview.rolesTitle"),
            body: t("overview.rolesBody"),
            permission: "roles.manage",
          },
          {
            to: "/labels",
            icon: Languages,
            title: t("overview.labelsTitle"),
            body: t("overview.labelsBody"),
          },
        ]
          .filter(
            (c) => !c.permission || business.permissions.includes(c.permission),
          )
          .map((c) => (
            <Link to={c.to} key={c.to} className="action-card">
              <c.icon size={24} />
              <h3>{c.title}</h3>
              <p>{c.body}</p>
              <span>
                {t("overview.getStarted")}
                <ArrowUpRight size={17} className="flip-rtl" />
              </span>
            </Link>
          ))}
      </div>
      <BusinessLocations />
    </>
  );
}
function BusinessLocations() {
  const { t } = useI18n();
  const { me, business } = useWorkspace();
  const client = useQueryClient();
  const notify = useClient((s) => s.notify);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const canManage = business.permissions.includes("branches.manage");
  const limit = Number(business.plan.limits.branches ?? 0);
  const atLimit = business.branches.length >= limit;
  const verified = !!me.user.email_verified_at;
  function close(next: boolean) {
    if (busy) return;
    setOpen(next);
    if (!next) {
      setName("");
      setAddress("");
      setPhone("");
      setError(undefined);
    }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await api(
        "branches",
        json("POST", {
          name: name.trim(),
          address: address.trim() || null,
          phone: phone.trim() || null,
        }),
      );
      await client.invalidateQueries({ queryKey: ["business"] });
      await client.invalidateQueries({ queryKey: ["operations-bootstrap"] });
      notify(t("branches.added", { name: name.trim() }));
      setBusy(false);
      close(false);
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }
  return (
    <section className="panel mt">
      <div className="section-heading">
        <div>
          <h2>{t("overview.locations")}</h2>
          <p className="muted">
            {t("branches.count", {
              count: business.branches.length,
              limit,
            })}
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            className="button secondary"
            onClick={() => setOpen(true)}
            disabled={atLimit || !verified}
            title={
              !verified
                ? t("branches.verifyTitle")
                : atLimit
                  ? t("branches.limitTitle")
                  : undefined
            }
          >
            <Store size={16} />
            {t("branches.add")}
          </button>
        )}
      </div>
      {canManage && (atLimit || !verified) && (
        <p className="muted">
          {!verified ? (
            t("branches.verifyNote")
          ) : (
            <>
              {t("branches.limitReached")}{" "}
              <Link to="/subscription">{t("branches.upgrade")}</Link>
            </>
          )}
        </p>
      )}
      {business.branches.map((b) => (
        <div className="list-row" key={b.public_id}>
          <Store size={21} />
          <div>
            <strong>{b.name}</strong>
            <small>{b.address ?? t("branches.noAddress")}</small>
            {b.phone && (
              <small>
                <bdi dir="ltr">{b.phone}</bdi>
              </small>
            )}
          </div>
          <span className="status-pill">{t("branches.active")}</span>
        </div>
      ))}
      {(canManage || business.permissions.includes("branches.view")) && (
        <Link to="/settings" className="text-button">
          {t("branchSettings.manageLink")}
        </Link>
      )}
      <Modal
        open={open}
        onOpenChange={close}
        title={t("branches.modalTitle")}
        description={t("branches.modalDesc")}
      >
        <form onSubmit={submit}>
          <ErrorBox error={error} />
          <div className="form-grid">
            <label className="span-two">
              {t("branches.name")}
              <input
                required
                autoFocus
                maxLength={150}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label className="span-two">
              {t("branches.address")}
              <input
                maxLength={255}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
            </label>
            <label className="span-two">
              {t("branchSettings.phone")}
              <input
                type="tel"
                inputMode="tel"
                dir="ltr"
                maxLength={30}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </label>
          </div>
          <button
            type="submit"
            className="button mt"
            disabled={busy || !name.trim()}
          >
            {busy ? t("branches.adding") : t("branches.add")}
          </button>
        </form>
      </Modal>
    </section>
  );
}
export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <I18nProvider>
        <GlobalToast />
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="invitations/:token" element={<InvitationPage />} />
            <Route path="account" element={<AccountPage />} />
            {(
              [
                "login",
                "register",
                "forgot-password",
                "reset-password",
              ] as const
            ).map((mode) => (
              <Route
                key={mode}
                path={`/${mode}`}
                element={<AuthPage mode={mode} />}
              />
            ))}
            <Route path="platform/*" element={<PlatformPage />} />
            <Route element={<Shell />}>
              <Route index element={<Overview />} />
              <Route path="pos" element={<CashierPage />} />
              <Route path="catalog" element={<CatalogPage />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="inventory" element={<InventoryPage />} />
              <Route path="barcode-labels" element={<BarcodeLabelsPage />} />
              <Route path="expiry" element={<ExpiryPage />} />
              <Route path="stock-counts" element={<StockCountsPage />} />
              <Route path="stock-counts/:id" element={<StockCountsPage />} />
              <Route path="customers" element={<CustomersPage />} />
              <Route path="suppliers" element={<SuppliersPage />} />
              <Route path="purchasing" element={<PurchasingPage />} />
              <Route path="repairs" element={<RepairsPage />} />
              <Route path="repairs/:id" element={<RepairsPage />} />
              <Route path="sales" element={<SalesPage />} />
              <Route path="serial-lookup" element={<SerialLookupPage />} />
              <Route path="reports" element={<ReportsPage />} />
              <Route path="intelligence" element={<IntelligencePage />} />
              <Route path="sync" element={<SyncPage />} />
              <Route path="onboarding" element={<OnboardingPage />} />
              <Route path="modules" element={<ModulesPage />} />
              <Route path="labels" element={<LabelsPage />} />
              <Route path="roles" element={<RolesPage />} />
              <Route path="team" element={<TeamPage />} />
              <Route path="subscription" element={<SubscriptionPage />} />
            </Route>
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
        </I18nProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
function NotFound() {
  const { t } = useI18n();
  return (
    <main className="standalone">
      <h1>{t("shell.notFound")}</h1>
      <Link to="/">{t("shell.returnHome")}</Link>
    </main>
  );
}
function GlobalToast() {
  const { notice, noticeTone, notify } = useClient();
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => notify(""), 5000);
    return () => clearTimeout(t);
  }, [notice, notify]);
  return notice ? (
    <div
      className={noticeTone === "warning" ? "toast warning" : "toast"}
      role="status"
    >
      {noticeTone === "warning" ? (
        <AlertTriangle size={18} />
      ) : (
        <CheckCircle2 size={18} />
      )}
      {notice}
    </div>
  ) : null;
}
