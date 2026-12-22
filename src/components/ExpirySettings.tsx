import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock } from "lucide-react";
import { api, json, useClient } from "../lib/api";
import { useWorkspace } from "../App";
import { expiryKeys, getInventorySettings } from "../lib/expiry";
import type { InventorySettings } from "../lib/expiry";
import { ErrorBox, Loading } from "./ui";
import { useI18n } from "../i18n/core";

/** Settings card: how many days before expiry a lot counts as "expiring soon". */
export function ExpirySettingsPanel() {
  const { t } = useI18n();
  const { business } = useWorkspace();
  const settings = useQuery({
    queryKey: [expiryKeys.settings, business.tenant.public_id],
    queryFn: getInventorySettings,
  });
  return (
    <section className="panel">
      <div className="settings-heading">
        <span className="module-icon">
          <CalendarClock size={22} />
        </span>
        <div>
          <h2>{t("expiry.settingsTitle")}</h2>
          <p className="muted">{t("expiry.settingsDesc")}</p>
        </div>
      </div>
      {settings.isPending ? (
        <Loading />
      ) : settings.error ? (
        <ErrorBox error={settings.error} />
      ) : (
        <WarningDaysForm
          key={`${settings.data.inventory.expiry_warning_days}:${settings.data.inventory.updated_at ?? ""}`}
          days={settings.data.inventory.expiry_warning_days}
        />
      )}
    </section>
  );
}

function WarningDaysForm({ days }: { days: number }) {
  const { t } = useI18n();
  const { business, me } = useWorkspace();
  const client = useQueryClient();
  const notify = useClient((s) => s.notify);
  const [value, setValue] = useState(String(days));
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const verified = !!me.user.email_verified_at;
  async function save() {
    if (busy) return;
    setError(undefined);
    const n = Number(value);
    if (!/^\d{1,3}$/.test(value.trim()) || n < 1 || n > 365) {
      setError(new Error(t("expiry.warningDays")));
      return;
    }
    setBusy(true);
    try {
      const saved = await api<InventorySettings>(
        "settings/inventory",
        json("PUT", { expiry_warning_days: n }),
      );
      client.setQueryData(
        [expiryKeys.settings, business.tenant.public_id],
        saved,
      );
      void client.invalidateQueries({ queryKey: [expiryKeys.list] });
      void client.invalidateQueries({ queryKey: [expiryKeys.alerts] });
      void client.invalidateQueries({ queryKey: ["operations-bootstrap"] });
      notify(t("expiry.settingsSaved"));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <ErrorBox error={error} />
      <label>
        {t("expiry.warningDays")}
        <input
          required
          type="number"
          min={1}
          max={365}
          step={1}
          inputMode="numeric"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <button className="button mt" disabled={busy || !verified}>
        {t("expiry.settingsSave")}
      </button>
      {!verified && <p className="muted">{t("expiry.verifyFirst")}</p>}
    </form>
  );
}
