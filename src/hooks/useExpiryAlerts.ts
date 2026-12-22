import { useCallback, useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useClient } from "../lib/api";
import { expiryKeys, loadExpiryAlerts } from "../lib/expiry";
import type { ExpiryAlert } from "../lib/expiry";
import { tr } from "../i18n/core";

const TEN_MINUTES = 10 * 60 * 1000;

/**
 * Cashier expiry badges for the current stockroom: refreshed every 10 minutes, again when
 * a shift opens (the shift id is part of the key), and read from the device cache offline.
 * `warnIfExpired` shows a non-blocking toast when an expired product goes into the cart.
 */
export function useExpiryAlerts({
  tenant,
  user,
  warehouse,
  shift,
  online,
  enabled,
}: {
  tenant: string;
  user: string;
  warehouse: string;
  shift: string | undefined;
  online: boolean;
  enabled: boolean;
}) {
  const notify = useClient((s) => s.notify);
  const alerts = useQuery({
    queryKey: [expiryKeys.alerts, tenant, warehouse, shift ?? "", online],
    queryFn: () => loadExpiryAlerts(tenant, user, warehouse, online),
    enabled: enabled && !!warehouse,
    networkMode: "always",
    refetchInterval: TEN_MINUTES,
    staleTime: 60_000,
    retry: false,
  });
  const byProduct = useMemo(
    () =>
      new Map<string, ExpiryAlert>(
        (enabled ? (alerts.data ?? []) : []).map((a) => [a.product, a]),
      ),
    [alerts.data, enabled],
  );
  const latest = useRef(byProduct);
  useEffect(() => {
    latest.current = byProduct;
  }, [byProduct]);
  const warnIfExpired = useCallback(
    (product: { public_id: string; name: string }) => {
      if (latest.current.get(product.public_id)?.status === "expired")
        notify(tr("pos.expiredWarning", { name: product.name }), "warning");
    },
    [notify],
  );
  return { byProduct, warnIfExpired };
}
