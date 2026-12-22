import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  Check,
  Package,
  ScanBarcode,
  Users,
  Percent,
} from "lucide-react";
import { api } from "../lib/api";
import { useWorkspace } from "../App";
import { ErrorBox } from "./ui";
import { useI18n } from "../i18n/core";
type Item = {
  key: string;
  title: string;
  description: string;
  to: string;
  done: boolean;
};
export function SetupChecklist({
  onNavigate,
}: {
  onNavigate?: (to: string) => void;
}) {
  const { t } = useI18n();
  const { business } = useWorkspace();
  const result = useQuery({
    queryKey: ["setup-checklist", business.tenant.public_id],
    queryFn: () => api<{ items: Item[] }>("business/setup-checklist"),
  });
  if (result.error) return <ErrorBox error={result.error} />;
  const complete = result.data?.items.filter((i) => i.done).length ?? 0;
  return (
    <section className="setup-checklist" aria-label={t("checklist.aria")}>
      <div className="row between">
        <div>
          <p className="eyebrow">{t("checklist.eyebrow")}</p>
          <h3>{t("checklist.title")}</h3>
        </div>
        <span className="neutral-pill">
          {t("checklist.progress", {
            done: complete,
            total: result.data?.items.length ?? 4,
          })}
        </span>
      </div>
      <div className="checklist-progress">
        <span
          style={{
            width: `${result.data?.items.length ? (complete / result.data.items.length) * 100 : 0}%`,
          }}
        />
      </div>
      {result.isPending ? (
        <p role="status">{t("checklist.loading")}</p>
      ) : (
        <div className="setup-task-grid">
          {result.data?.items.map((item) => {
            const Icon =
              item.key === "product"
                ? Package
                : item.key === "customer"
                  ? Users
                  : item.key === "tax"
                    ? Percent
                    : ScanBarcode;
            const content = (
              <>
                <span
                  className={`setup-task-icon ${item.done ? "complete" : ""}`}
                >
                  {item.done ? <Check size={19} /> : <Icon size={19} />}
                </span>
                <span>
                  <strong>{item.title}</strong>
                  <small>{item.description}</small>
                </span>
                <ArrowUpRight size={17} className="flip-rtl" />
              </>
            );
            return onNavigate ? (
              <button
                key={item.key}
                type="button"
                className="setup-task"
                onClick={() => onNavigate(item.to)}
              >
                {content}
              </button>
            ) : (
              <Link key={item.key} to={item.to} className="setup-task">
                {content}
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}
