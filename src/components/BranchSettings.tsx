import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  MapPin,
  Monitor,
  Pencil,
  Phone,
  Plus,
  Store,
  Trash2,
  Warehouse,
} from "lucide-react";
import { api, json, useClient } from "../lib/api";
import { cachedOperations } from "../lib/sessionCache";
import { useWorkspace } from "../App";
import { useI18n } from "../i18n/core";
import { ErrorBox, Loading, Modal } from "./ui";
import type { Business } from "../lib/types";

type Branch = Business["branches"][number];
type BranchRegister = {
  public_id: string;
  name: string;
  active: boolean;
  branch: string;
  open_shift: null | { public_id: string; cashier: string; opened_at: string };
};
type RegisterList = {
  branch: string;
  registers: BranchRegister[];
  /** Plan limit (active registers, all branches); null = the plan sets none. */
  limit: number | null;
  used: number;
};
type Stockroom = { public_id: string; name: string; branch: string };
type StockroomList = {
  branch: string;
  warehouses: Stockroom[];
  limit: number | null;
  used: number;
};
type Dialog =
  | { kind: "branch"; branch: Branch | null }
  | { kind: "delete"; branch: Branch }
  | { kind: "register"; branch: string; register: BranchRegister | null }
  | { kind: "stockroom"; branch: string; stockroom: Stockroom | null };

/** Server timestamps are UTC ("Y-m-d H:i:s"); shown in the business time zone. */
function formatStamp(value: string, timeZone: string) {
  const iso = /[zZ]$|[+-]\d\d:?\d\d$/.test(value)
    ? value
    : value.replace(" ", "T") + "Z";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return value;
  try {
    return date.toLocaleString(undefined, {
      timeZone,
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return date.toLocaleString();
  }
}

/** Invalidate everything that lists branches, registers or stockrooms (Cashier included). */
function useRefresh() {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ["business"] }),
      client.invalidateQueries({ queryKey: ["operations-bootstrap"] }),
      client.invalidateQueries({ queryKey: ["branch-registers"] }),
      client.invalidateQueries({ queryKey: ["branch-stockrooms"] }),
    ]);
}

/**
 * Settings → Branches & registers. Branch details, registers (tills) and stockrooms. Writes
 * need branches.manage tenant-wide or in that branch; deleting a branch needs it tenant-wide.
 */
