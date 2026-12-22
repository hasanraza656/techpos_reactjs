import { Globe } from "lucide-react";
import { useI18n } from "../i18n/core";
import type { Locale } from "../i18n/core";

/** Language names are always written in their own script. */
const names: Record<Locale, string> = { en: "English", ur: "اردو" };

/** Top-bar switch: one tap moves between English and Urdu, saved for this user. */
export function LanguageToggle() {
  const { t, locale, setLocale, saving, canSave } = useI18n();
  if (!canSave) return null;
  const target: Locale = locale === "ur" ? "en" : "ur";
  return (
    <button
      type="button"
      className="language-toggle"
      title={t("lang.change")}
      aria-label={`${t("lang.change")}: ${names[target]}`}
      disabled={saving}
      onClick={() => void setLocale(target)}
    >
      <Globe size={17} aria-hidden="true" />
      <span lang={target} dir={target === "ur" ? "rtl" : "ltr"}>
        {names[target]}
      </span>
    </button>
  );
}

/** Account page: the user's own language, or the business default. */
export function LanguagePreference() {
  const { t, preference, setLocale, saving, canSave } = useI18n();
  return (
    <section className="panel mt" aria-labelledby="language-preference-title">
      <h2 id="language-preference-title">
        <Globe size={19} aria-hidden="true" /> {t("lang.accountTitle")}
      </h2>
      <p className="muted">{t("lang.accountHelp")}</p>
      <label>
        {t("lang.label")}
        <select
          value={preference ?? ""}
          disabled={saving || !canSave}
          onChange={(e) =>
            void setLocale(
              e.target.value === "en" || e.target.value === "ur"
                ? e.target.value
                : null,
            )
          }
        >
          <option value="">{t("lang.businessDefault")}</option>
          <option value="en" lang="en">
            {names.en}
          </option>
          <option value="ur" lang="ur">
            {names.ur}
          </option>
        </select>
      </label>
      <p className="muted">
        <small>{t("lang.receiptNote")}</small>
      </p>
    </section>
  );
}
