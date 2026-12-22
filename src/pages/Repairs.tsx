import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  MessageCircle,
  Pencil,
  Plus,
  Printer,
  Search,
  ShieldCheck,
  ShieldX,
  Wallet,
  Wrench,
} from "lucide-react";
import { useOperations } from "../hooks/useOperations";
import { useReceiptPaper } from "../hooks/useReceiptBranding";
import { ApiError, json, useClient } from "../lib/api";
import { attemptKey, ops, query } from "../lib/operations";
import type { Customer, Page, Product } from "../lib/operations";
import { formatted, scaled } from "../lib/decimal";
import { entryTime, useOnline } from "../lib/ledger";
import { printElement } from "../lib/printing";
import { receiptDate } from "../lib/serials";
import {
  REPAIR_OPEN,
  addRepairDeposit,
  addRepairNote,
  ageDays,
  balanceDue,
  changeRepairStatus,
  checkWarranty,
  createRepair,
  deliverable,
  deviceName,
  getRepair,
  isOpen,
  listMembers,
  listRepairs,
  needsReason,
  nextStatuses,
  optional,
  repairKeys,
  todayAt,
  updateRepair,
  whatsappLink,
  whatsappNumber,
} from "../lib/repairs";
import type {
  DepositMethod,
  RepairFields,
  RepairRow,
  RepairStatus,
  RepairTicket,
  WarrantyCheck,
} from "../lib/repairs";
import { CustomerLookup } from "../components/CustomerLookup";
import { ModuleOff } from "../components/ModuleOff";
import { JobCard } from "../components/Receipt";
import { ErrorBox, Loading, Modal, PageTitle } from "../components/ui";
import { translate, useI18n } from "../i18n/core";
import type { MessageKey } from "../i18n/core";

const DEVICE_CHIPS = ["Mobile", "LED TV", "Laptop", "Fan", "UPS", "Other"] as const;
const ACCESSORY_CHIPS = [
  "Charger",
  "Cover",
  "SIM",
  "Memory card",
  "Box",
  "Remote",
] as const;
const chipKey = (value: string) =>
  `repairs.chip.${value.replace(/\s+/g, "")}` as MessageKey;
const statusKey = (s: string) => `repairs.status.${s}` as MessageKey;
const statusClass: Record<RepairStatus, string> = {
  received: "",
  diagnosing: "po-status-ordered",
  waiting_parts: "po-status-ordered",
  in_repair: "po-status-ordered",
  ready: "po-status-received",
  delivered: "",
  cancelled: "po-status-cancelled",
  unrepairable: "po-status-cancelled",
};
const MANAGE = "repairs.manage";

function useDebounced(value: string, ms = 250) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value.trim()), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

function StatusPill({ status }: { status: RepairStatus }) {
  const { t } = useI18n();
  return (
    <span className={`po-status ${statusClass[status]}`}>{t(statusKey(status))}</span>
  );
}

/**
 * Repair counter (job cards): board of open tickets by status, search, new ticket,
 * ticket detail with status moves, advances, notes, job card print and WhatsApp notice.
 * Charges are collected at delivery through a normal Cashier sale linked to the ticket.
 */