export function BranchSettingsPanel() {
  const { t } = useI18n();
  const { business, me } = useWorkspace();
  const tenant = business.tenant.public_id;
  const setup = useQuery({
    queryKey: ["operations-bootstrap", tenant],
    queryFn: () => cachedOperations(me.user.public_id, tenant),
    networkMode: "always",
  });
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const wide = business.permissions;
  const grants = (branch: string) => [
    ...wide,
    ...(setup.data?.branches.find((b) => b.public_id === branch)
      ?.permissions ?? []),
  ];
  const canManage = (branch: string) =>
    grants(branch).includes("branches.manage");
  const canView = (branch: string) =>
    canManage(branch) || grants(branch).includes("branches.view");
  const manageAll = wide.includes("branches.manage");
  const verified = !!me.user.email_verified_at;
  const anyAccess = business.branches.some((b) => canView(b.public_id));
  if (!anyAccess) return null;
  const branchLimit = business.plan.limits.branches;
  const atBranchLimit =
    branchLimit !== undefined &&
    business.branches.length >= Number(branchLimit);
  return (
    <section
      className="panel settings-wide"
      aria-labelledby="branch-settings-title"
    >
      <div className="settings-heading">
        <span className="module-icon">
          <Store size={22} />
        </span>
        <div>
          <h2 id="branch-settings-title">{t("branchSettings.title")}</h2>
          <p className="muted">{t("branchSettings.subtitle")}</p>
        </div>
        {manageAll && (
          <button
            type="button"
            className="button secondary branch-add"
            disabled={!verified || atBranchLimit}
            title={
              !verified
                ? t("branches.verifyTitle")
                : atBranchLimit
                  ? t("branches.limitTitle")
                  : undefined
            }
            onClick={() => setDialog({ kind: "branch", branch: null })}
          >
            <Plus size={16} />
            {t("branches.add")}
          </button>
        )}
      </div>
      {!verified && <p className="muted">{t("branchSettings.verifyNote")}</p>}
      {branchLimit !== undefined && (
        <p className="muted">
          {t("branches.count", {
            count: business.branches.length,
            limit: branchLimit,
          })}
        </p>
      )}
      <div className="branch-list">
        {business.branches.map((b) => {
          const manage = canManage(b.public_id) && verified;
          return (
            <article
              className="branch-card"
              key={b.public_id}
              aria-labelledby={`branch-${b.public_id}`}
            >
              <div className="branch-card-head">
                <div className="branch-card-title">
                  <h3 id={`branch-${b.public_id}`}>
                    <bdi>{b.name}</bdi>
                  </h3>
                  <div className="branch-card-meta">
                    <span>
                      <MapPin size={14} aria-hidden />
                      <bdi>{b.address || t("branches.noAddress")}</bdi>
                    </span>
                    <span>
                      <Phone size={14} aria-hidden />
                      <bdi dir={b.phone ? "ltr" : undefined}>
                        {b.phone || t("branchSettings.noPhone")}
                      </bdi>
                    </span>
                  </div>
                </div>
                <div className="branch-card-actions">
                  {canManage(b.public_id) && (
                    <button
                      type="button"
                      className="button secondary"
                      disabled={!verified}
                      aria-label={t("branchSettings.editAria", { name: b.name })}
                      onClick={() => setDialog({ kind: "branch", branch: b })}
                    >
                      <Pencil size={15} />
                      {t("branchSettings.edit")}
                    </button>
                  )}
                  {manageAll && (
                    <button
                      type="button"
                      className="button secondary danger-button"
                      disabled={!verified || business.branches.length <= 1}
                      title={
                        business.branches.length <= 1
                          ? t("branchSettings.lastBranch")
                          : undefined
                      }
                      aria-label={t("branchSettings.deleteAria", {
                        name: b.name,
                      })}
                      onClick={() => setDialog({ kind: "delete", branch: b })}
                    >
                      <Trash2 size={15} />
                      {t("branchSettings.delete")}
                    </button>
                  )}
                </div>
              </div>
              {canView(b.public_id) ? (
                <div className="branch-card-lists">
                  <RegisterSection
                    branch={b}
                    manage={manage}
                    onEdit={(register) =>
                      setDialog({
                        kind: "register",
                        branch: b.public_id,
                        register,
                      })
                    }
                  />
                  <StockroomSection
                    branch={b}
                    manage={manage}
                    onEdit={(stockroom) =>
                      setDialog({
                        kind: "stockroom",
                        branch: b.public_id,
                        stockroom,
                      })
                    }
                  />
                </div>
              ) : (
                <p className="muted">{t("branchSettings.noAccess")}</p>
              )}
            </article>
          );
        })}
      </div>
      {dialog?.kind === "branch" && (
        <BranchDialog branch={dialog.branch} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "delete" && (
        <DeleteBranchDialog
          branch={dialog.branch}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "register" && (
        <NameDialog
          title={
            dialog.register
              ? t("branchSettings.renameRegister")
              : t("branchSettings.addRegister")
          }
          description={t("branchSettings.registerDesc")}
          label={t("branchSettings.registerName")}
          maxLength={100}
          initial={dialog.register?.name ?? ""}
          submitLabel={
            dialog.register ? t("branchSettings.save") : t("branchSettings.add")
          }
          save={(name) =>
            dialog.register
              ? api(
                  `registers/${dialog.register.public_id}`,
                  json("PUT", { name }),
                )
              : api(
                  `branches/${dialog.branch}/registers`,
                  json("POST", { name }),
                )
          }
          done={(name) =>
            dialog.register
              ? t("branchSettings.registerRenamed", { name })
              : t("branchSettings.registerAdded", { name })
          }
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "stockroom" && (
        <NameDialog
          title={
            dialog.stockroom
              ? t("branchSettings.renameStockroom")
              : t("branchSettings.addStockroom")
          }
          description={t("branchSettings.stockroomDesc")}
          label={t("branchSettings.stockroomName")}
          maxLength={150}
          initial={dialog.stockroom?.name ?? ""}
          submitLabel={
            dialog.stockroom ? t("branchSettings.save") : t("branchSettings.add")
          }
          save={(name) =>
            dialog.stockroom
              ? api(
                  `warehouses/${dialog.stockroom.public_id}`,
                  json("PUT", { name }),
                )
              : api(
                  `branches/${dialog.branch}/warehouses`,
                  json("POST", { name }),
                )
          }
          done={(name) =>
            dialog.stockroom
              ? t("branchSettings.stockroomRenamed", { name })
              : t("branchSettings.stockroomAdded", { name })
          }
          onClose={() => setDialog(null)}
        />
      )}
    </section>
  );
}

function PlanUsage({
  limit,
  used,
}: {
  limit: number | null;
  used: number;
}) {
  const { t } = useI18n();
  if (limit === null) return null;
  return (
    <small className="muted branch-usage">
      {t("branchSettings.usage", { used, limit })}
    </small>
  );
}

function RegisterSection({
  branch,
  manage,
  onEdit,
}: {
  branch: Branch;
  manage: boolean;
  onEdit: (register: BranchRegister | null) => void;
}) {
  const { t } = useI18n();
  const { business } = useWorkspace();
  const notify = useClient((s) => s.notify);
  const refresh = useRefresh();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState<unknown>();
  const list = useQuery({
    queryKey: ["branch-registers", business.tenant.public_id, branch.public_id],
    queryFn: () => api<RegisterList>(`branches/${branch.public_id}/registers`),
  });
  const data = list.data;
  const atLimit = !!data && data.limit !== null && data.used >= data.limit;
  const activeCount = data?.registers.filter((r) => r.active).length ?? 0;
  async function toggle(register: BranchRegister) {
    setBusy(register.public_id);
    setError(undefined);
    try {
      await api(
        `registers/${register.public_id}`,
        json("PUT", { active: !register.active }),
      );
      await refresh();
      notify(
        register.active
          ? t("branchSettings.registerOff", { name: register.name })
          : t("branchSettings.registerOn", { name: register.name }),
      );
    } catch (e) {
      setError(e);
    } finally {
      setBusy("");
    }
  }
  /** Why the Active switch cannot change, or null when it can. */
  function blocked(register: BranchRegister) {
    if (register.active) {
      if (register.open_shift) return t("branchSettings.reasonOpenShift");
      if (activeCount <= 1) return t("branchSettings.reasonLastActive");
    } else if (atLimit) return t("branchSettings.reasonLimit");
    return null;
  }
  return (
    <div className="branch-sublist">
      <div className="branch-sublist-head">
        <h4>
          <Monitor size={16} aria-hidden />
          {t("branchSettings.registers")}
        </h4>
        {manage && (
          <button
            type="button"
            className="text-button"
            disabled={!data || atLimit}
            title={atLimit ? t("branchSettings.reasonLimit") : undefined}
            aria-label={t("branchSettings.addRegisterTo", { name: branch.name })}
            onClick={() => onEdit(null)}
          >
            <Plus size={15} />
            {t("branchSettings.add")}
          </button>
        )}
      </div>
      {data && <PlanUsage limit={data.limit} used={data.used} />}
      <ErrorBox error={list.error ?? error} />
      {list.isPending ? (
        <Loading />
      ) : (
        <ul className="branch-items">
          {data?.registers.map((r) => {
            const reason = blocked(r);
            return (
              <li className="branch-item" key={r.public_id}>
                <div className="branch-item-name">
                  <strong>
                    <bdi>{r.name}</bdi>
                  </strong>
                  {r.open_shift && (
                    <small>
                      {t("branchSettings.shiftOpen", {
                        name: r.open_shift.cashier,
                        time: formatStamp(
                          r.open_shift.opened_at,
                          business.tenant.timezone,
                        ),
                      })}
                    </small>
                  )}
                  {manage && reason && (
                    <small className="branch-item-reason">{reason}</small>
                  )}
                </div>
                <span className={r.active ? "status-pill" : "neutral-pill"}>
                  {r.active
                    ? t("branchSettings.active")
                    : t("branchSettings.inactive")}
                </span>
                {manage && (
                  <>
                    <button
                      type="button"
                      className="text-button"
                      aria-label={t("branchSettings.renameAria", {
                        name: r.name,
                      })}
                      onClick={() => onEdit(r)}
                    >
                      <Pencil size={14} />
                      {t("branchSettings.rename")}
                    </button>
                    <label className="check-label branch-switch">
                      <input
                        type="checkbox"
                        role="switch"
                        checked={r.active}
                        disabled={!!busy || !!reason}
                        aria-label={t("branchSettings.activeAria", {
                          name: r.name,
                        })}
                        onChange={() => void toggle(r)}
                      />
                      {t("branchSettings.active")}
                    </label>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function StockroomSection({
  branch,
  manage,
  onEdit,
}: {
  branch: Branch;
  manage: boolean;
  onEdit: (stockroom: Stockroom | null) => void;
}) {
  const { t } = useI18n();
  const { business } = useWorkspace();
  const list = useQuery({
    queryKey: ["branch-stockrooms", business.tenant.public_id, branch.public_id],
    queryFn: () =>
      api<StockroomList>(`branches/${branch.public_id}/warehouses`),
  });
  const data = list.data;
  const atLimit = !!data && data.limit !== null && data.used >= data.limit;
  return (
    <div className="branch-sublist">
      <div className="branch-sublist-head">
        <h4>
          <Warehouse size={16} aria-hidden />
          {t("branchSettings.stockrooms")}
        </h4>
        {manage && (
          <button
            type="button"
            className="text-button"
            disabled={!data || atLimit}
            title={atLimit ? t("branchSettings.reasonLimit") : undefined}
            aria-label={t("branchSettings.addStockroomTo", {
              name: branch.name,
            })}
            onClick={() => onEdit(null)}
          >
            <Plus size={15} />
            {t("branchSettings.add")}
          </button>
        )}
      </div>
      {data && <PlanUsage limit={data.limit} used={data.used} />}
      <ErrorBox error={list.error} />
      {list.isPending ? (
        <Loading />
      ) : (
        <ul className="branch-items">
          {data?.warehouses.map((w) => (
            <li className="branch-item" key={w.public_id}>
              <div className="branch-item-name">
                <strong>
                  <bdi>{w.name}</bdi>
                </strong>
              </div>
              {manage && (
                <button
                  type="button"
                  className="text-button"
                  aria-label={t("branchSettings.renameAria", { name: w.name })}
                  onClick={() => onEdit(w)}
                >
                  <Pencil size={14} />
                  {t("branchSettings.rename")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {data && atLimit && manage && (
        <small className="muted">{t("branchSettings.stockroomLimit")}</small>
      )}
    </div>
  );
}

/** Add a branch (POST branches) or edit one (PUT branches/{id}): name, address, phone. */
function BranchDialog({
  branch,
  onClose,
}: {
  branch: Branch | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const notify = useClient((s) => s.notify);
  const refresh = useRefresh();
  const [name, setName] = useState(branch?.name ?? "");
  const [address, setAddress] = useState(branch?.address ?? "");
  const [phone, setPhone] = useState(branch?.phone ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const body = {
      name: name.trim(),
      address: address.trim() || null,
      phone: phone.trim() || null,
    };
    try {
      if (branch) await api(`branches/${branch.public_id}`, json("PUT", body));
      else await api("branches", json("POST", body));
      await refresh();
      notify(
        branch
          ? t("branchSettings.branchSaved", { name: body.name })
          : t("branches.added", { name: body.name }),
      );
      setBusy(false);
      onClose();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      title={branch ? t("branchSettings.editTitle") : t("branches.modalTitle")}
      description={
        branch ? t("branchSettings.editDesc") : t("branches.modalDesc")
      }
    >
      <form onSubmit={submit}>
        <ErrorBox error={error} />
        <div className="form-grid">
          <label className="span-two">
            {t("branches.name")}
            <input
              required
              autoFocus
              dir="auto"
              maxLength={150}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="span-two">
            {t("branches.address")}
            <input
              dir="auto"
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
            <small className="muted">{t("branchSettings.phoneHint")}</small>
          </label>
        </div>
        <button
          type="submit"
          className="button mt"
          disabled={busy || !name.trim()}
        >
          {busy
            ? t("branchSettings.saving")
            : branch
              ? t("branchSettings.save")
              : t("branches.add")}
        </button>
      </form>
    </Modal>
  );
}

function DeleteBranchDialog({
  branch,
  onClose,
}: {
  branch: Branch;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const notify = useClient((s) => s.notify);
  const refresh = useRefresh();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  async function remove() {
    setBusy(true);
    setError(undefined);
    try {
      await api(`branches/${branch.public_id}`, { method: "DELETE" });
      await refresh();
      notify(t("branchSettings.deleted", { name: branch.name }));
      setBusy(false);
      onClose();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      title={t("branchSettings.deleteTitle", { name: branch.name })}
      description={t("branchSettings.deleteDesc")}
    >
      <ErrorBox error={error} />
      <div className="row mt branch-dialog-actions">
        <button
          type="button"
          className="button secondary"
          disabled={busy}
          onClick={onClose}
        >
          {t("branchSettings.cancel")}
        </button>
        <button
          type="button"
          className="button danger-button"
          disabled={busy}
          onClick={() => void remove()}
        >
          <Trash2 size={15} />
          {busy ? t("branchSettings.deleting") : t("branchSettings.confirmDelete")}
        </button>
      </div>
    </Modal>
  );
}

function NameDialog({
  title,
  description,
  label,
  maxLength,
  initial,
  submitLabel,
  save,
  done,
  onClose,
}: {
  title: string;
  description: string;
  label: string;
  maxLength: number;
  initial: string;
  submitLabel: string;
  save: (name: string) => Promise<unknown>;
  done: (name: string) => string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const notify = useClient((s) => s.notify);
  const refresh = useRefresh();
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const value = name.trim();
    setBusy(true);
    setError(undefined);
    try {
      await save(value);
      await refresh();
      notify(done(value));
      setBusy(false);
      onClose();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      title={title}
      description={description}
    >
      <form onSubmit={submit}>
        <ErrorBox error={error} />
        <label>
          {label}
          <input
            required
            autoFocus
            dir="auto"
            maxLength={maxLength}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button
          type="submit"
          className="button mt"
          disabled={busy || !name.trim() || name.trim() === initial}
        >
          {busy ? t("branchSettings.saving") : submitLabel}
        </button>
      </form>
    </Modal>
  );
}
