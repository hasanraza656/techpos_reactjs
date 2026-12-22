import { useI18n } from "../i18n/core";
import { dateText } from "../lib/expiry";
import type { ExpiryAlert } from "../lib/expiry";

/** Red "Expired" / amber "Expires <date>" tag on a cashier product card. */
export function ExpiryBadge({ alert }: { alert: ExpiryAlert | undefined }) {
  const { t, locale } = useI18n();
  if (!alert) return null;
  return (
    <span className={`expiry-badge ${alert.status}`}>
      {alert.status === "expired"
        ? t("pos.expiredBadge")
        : t("pos.expiresBadge", { date: dateText(alert.expiry_date, locale) })}
    </span>
  );
}