export function RepairsPage() {
  const { t } = useI18n();
  const o = useOperations();
  const { id: openId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [chosen, setChosen] = useState("");
  const [params] = useSearchParams();
  const [status, setStatus] = useState(() => params.get("status") ?? "open");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const term = useDebounced(search);
  const setup = o.setup.data;
  const repairBranches =
    setup?.branches.filter((b) => b.permissions.includes(MANAGE)) ?? [];
  const branch =
    repairBranches.find((b) => b.public_id === chosen)?.public_id ??
    repairBranches.find((b) => b.public_id === o.branch)?.public_id ??
    repairBranches[0]?.public_id ??
    "";
  const enabled = !!setup?.modules.repairs && !!branch;
  const list = useQuery({
    queryKey: [repairKeys.list, o.business.tenant.public_id, branch, status, term, page],
    queryFn: ({ signal }) => listRepairs({ branch, status, q: term, page }, signal),
    enabled,
    placeholderData: (previous) => previous,
  });
  const title = (
    <PageTitle
      eyebrow={t("repairs.eyebrow")}
      title={t("repairs.title")}
      description={t("repairs.description")}
      action={
        enabled ? (
          <button className="button" onClick={() => setCreating(true)}>
            <Plus size={17} />
            {t("repairs.new")}
          </button>
        ) : undefined
      }
    />
  );
  if (o.setup.error) return <ErrorBox error={o.setup.error} />;
  if (o.setup.isPending || !setup) return <Loading />;
  if (!setup.modules.repairs)
    return (
      <>
        {title}
        <ModuleOff name={t("repairs.moduleName")} note={t("repairs.moduleNote")} />
      </>
    );
  if (!branch)
    return (
      <>
        {title}
        <div className="alert" role="status">
          {t("repairs.noAccess")}
        </div>
      </>
    );
  const counts = list.data?.counts;
  const openTotal = counts
    ? REPAIR_OPEN.reduce((sum, s) => sum + (counts[s] ?? 0), 0)
    : null;
  const tabs: [string, string, number | null][] = [
    ["open", t("repairs.tab.open"), openTotal],
    ...REPAIR_OPEN.map(
      (s) => [s, t(statusKey(s)), counts ? counts[s] ?? 0 : null] as [string, string, number | null],
    ),
    ["all", t("repairs.tab.all"), null],
  ];
  const now = list.dataUpdatedAt;
  const today = todayAt(now, o.business.tenant.timezone);
  const rows = list.data?.data ?? [];
  const currency = o.business.tenant.currency;
  const closeTicket = () =>
    navigate({ pathname: "/repairs", search: location.search }, { replace: true });
  return (
    <>
      {title}
      <div className="repairs-toolbar">
        {repairBranches.length > 1 && (
          <label>
            {t("common.branch")}
            <select
              value={branch}
              onChange={(e) => {
                setChosen(e.target.value);
                setPage(1);
              }}
            >
              {repairBranches.map((b) => (
                <option key={b.public_id} value={b.public_id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="repairs-search">
          {t("repairs.search")}
          <span className="serial-lookup-input">
            <Search size={18} />
            <input
              type="search"
              dir="auto"
              autoComplete="off"
              maxLength={60}
              placeholder={t("repairs.searchPlaceholder")}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </span>
        </label>
      </div>
      <div className="tabs repairs-tabs" role="tablist" aria-label={t("repairs.tabsAria")}>
        {tabs.map(([key, label, count]) => (
          <button
            key={key}
            role="tab"
            aria-selected={status === key}
            className={status === key ? "active" : ""}
            onClick={() => {
              setStatus(key);
              setPage(1);
            }}
          >
            {label}
            {count !== null && <span className="repairs-tab-count">{count}</span>}
          </button>
        ))}
      </div>
      <ErrorBox error={list.error} />
      <section className="panel">
        {list.isPending ? (
          <Loading />
        ) : !rows.length ? (
          <div className="empty">
            <Wrench size={34} />
            <h3>{term ? t("repairs.noMatch", { q: term }) : t("repairs.empty")}</h3>
            <p>{t("repairs.emptyHint")}</p>
          </div>
        ) : (
          <>
            <div className="responsive-table">
              <table className="repairs-table">
                <thead>
                  <tr>
                    <th>{t("repairs.col.ticket")}</th>
                    <th>{t("repairs.col.customer")}</th>
                    <th>{t("repairs.col.device")}</th>
                    <th>{t("repairs.col.problem")}</th>
                    <th>{t("repairs.col.money")}</th>
                    <th>{t("repairs.col.technician")}</th>
                    <th>{t("repairs.col.promised")}</th>
                    <th>{t("repairs.col.age")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <TicketRow
                      key={r.public_id}
                      row={r}
                      now={now}
                      today={today}
                      currency={currency}
                      onOpen={() =>
                        navigate({
                          pathname: `/repairs/${r.public_id}`,
                          search: location.search,
                        })
                      }
                    />
                  ))}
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
      </section>
      <RepairChargesHelp branch={branch} />
      <NewTicketDialog
        open={creating}
        branch={branch}
        onClose={() => setCreating(false)}
        onCreated={(ticket) => {
          setCreating(false);
          navigate(
            { pathname: `/repairs/${ticket.public_id}`, search: location.search },
            { state: { created: true } },
          );
        }}
      />
      <TicketDialog
        id={openId ?? ""}
        justCreated={!!(location.state as { created?: boolean } | null)?.created}
        onClose={closeTicket}
      />
    </>
  );
}

function TicketRow({
  row,
  now,
  today,
  currency,
  onOpen,
}: {
  row: RepairRow;
  now: number;
  today: string;
  currency: string;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  const days = ageDays(row.created_at, now);
  const late = !!row.promised_at && isOpen(row.status) && row.promised_at < today;
  return (
    <tr>
      <td>
        <button
          type="button"
          className="text-button repairs-number"
          aria-label={t("repairs.openTicket", { number: row.number })}
          onClick={onOpen}
        >
          <bdi dir="ltr">{row.number}</bdi>
        </button>
        <span className="table-subtext">
          <StatusPill status={row.status} />
        </span>
      </td>
      <td>
        <bdi>{row.customer.name}</bdi>
        <span className="table-subtext">
          <bdi dir="ltr">{row.customer.phone}</bdi>
        </span>
      </td>
      <td>
        <bdi>{deviceName(row.device)}</bdi>
        <span className="table-subtext">
          <bdi>{row.device.type}</bdi>
          {row.device.serial && (
            <>
              {" · "}
              <bdi dir="ltr">{row.device.serial}</bdi>
            </>
          )}
        </span>
        {row.under_warranty && (
          <span className="po-status po-status-received repairs-warranty">
            <ShieldCheck size={13} /> {t("repairs.underWarranty")}
          </span>
        )}
      </td>
      <td className="repairs-problem">
        <span dir="auto">{row.problem}</span>
      </td>
      <td>
        <bdi>
          {row.estimate ? `${currency} ${row.estimate}` : t("repairs.noEstimate")}
        </bdi>
        {row.deposits_total !== "0.00" && (
          <span className="table-subtext">
            {t("repairs.advanceShort", { amount: row.deposits_total })}
          </span>
        )}
      </td>
      <td>
        {row.assigned_to ? <bdi>{row.assigned_to.name}</bdi> : <span className="muted">—</span>}
      </td>
      <td className={late ? "repairs-late" : ""}>
        {row.promised_at ? <bdi dir="ltr">{receiptDate(row.promised_at)}</bdi> : "—"}
        {late && <span className="table-subtext">{t("repairs.late")}</span>}
      </td>
      <td>
        {days === 0 ? t("repairs.ageToday") : t("repairs.ageDays", { days })}
      </td>
    </tr>
  );
}

/** Technicians for a branch: members (when the user may list them), else "me". */
function useTechnicians(branch: string, current?: { public_id: string; name: string } | null) {
  const o = useOperations();
  const canList = o.business.permissions.includes("employees.view");
  const members = useQuery({
    queryKey: ["members", o.business.tenant.public_id],
    queryFn: listMembers,
    enabled: canList,
    staleTime: 60000,
    retry: false,
  });
  return useMemo(() => {
    const list: { public_id: string; name: string }[] = members.data
      ? members.data
          .filter(
            (m) =>
              !!m.is_owner ||
              m.assignments.some((a) => !a.branch || a.branch === branch),
          )
          .map((m) => ({ public_id: m.public_id, name: m.name }))
      : [{ public_id: o.me.user.public_id, name: o.me.user.name }];
    if (current && !list.some((m) => m.public_id === current.public_id))
      list.push(current);
    return list;
  }, [members.data, branch, current, o.me.user.public_id, o.me.user.name]);
}

function Chips({
  values,
  active,
  onPick,
  label,
}: {
  values: readonly string[];
  active: (v: string) => boolean;
  onPick: (v: string) => void;
  label: string;
}) {
  const { t } = useI18n();
  return (
    <div className="repairs-chips" role="group" aria-label={label}>
      {values.map((v) => (
        <button
          type="button"
          key={v}
          className={`repairs-chip ${active(v) ? "selected" : ""}`}
          aria-pressed={active(v)}
          onClick={() => onPick(v)}
        >
          {t(chipKey(v))}
        </button>
      ))}
    </div>
  );
}

/** Accessories text as a list: "Charger, Cover". */
const splitList = (text: string) =>
  text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
function toggleItem(text: string, item: string) {
  const items = splitList(text);
  const has = items.some((i) => i.toLowerCase() === item.toLowerCase());
  return (has
    ? items.filter((i) => i.toLowerCase() !== item.toLowerCase())
    : [...items, item]
  ).join(", ");
}

type DeviceForm = {
  device_type: string;
  brand: string;
  model: string;
  serial: string;
  accessories: string;
  condition_note: string;
  problem: string;
  estimate: string;
  promised_at: string;
  assigned_to: string;
};
const emptyDevice: DeviceForm = {
  device_type: "",
  brand: "",
  model: "",
  serial: "",
  accessories: "",
  condition_note: "",
  problem: "",
  estimate: "",
  promised_at: "",
  assigned_to: "",
};
/** Canonical estimate ("1500" → "1500.00"), null when blank; throws a readable error. */
function wireEstimate(value: string, label: string) {
  const text = value.trim();
  if (!text) return null;
  let amount: bigint;
  try {
    amount = scaled(text);
  } catch {
    throw new Error(label);
  }
  if (amount < 0n || amount >= 10n ** 12n) throw new Error(label);
  return formatted(amount);
}
function deviceBody(f: DeviceForm, estimateError: string): RepairFields {
  return {
    device_type: f.device_type.trim(),
    brand: f.brand.trim(),
    model: f.model.trim(),
    serial: optional(f.serial),
    accessories: optional(f.accessories),
    condition_note: optional(f.condition_note),
    problem: f.problem.trim(),
    estimate: wireEstimate(f.estimate, estimateError),
    promised_at: f.promised_at || null,
    assigned_to: f.assigned_to || null,
  };
}

/** Device, problem, money and technician fields (new ticket and edit). */
function DeviceFields({
  value,
  onChange,
  branch,
  current,
  withWarranty = true,
}: {
  value: DeviceForm;
  onChange: (patch: Partial<DeviceForm>) => void;
  branch: string;
  current?: { public_id: string; name: string } | null;
  withWarranty?: boolean;
}) {
  const { t } = useI18n();
  const technicians = useTechnicians(branch, current);
  return (
    <div className="form-grid">
      <label className="span-two">
        {t("repairs.f.deviceType")}
        <input
          required
          maxLength={40}
          dir="auto"
          value={value.device_type}
          onChange={(e) => onChange({ device_type: e.target.value })}
        />
        <Chips
          values={DEVICE_CHIPS}
          label={t("repairs.f.deviceType")}
          active={(v) => value.device_type === v}
          onPick={(v) => onChange({ device_type: v })}
        />
      </label>
      <label>
        {t("repairs.f.brand")}
        <input
          required
          maxLength={60}
          dir="auto"
          value={value.brand}
          onChange={(e) => onChange({ brand: e.target.value })}
        />
      </label>
      <label>
        {t("repairs.f.model")}
        <input
          required
          maxLength={80}
          dir="auto"
          value={value.model}
          onChange={(e) => onChange({ model: e.target.value })}
        />
      </label>
      <div className="span-two">
        <WarrantyField
          serial={value.serial}
          onSerial={(serial) => onChange({ serial })}
          check={withWarranty}
        />
      </div>
      <label className="span-two">
        {t("repairs.f.accessories")}
        <input
          maxLength={255}
          dir="auto"
          value={value.accessories}
          onChange={(e) => onChange({ accessories: e.target.value })}
        />
        <Chips
          values={ACCESSORY_CHIPS}
          label={t("repairs.f.accessories")}
          active={(v) =>
            splitList(value.accessories).some((i) => i.toLowerCase() === v.toLowerCase())
          }
          onPick={(v) => onChange({ accessories: toggleItem(value.accessories, v) })}
        />
      </label>
      <label className="span-two">
        {t("repairs.f.condition")}
        <input
          maxLength={500}
          dir="auto"
          placeholder={t("repairs.f.conditionHint")}
          value={value.condition_note}
          onChange={(e) => onChange({ condition_note: e.target.value })}
        />
      </label>
      <label className="span-two">
        {t("repairs.f.problem")}
        <textarea
          required
          minLength={3}
          maxLength={1000}
          rows={3}
          dir="auto"
          value={value.problem}
          onChange={(e) => onChange({ problem: e.target.value })}
        />
      </label>
      <label>
        {t("repairs.f.estimate")}
        <input
          inputMode="decimal"
          dir="ltr"
          maxLength={13}
          value={value.estimate}
          onChange={(e) => {
            if (/^\d*(\.\d{0,2})?$/.test(e.target.value))
              onChange({ estimate: e.target.value });
          }}
        />
      </label>
      <label>
        {t("repairs.f.promised")}
        <input
          type="date"
          value={value.promised_at}
          onChange={(e) => onChange({ promised_at: e.target.value })}
        />
      </label>
      <label className="span-two">
        {t("repairs.f.technician")}
        <select
          value={value.assigned_to}
          onChange={(e) => onChange({ assigned_to: e.target.value })}
        >
          <option value="">{t("repairs.f.unassigned")}</option>
          {technicians.map((m) => (
            <option key={m.public_id} value={m.public_id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

/** IMEI / serial input with "Check warranty" (devices this shop sold). */
function WarrantyField({
  serial,
  onSerial,
  check,
}: {
  serial: string;
  onSerial: (v: string) => void;
  check: boolean;
}) {
  const { t } = useI18n();
  const online = useOnline();
  const [result, setResult] = useState<{ serial: string; data: WarrantyCheck } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const shown = result && result.serial === serial.trim() ? result.data : null;
  async function run() {
    const value = serial.trim();
    if (value.length < 3 || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      setResult({ serial: value, data: await checkWarranty(value) });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <label>
        {t("repairs.f.serial")}
        <span className="repairs-serial-row">
          <input
            dir="ltr"
            maxLength={60}
            autoComplete="off"
            value={serial}
            onChange={(e) => onSerial(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && check) {
                e.preventDefault();
                void run();
              }
            }}
          />
          {check && (
            <button
              type="button"
              className="button secondary"
              disabled={busy || !online || serial.trim().length < 3}
              onClick={() => void run()}
            >
              <ShieldCheck size={16} />
              {busy ? t("repairs.checking") : t("repairs.checkWarranty")}
            </button>
          )}
        </span>
      </label>
      <ErrorBox error={error} />
      {shown && (
        <div
          role="status"
          className={`alert compact ${shown.found && shown.under_warranty ? "repairs-ok" : shown.found ? "warn" : "repairs-info"}`}
        >
          {shown.found ? <ShieldCheck size={16} /> : <ShieldX size={16} />}
          <span>
            {!shown.found
              ? t("repairs.notSoldByUs")
              : t(
                  shown.warranty_ends_at
                    ? shown.under_warranty
                      ? "repairs.soldUnderWarranty"
                      : "repairs.soldWarrantyOver"
                    : "repairs.soldNoWarranty",
                  {
                    product: shown.product?.name ?? "",
                    date: shown.sale ? receiptDate(shown.sale.finalized_at) : "—",
                    receipt: shown.sale?.receipt_number ?? "",
                    till: shown.warranty_ends_at ? receiptDate(shown.warranty_ends_at) : "",
                  },
                )}
          </span>
        </div>
      )}
    </>
  );
}

function NewTicketDialog({
  open,
  branch,
  onClose,
  onCreated,
}: {
  open: boolean;
  branch: string;
  onClose: () => void;
  onCreated: (ticket: RepairTicket) => void;
}) {
  const { t } = useI18n();
  const o = useOperations();
  const client = useQueryClient();
  const online = useOnline();
  const [mode, setMode] = useState<"walkin" | "customer">("walkin");
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [device, setDevice] = useState<DeviceForm>(emptyDevice);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const first = useRef<HTMLButtonElement>(null);
  function reset() {
    setMode("walkin");
    setCustomer(null);
    setName("");
    setPhone("");
    setDevice(emptyDevice);
    setError(undefined);
    attempt.current = null;
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(undefined);
    try {
      if (mode === "customer" && !customer) throw new Error(t("repairs.chooseCustomerFirst"));
      const body = {
        branch,
        ...(mode === "customer" && customer
          ? {
              customer: customer.public_id,
              customer_phone: optional(phone),
            }
          : { customer_name: name.trim(), customer_phone: phone.trim() }),
        ...deviceBody(device, t("repairs.estimateInvalid")),
      };
      setBusy(true);
      const ticket = await createRepair({
        idempotency_key: attemptKey(attempt, body),
        ...body,
      });
      attempt.current = null;
      void client.invalidateQueries({ queryKey: [repairKeys.list] });
      void client.invalidateQueries({ queryKey: [repairKeys.ready] });
      client.setQueryData(
        [repairKeys.ticket, o.business.tenant.public_id, ticket.public_id],
        ticket,
      );
      reset();
      onCreated(ticket);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open={open}
      wide
      onOpenChange={(v) => {
        if (!v && !busy) onClose();
      }}
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        first.current?.focus();
      }}
      title={t("repairs.newTitle")}
      description={t("repairs.newDesc")}
    >
      <form onSubmit={submit} className="repairs-form">
        <fieldset className="repairs-fieldset">
          <legend>{t("repairs.customerSection")}</legend>
          <div className="tabs repairs-mode" role="group" aria-label={t("repairs.customerSection")}>
            <button
              ref={first}
              type="button"
              aria-pressed={mode === "walkin"}
              className={mode === "walkin" ? "active" : ""}
              onClick={() => setMode("walkin")}
            >
              {t("repairs.walkIn")}
            </button>
            <button
              type="button"
              aria-pressed={mode === "customer"}
              className={mode === "customer" ? "active" : ""}
              onClick={() => setMode("customer")}
            >
              {t("repairs.khataCustomer")}
            </button>
          </div>
          {mode === "walkin" ? (
            <div className="form-grid">
              <label>
                {t("repairs.f.name")}
                <input
                  required
                  maxLength={120}
                  dir="auto"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label>
                {t("repairs.f.phone")}
                <input
                  required
                  type="tel"
                  dir="ltr"
                  maxLength={30}
                  placeholder="03xx xxxxxxx"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </label>
              <p className="muted span-two repairs-hint">{t("repairs.walkInAdvanceHint")}</p>
            </div>
          ) : customer ? (
            <div className="form-grid">
              <div className="list-row span-two">
                <div>
                  <strong>
                    <bdi>{customer.name}</bdi>
                  </strong>
                  <small>
                    <bdi dir="ltr">{customer.phone ?? t("repairs.noPhone")}</bdi>
                  </small>
                </div>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setCustomer(null)}
                >
                  {t("repairs.changeCustomer")}
                </button>
              </div>
              <label className="span-two">
                {t("repairs.f.phoneOverride")}
                <input
                  type="tel"
                  dir="ltr"
                  maxLength={30}
                  placeholder={customer.phone ?? "03xx xxxxxxx"}
                  required={!customer.phone}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </label>
            </div>
          ) : (
            // Enter in the customer search must not submit the ticket form.
            <div
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT")
                  e.preventDefault();
              }}
            >
              <CustomerLookup
                branch={branch}
                online={online}
                showCredit={false}
                allowWalkIn={false}
                autoFocus={false}
                onChoose={(c) => {
                  setCustomer(c);
                  setPhone("");
                }}
              />
            </div>
          )}
        </fieldset>
        <fieldset className="repairs-fieldset">
          <legend>{t("repairs.deviceSection")}</legend>
          <DeviceFields
            value={device}
            branch={branch}
            onChange={(patch) => setDevice((d) => ({ ...d, ...patch }))}
          />
        </fieldset>
        <ErrorBox error={error} />
        <button className="button full mt" disabled={busy || !online}>
          <Wrench size={17} />
          {busy ? t("repairs.creating") : t("repairs.create")}
        </button>
        {!online && <p className="muted">{t("repairs.needsInternet")}</p>}
      </form>
    </Modal>
  );
}

type Panel = "edit" | "advance" | { to: RepairStatus } | null;

function TicketDialog({
  id,
  justCreated,
  onClose,
}: {
  id: string;
  justCreated: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const o = useOperations();
  const tenant = o.business.tenant.public_id;
  const ticket = useQuery({
    queryKey: [repairKeys.ticket, tenant, id],
    queryFn: ({ signal }) => getRepair(id, signal),
    enabled: !!id,
  });
  return (
    <Modal
      open={!!id}
      wide
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
      onOpenAutoFocus={(e) => {
        // A just-created ticket focuses "Print job card".
        const target = (e.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>(
          "[data-autofocus]",
        );
        if (target) {
          e.preventDefault();
          target.focus();
        }
      }}
      title={
        ticket.data
          ? t("repairs.ticketTitle", { number: ticket.data.number })
          : t("repairs.ticket")
      }
      description={
        ticket.data
          ? `${deviceName(ticket.data.device)} · ${ticket.data.customer.name}`
          : t("repairs.ticketDesc")
      }
    >
      {ticket.error ? (
        <>
          <ErrorBox error={ticket.error} />
          <button className="button secondary" onClick={() => void ticket.refetch()}>
            {t("common.retry")}
          </button>
        </>
      ) : !ticket.data ? (
        <Loading />
      ) : (
        <TicketBody
          key={ticket.data.public_id}
          ticket={ticket.data}
          justCreated={justCreated}
          reload={() => ticket.refetch()}
        />
      )}
    </Modal>
  );
}

function TicketBody({
  ticket,
  justCreated,
  reload,
}: {
  ticket: RepairTicket;
  justCreated: boolean;
  reload: () => Promise<unknown>;
}) {
  const { t } = useI18n();
  const o = useOperations();
  const client = useQueryClient();
  const navigate = useNavigate();
  const notify = useClient((s) => s.notify);
  const online = useOnline();
  const paper = useReceiptPaper();
  const card = useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [note, setNote] = useState("");
  const tenant = o.business.tenant.public_id;
  const currency = o.business.tenant.currency;
  const open = isOpen(ticket.status);
  const due = balanceDue(ticket.estimate, ticket.deposits_total);
  function apply(doc: RepairTicket) {
    client.setQueryData([repairKeys.ticket, tenant, ticket.public_id], doc);
    void client.invalidateQueries({ queryKey: [repairKeys.list] });
    void client.invalidateQueries({ queryKey: [repairKeys.ready] });
  }
  async function run(action: () => Promise<RepairTicket>, done?: string) {
    if (busy) return false;
    setBusy(true);
    setError(undefined);
    try {
      apply(await action());
      if (done) notify(done);
      return true;
    } catch (e) {
      setError(e);
      return false;
    } finally {
      setBusy(false);
    }
  }
  function print() {
    try {
      printElement(card.current, paper);
    } catch (e) {
      setError(e);
    }
  }
  const wa = whatsappNumber(ticket.customer.phone);
  const waText = [
    translate("en", "repairs.wa.message", {
      name: ticket.customer.name,
      device: deviceName(ticket.device),
      number: ticket.number,
      shop: ticket.job_card.display_name || o.business.tenant.name,
    }),
    translate("ur", "repairs.wa.message", {
      name: ticket.customer.name,
      device: deviceName(ticket.device),
      number: ticket.number,
      shop: ticket.job_card.display_name || o.business.tenant.name,
    }),
  ].join("\n\n");
  const balance = ticket.customer.balance;
  let balanceText = "";
  if (balance !== null)
    try {
      const b = scaled(balance);
      balanceText =
        b < 0n
          ? t("repairs.storeCredit", { currency, amount: formatted(-b) })
          : b > 0n
            ? t("repairs.owes", { currency, amount: formatted(b) })
            : t("repairs.balanceClear");
    } catch {
      balanceText = balance;
    }
  const moves = nextStatuses(ticket.status).filter(
    (s) => s !== "delivered" && s !== "cancelled" && s !== "unrepairable",
  );
  return (
    <div className="repairs-detail">
      {justCreated && (
        <div className="alert repairs-ok" role="status">
          <span>{t("repairs.createdNotice", { number: ticket.number })}</span>
          <button className="button" data-autofocus onClick={print}>
            <Printer size={16} />
            {t("repairs.printJobCard")}
          </button>
        </div>
      )}
      <div className="repairs-detail-head">
        <span className="repairs-big-number">
          <bdi dir="ltr">{ticket.number}</bdi>
        </span>
        <StatusPill status={ticket.status} />
        {ticket.warranty.under_warranty ? (
          <span className="po-status po-status-received">
            <ShieldCheck size={13} />{" "}
            {t("repairs.warrantyTill", {
              date: ticket.warranty.ends_at ? receiptDate(ticket.warranty.ends_at) : "",
            })}
          </span>
        ) : ticket.warranty.product_serial ? (
          <span className="po-status">{t("repairs.soldByUsExpired")}</span>
        ) : null}
      </div>
      <ErrorBox error={error} />
      {error instanceof ApiError && error.status === 409 && (
        <button
          type="button"
          className="button secondary"
          onClick={() => {
            setError(undefined);
            setPanel(null);
            void reload();
          }}
        >
          {t("repairs.reload")}
        </button>
      )}
      <div className="row repairs-actions">
        <button type="button" className="button secondary" onClick={print}>
          <Printer size={16} />
          {t("repairs.printJobCard")}
        </button>
        {ticket.status === "ready" && wa && (
          <a
            className="button secondary"
            href={whatsappLink(wa, waText)}
            target="_blank"
            rel="noopener noreferrer"
          >
            <MessageCircle size={16} />
            {t("repairs.notify")}
          </a>
        )}
        {deliverable(ticket.status) && !ticket.sale && (
          <button
            type="button"
            className="button"
            disabled={!online}
            title={!online ? t("repairs.deliverOffline") : undefined}
            onClick={() => navigate(`/pos?repair=${ticket.public_id}`)}
          >
            <Wallet size={16} />
            {t("repairs.collectDeliver")}
          </button>
        )}
        {open && (
          <button
            type="button"
            className="button secondary"
            aria-expanded={panel === "edit"}
            onClick={() => setPanel(panel === "edit" ? null : "edit")}
          >
            <Pencil size={16} />
            {t("repairs.edit")}
          </button>
        )}
      </div>
      {deliverable(ticket.status) && !ticket.sale && !online && (
        <p className="muted">{t("repairs.deliverOffline")}</p>
      )}
      {ticket.status === "ready" && !wa && (
        <p className="muted">{t("repairs.noWhatsapp")}</p>
      )}
      {panel === "edit" ? (
        <EditPanel
          ticket={ticket}
          busy={busy}
          onCancel={() => setPanel(null)}
          onSave={async (body) => {
            if (await run(() => updateRepair(ticket.public_id, body), t("repairs.saved")))
              setPanel(null);
          }}
        />
      ) : (
        <dl className="serial-facts repairs-facts">
          <div>
            <dt>{t("repairs.col.customer")}</dt>
            <dd>
              <bdi>{ticket.customer.name}</bdi>
              <small>
                <bdi dir="ltr">{ticket.customer.phone}</bdi>
                {ticket.customer.public_id ? ` · ${t("repairs.khataCustomer")}` : ` · ${t("repairs.walkIn")}`}
              </small>
              {balanceText && <small>{balanceText}</small>}
            </dd>
          </div>
          <div>
            <dt>{t("repairs.col.device")}</dt>
            <dd>
              <bdi>
                {ticket.device.type} · {deviceName(ticket.device)}
              </bdi>
              {ticket.device.serial && (
                <small>
                  {t("repairs.f.serial")}: <bdi dir="ltr">{ticket.device.serial}</bdi>
                </small>
              )}
            </dd>
          </div>
          <div>
            <dt>{t("repairs.f.accessories")}</dt>
            <dd>
              <bdi>{ticket.accessories ?? "—"}</bdi>
            </dd>
          </div>
          <div>
            <dt>{t("repairs.f.condition")}</dt>
            <dd>
              <span dir="auto">{ticket.condition_note ?? "—"}</span>
            </dd>
          </div>
          <div className="repairs-fact-wide">
            <dt>{t("repairs.f.problem")}</dt>
            <dd>
              <span dir="auto" className="repairs-pre">
                {ticket.problem}
              </span>
            </dd>
          </div>
          <div>
            <dt>{t("repairs.f.estimate")}</dt>
            <dd>
              <bdi>{ticket.estimate ? `${currency} ${ticket.estimate}` : t("repairs.noEstimate")}</bdi>
              {ticket.deposits_total !== "0.00" && (
                <small>
                  {t("repairs.advancePaid", { currency, amount: ticket.deposits_total })}
                </small>
              )}
              {due !== null && ticket.deposits_total !== "0.00" && (
                <small>{t("repairs.dueEstimate", { currency, amount: due })}</small>
              )}
            </dd>
          </div>
          <div>
            <dt>{t("repairs.f.technician")}</dt>
            <dd>
              <bdi>{ticket.assigned_to?.name ?? t("repairs.f.unassigned")}</bdi>
            </dd>
          </div>
          <div>
            <dt>{t("repairs.f.promised")}</dt>
            <dd>
              {ticket.promised_at ? <bdi dir="ltr">{receiptDate(ticket.promised_at)}</bdi> : "—"}
            </dd>
          </div>
          <div>
            <dt>{t("repairs.receivedBy")}</dt>
            <dd>
              <bdi>{ticket.created_by?.name ?? "—"}</bdi>
              <small>
                <bdi>{entryTime(ticket.created_at, o.business.tenant.timezone)}</bdi> ·{" "}
                <bdi>{ticket.branch.name}</bdi>
              </small>
            </dd>
          </div>
          {ticket.sale && (
            <div>
              <dt>{t("repairs.deliverySale")}</dt>
              <dd>
                <bdi dir="ltr">{ticket.sale.receipt_number}</bdi>
                <small>
                  {currency} {ticket.sale.total}
                </small>
              </dd>
            </div>
          )}
        </dl>
      )}
      {(open || ticket.status === "unrepairable") && panel !== "edit" && (
        <section className="repairs-section">
          <h3>{t("repairs.statusSection")}</h3>
          {moves.length > 0 && (
            <div className="repairs-chips" role="group" aria-label={t("repairs.moveTo")}>
              {moves.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="repairs-chip"
                  disabled={busy || !online}
                  onClick={() =>
                    void run(
                      () => changeRepairStatus(ticket.public_id, s),
                      t("repairs.movedTo", { status: t(statusKey(s)) }),
                    )
                  }
                >
                  {t("repairs.moveToStatus", { status: t(statusKey(s)) })}
                </button>
              ))}
            </div>
          )}
          <div className="row repairs-actions">
            {ticket.status !== "unrepairable" && (
              <button
                type="button"
                className="text-button"
                disabled={busy || !online}
                onClick={() => setPanel({ to: "unrepairable" })}
              >
                {t("repairs.markUnrepairable")}
              </button>
            )}
            {deliverable(ticket.status) && !ticket.sale && (
              <button
                type="button"
                className="text-button"
                disabled={busy || !online}
                onClick={() => setPanel({ to: "delivered" })}
              >
                {t("repairs.handOverFree")}
              </button>
            )}
            {open && (
              <button
                type="button"
                className="text-button danger-text"
                disabled={busy || !online}
                onClick={() => setPanel({ to: "cancelled" })}
              >
                {t("repairs.cancelTicket")}
              </button>
            )}
          </div>
          {panel && typeof panel === "object" && needsReason(panel.to) && (
            <ReasonForm
              to={panel.to}
              busy={busy}
              onCancel={() => setPanel(null)}
              onConfirm={async (reason) => {
                if (
                  await run(
                    () => changeRepairStatus(ticket.public_id, panel.to, reason),
                    t("repairs.movedTo", { status: t(statusKey(panel.to)) }),
                  )
                )
                  setPanel(null);
              }}
            />
          )}
        </section>
      )}
      {open && panel !== "edit" && (
        <AdvanceSection
          ticket={ticket}
          busy={busy}
          expanded={panel === "advance"}
          onToggle={() => setPanel(panel === "advance" ? null : "advance")}
          run={run}
          onDone={() => setPanel(null)}
        />
      )}
      <section className="repairs-section">
        <h3>{t("repairs.history")}</h3>
        <form
          className="repairs-note-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const text = note.trim();
            if (!text) return;
            if (await run(() => addRepairNote(ticket.public_id, text))) setNote("");
          }}
        >
          <label>
            {t("repairs.addNote")}
            <span className="repairs-serial-row">
              <input
                dir="auto"
                maxLength={1000}
                value={note}
                placeholder={t("repairs.notePlaceholder")}
                onChange={(e) => setNote(e.target.value)}
              />
              <button className="button secondary" disabled={busy || !note.trim() || !online}>
                {t("repairs.saveNote")}
              </button>
            </span>
          </label>
        </form>
        <ol className="timeline">
          {[...ticket.events].reverse().map((e, i) => (
            <li key={i}>
              <span />
              <strong>
                {e.type === "status" && e.to_status
                  ? t("repairs.event.statusTo", { status: t(statusKey(e.to_status)) })
                  : t(`repairs.event.${["created", "note", "assigned", "deposit", "sale", "updated"].includes(e.type) ? e.type : "other"}` as MessageKey)}
              </strong>
              <small>
                <bdi>{entryTime(e.created_at, o.business.tenant.timezone)}</bdi>
                {e.user.name && <> · {t("repairs.by", { name: e.user.name })}</>}
              </small>
              {e.note && (
                <p className="muted" dir="auto">
                  {e.note}
                </p>
              )}
            </li>
          ))}
        </ol>
      </section>
      <div hidden>
        <JobCard
          ref={card}
          ticket={ticket}
          businessName={o.business.tenant.name}
          currency={currency}
        />
      </div>
    </div>
  );
}

function ReasonForm({
  to,
  busy,
  onCancel,
  onConfirm,
}: {
  to: RepairStatus;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState("");
  const ok = reason.trim().length >= 3;
  const label =
    to === "cancelled"
      ? t("repairs.reasonCancel")
      : to === "unrepairable"
        ? t("repairs.reasonUnrepairable")
        : t("repairs.reasonFree");
  return (
    <form
      className="repairs-reason"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onConfirm(reason.trim());
      }}
    >
      <label>
        {label}
        <textarea
          autoFocus
          required
          minLength={3}
          maxLength={1000}
          rows={2}
          dir="auto"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              onCancel();
            }
          }}
        />
      </label>
      <div className="row">
        <button
          className={`button ${to === "cancelled" ? "danger-button" : ""}`}
          disabled={busy || !ok}
        >
          {to === "cancelled"
            ? t("repairs.confirmCancel")
            : to === "unrepairable"
              ? t("repairs.confirmUnrepairable")
              : t("repairs.confirmFree")}
        </button>
        <button type="button" className="button secondary" onClick={onCancel}>
          {t("repairs.back")}
        </button>
      </div>
    </form>
  );
}

function EditPanel({
  ticket,
  busy,
  onSave,
  onCancel,
}: {
  ticket: RepairTicket;
  busy: boolean;
  onSave: (body: Partial<RepairFields> & { version: number }) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(ticket.customer.name);
  const [phone, setPhone] = useState(ticket.customer.phone);
  const [device, setDevice] = useState<DeviceForm>({
    device_type: ticket.device.type,
    brand: ticket.device.brand,
    model: ticket.device.model,
    serial: ticket.device.serial ?? "",
    accessories: ticket.accessories ?? "",
    condition_note: ticket.condition_note ?? "",
    problem: ticket.problem,
    estimate: ticket.estimate ?? "",
    promised_at: ticket.promised_at ?? "",
    assigned_to: ticket.assigned_to?.public_id ?? "",
  });
  const [error, setError] = useState<unknown>();
  return (
    <form
      className="repairs-form"
      onSubmit={(e) => {
        e.preventDefault();
        setError(undefined);
        try {
          onSave({
            version: ticket.version,
            customer_name: name.trim(),
            customer_phone: phone.trim(),
            ...deviceBody(device, t("repairs.estimateInvalid")),
          });
        } catch (err) {
          setError(err);
        }
      }}
    >
      <ErrorBox error={error} />
      <div className="form-grid">
        <label>
          {t("repairs.f.name")}
          <input
            required
            maxLength={120}
            dir="auto"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          {t("repairs.f.phone")}
          <input
            required
            type="tel"
            dir="ltr"
            maxLength={30}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </label>
      </div>
      <DeviceFields
        value={device}
        branch={ticket.branch.public_id}
        current={ticket.assigned_to}
        withWarranty={false}
        onChange={(patch) => setDevice((d) => ({ ...d, ...patch }))}
      />
      <div className="row mt">
        <button className="button" disabled={busy}>
          {busy ? t("repairs.saving") : t("repairs.saveChanges")}
        </button>
        <button type="button" className="button secondary" onClick={onCancel}>
          {t("repairs.back")}
        </button>
      </div>
    </form>
  );
}

function AdvanceSection({
  ticket,
  busy,
  expanded,
  onToggle,
  run,
  onDone,
}: {
  ticket: RepairTicket;
  busy: boolean;
  expanded: boolean;
  onToggle: () => void;
  run: (action: () => Promise<RepairTicket>, done?: string) => Promise<boolean>;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const o = useOperations();
  const online = useOnline();
  const currency = o.business.tenant.currency;
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<DepositMethod>("cash");
  const [reference, setReference] = useState("");
  const [error, setError] = useState<unknown>();
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const shift = o.setup.data?.shift;
  const shiftHere = !!shift && shift.branch === ticket.branch.public_id;
  const creditOn = !!o.setup.data?.modules.customer_credit;
  const cashBlocked = method === "cash" && !shiftHere;
  return (
    <section className="repairs-section">
      <div className="row between">
        <h3>{t("repairs.advance")}</h3>
        {ticket.customer.public_id && creditOn && (
          <button
            type="button"
            className="button secondary"
            aria-expanded={expanded}
            onClick={onToggle}
          >
            <Wallet size={16} />
            {t("repairs.takeAdvance")}
          </button>
        )}
      </div>
      {ticket.deposits.length > 0 && (
        <ul className="repairs-deposits">
          {ticket.deposits.map((d) => (
            <li key={d.public_id}>
              <bdi>
                {currency} {d.amount}
              </bdi>{" "}
              · {t(`repairs.method.${d.method}` as MessageKey)}
              {d.reference && (
                <>
                  {" "}
                  · <bdi dir="ltr">{d.reference}</bdi>
                </>
              )}
              <small className="muted">
                {" "}
                · <bdi>{entryTime(d.created_at, o.business.tenant.timezone)}</bdi>
              </small>
            </li>
          ))}
        </ul>
      )}
      {!ticket.customer.public_id ? (
        <p className="muted">{t("repairs.advanceWalkIn")}</p>
      ) : !creditOn ? (
        <p className="muted">{t("repairs.advanceCreditOff")}</p>
      ) : (
        expanded && (
          <form
            className="repairs-form"
            onSubmit={async (e) => {
              e.preventDefault();
              setError(undefined);
              let wire: string;
              try {
                const value = scaled(amount.trim() || "x");
                if (value <= 0n || value >= 10n ** 12n) throw new Error();
                wire = formatted(value);
              } catch {
                setError(new Error(t("repairs.amountInvalid")));
                return;
              }
              // Cash goes into this user's open shift drawer in the ticket's branch.
              const body = {
                amount: wire,
                method,
                shift: shiftHere ? shift.public_id : null,
                reference: method === "cash" ? null : optional(reference),
              };
              const key = attemptKey(attempt, { ticket: ticket.public_id, ...body });
              if (
                await run(
                  () => addRepairDeposit(ticket.public_id, { idempotency_key: key, ...body }),
                  t("repairs.advanceSaved", { currency, amount: wire }),
                )
              ) {
                attempt.current = null;
                setAmount("");
                setReference("");
                onDone();
              }
            }}
          >
            <ErrorBox error={error} />
            <div className="form-grid">
              <label>
                {t("repairs.amount")}
                <input
                  autoFocus
                  required
                  inputMode="decimal"
                  dir="ltr"
                  value={amount}
                  onChange={(e) => {
                    if (/^\d*(\.\d{0,2})?$/.test(e.target.value)) setAmount(e.target.value);
                  }}
                />
              </label>
              <label>
                {t("repairs.method")}
                <select
                  value={method}
                  onChange={(e) => setMethod(e.target.value as DepositMethod)}
                >
                  <option value="cash">{t("repairs.method.cash")}</option>
                  <option value="bank_transfer">{t("repairs.method.bank_transfer")}</option>
                  <option value="wallet">{t("repairs.method.wallet")}</option>
                </select>
              </label>
              {method !== "cash" && (
                <label className="span-two">
                  {t("repairs.reference")}
                  <input
                    required
                    minLength={3}
                    maxLength={120}
                    dir="ltr"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                  />
                </label>
              )}
            </div>
            {cashBlocked && (
              <p className="alert warn compact" role="status">
                {t("repairs.cashNeedsShift")}
              </p>
            )}
            <p className="muted repairs-hint">{t("repairs.advanceHint")}</p>
            <button
              className="button"
              disabled={busy || !online || cashBlocked || !amount}
            >
              {t("repairs.saveAdvance")}
            </button>
          </form>
        )
      )}
    </section>
  );
}

/**
 * Repair charges are rung up in Cashier as a non-stock service line whose price is typed at
 * the counter (price change permission). Offers to create that service item once.
 */
function RepairChargesHelp({ branch }: { branch: string }) {
  const { t } = useI18n();
  const o = useOperations();
  const client = useQueryClient();
  const notify = useClient((s) => s.notify);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const branchPermissions =
    o.setup.data?.branches.find((b) => b.public_id === branch)?.permissions ?? [];
  const canPrice = branchPermissions.includes("products.change_price");
  const canCreate =
    !!o.setup.data?.modules.inventory &&
    o.business.permissions.includes("products.create") &&
    o.business.permissions.includes("products.view_cost");
  const warehouse = o.setup.data?.warehouses.find((w) => w.branch === branch)?.public_id;
  const existing = useQuery({
    queryKey: ["repair-service-product", o.business.tenant.public_id, branch],
    queryFn: () =>
      ops<Page<Product>>(
        "products?" + query({ branch, warehouse, q: "REPAIR-SVC", per_page: 5 }),
      ),
    enabled: !!warehouse && branchPermissions.includes("products.view"),
    retry: false,
  });
  const found = existing.data?.data.find((p) => p.sku === "REPAIR-SVC");
  async function create() {
    setBusy(true);
    setError(undefined);
    try {
      await ops(
        "products",
        json("POST", {
          name: t("repairs.serviceName"),
          sku: "REPAIR-SVC",
          alternate_name: null,
          brand: null,
          category: null,
          description: null,
          type: "service",
          unit: "job",
          cost_price: "0.0000",
          selling_price: "0.00",
          wholesale_price: null,
          tax_rate: "0.0000",
          tax_inclusive: false,
          reorder_level: "0.000",
          active: true,
          barcodes: [],
        }),
      );
      notify(t("repairs.serviceCreated"));
      void existing.refetch();
      void client.invalidateQueries({ queryKey: ["pos-products"] });
      void client.invalidateQueries({ queryKey: ["products"] });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="panel mt repairs-help">
      <summary>{t("repairs.chargesTitle")}</summary>
      <p className="muted">{t("repairs.chargesBody")}</p>
      {!canPrice && <p className="muted">{t("repairs.chargesNoPrice")}</p>}
      <ErrorBox error={error} />
      {found ? (
        <p>
          {t("repairs.serviceReady", { name: found.name })}
        </p>
      ) : (
        canCreate &&
        existing.isSuccess && (
          <button type="button" className="button secondary" disabled={busy} onClick={create}>
            <Plus size={16} />
            {t("repairs.createService")}
          </button>
        )
      )}
    </details>
  );
}
