import type { CSSProperties } from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { useWorkspace } from "../App";
import { useI18n } from "../i18n/core";
import "../onboarding.css";

/** Dashboard reminder while business setup is unfinished. */
export function SetupResume() {
  const { t } = useI18n();
  const { business } = useWorkspace();
  const { completed_at, step = 1 } = business.onboarding;
  if (completed_at || !business.permissions.includes("onboarding.manage"))
    return null;
  // The saved step is the one to fill next, so earlier steps are done.
  const done = (step - 1) * 20;
  return (
    <section className="setup-resume" aria-label={t("setupResume.title")}>
      <div
        className="setup-resume-ring"
        style={{ "--p": `${done}%` } as CSSProperties}
        aria-hidden="true"
      >
        <b>{done}%</b>
      </div>
      <div>
        <strong>{t("setupResume.title")}</strong>
        <span>{t("setupResume.detail", { step })}</span>
      </div>
      <Link to="/onboarding">
        {t("setupResume.action")}
        <ArrowRight size={16} className="flip-rtl" />
      </Link>
    </section>
  );
}
