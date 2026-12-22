import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Wrench } from "lucide-react";
import { useOperations } from "../hooks/useOperations";
import { listRepairs, repairKeys } from "../lib/repairs";
import { useI18n } from "../i18n/core";

/**
 * Overview card "Repairs ready: N" (devices waiting for collection). Shown only with the
 * Repairs module, repairs.manage in a branch, and at least one ready ticket.
 */
export function RepairsReadyCard() {
  const { t } = useI18n();
  const o = useOperations();
  const setup = o.setup.data;
  const branches =
    setup?.branches.filter((b) => b.permissions.includes("repairs.manage")) ?? [];
  const branch =
    branches.find((b) => b.public_id === o.branch)?.public_id ??
    branches[0]?.public_id ??
    "";
  const enabled = !!setup?.modules.repairs && !!branch;
  const list = useQuery({
    queryKey: [repairKeys.ready, o.business.tenant.public_id, branch],
    queryFn: ({ signal }) => listRepairs({ branch, status: "ready" }, signal),
    enabled,
    retry: false,
  });
  const ready = list.data?.counts.ready ?? 0;
  if (!enabled || !ready) return null;
  return (
    <section className="expiry-cards" aria-label={t("repairs.cardAria")}>
      <Link className="today-metric expiry-card repairs-ready-card" to="/repairs?status=ready">
        <div className="row between">
          <span>{t("repairs.cardTitle")}</span>
          <Wrench size={18} />
        </div>
        <strong>{ready.toLocaleString()}</strong>
        <small>{t("repairs.cardHelp")}</small>
      </Link>
    </section>
  );
}
