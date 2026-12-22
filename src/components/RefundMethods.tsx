import type { ReactNode } from "react";
import { formatted, scaled } from "../lib/decimal";
import {
  draftSum,
  draftsFrom,
  needsReference,
  refundLabel,
  refundMethods,
  rowProblem,
} from "../lib/refunds";
import type {
  RefundDraft,
  RefundErrors,
  RefundMethod,
  RefundPreview,
  RefundRow,
} from "../lib/refunds";
import { useI18n } from "../i18n/core";
import type { MessageKey } from "../i18n/core";

const referenceLabel: Record<string, MessageKey> = {
  card: "refund.refCard",
  bank_transfer: "refund.refBank",
  wallet: "refund.refWallet",
};

/**
 * Refund method rows: cash / card / bank transfer / wallet / khata credit, split across up to
 * 10 rows. Until the cashier edits a row the server's suggested split is shown (`draft` null)
 * and nothing needs to be sent; the first edit copies it into `draft`.
 */
export function RefundRowsEditor({
  total,
  suggested,
  draft,
  onDraft,
  refundable,
  currency,
  creditAllowed,
  creditTarget,
  errors,
  disabled = false,
}: {
  /** What the rows must add up to (null while unknown). */
  total: string | null;
  suggested: RefundRow[] | null;
  draft: RefundDraft[] | null;
  onDraft: (rows: RefundDraft[] | null) => void;
  refundable?: RefundPreview["refundable"];
  currency: string;
  /** Khata credit can be offered (customer credit on the plan). */
  creditAllowed: boolean;
  /** Who gets a khata credit, or the chooser to pick one (walk-in sale). */
  creditTarget?: ReactNode;
  errors?: RefundErrors;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const rows = draft ?? draftsFrom(suggested ?? []);
  const sum = draftSum(rows);
  const due = total === null ? null : scaled(total);
  const difference = sum === null || due === null ? null : due - sum;
  const set = (next: RefundDraft[]) => onDraft(next);
  const update = (i: number, patch: Partial<RefundDraft>) =>
    set(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const hasCredit = rows.some((r) => r.method === "credit");
  const addRow = () => {
    const used = rows.map((r) => r.method);
    const method =
      (["cash", "card", "bank_transfer", "wallet"] as RefundMethod[]).find(
        (m) => !used.includes(m),
      ) ?? "cash";
    set([
      ...rows,
      {
        method,
        amount: difference !== null && difference > 0n ? formatted(difference) : "0.00",
        reference: "",
      },
    ]);
  };
  return (
    <fieldset className="refund-methods" disabled={disabled}>
      <legend>{t("refund.title")}</legend>
      {draft === null && !!suggested?.length && (
        <p className="muted refund-suggested">{t("refund.suggested")}</p>
      )}
      {errors?.block.map((message) => (
        <p className="field-error" role="alert" key={message}>
          {message}
        </p>
      ))}
      {rows.map((row, i) => {
        const cap = row.method === "credit" ? undefined : refundable?.[row.method];
        let overCap = false;
        try {
          overCap = cap !== undefined && scaled(row.amount || "0") > scaled(cap);
        } catch {
          overCap = false;
        }
        const rowErrors = errors?.rows[i] ?? {};
        const problem = rowProblem(row);
        return (
          <div className="refund-row" key={i}>
            <div className="form-grid refund-row-fields">
              <label>
                {t("refund.method")}
                <select
                  aria-label={t("refund.methodN", { n: i + 1 })}
                  value={row.method}
                  onChange={(e) => {
                    const method = e.target.value as RefundMethod;
                    // A cash / khata row carries no card slip or transfer reference.
                    update(i, {
                      method,
                      reference: needsReference(method) ? row.reference : "",
                    });
                  }}
                >
                  {refundMethods
                    .filter((m) => m !== "credit" || creditAllowed || row.method === "credit")
                    .map((m) => (
                      <option
                        key={m}
                        value={m}
                        disabled={m === "credit" && hasCredit && row.method !== "credit"}
                      >
                        {t(`refund.opt.${m}` as MessageKey)}
                      </option>
                    ))}
                </select>
                {rowErrors.method && (
                  <small className="field-error" role="alert">
                    {rowErrors.method}
                  </small>
                )}
              </label>
              <label>
                {t("refund.amount")}
                <input
                  aria-label={t("refund.amountN", { n: i + 1 })}
                  dir="ltr"
                  inputMode="decimal"
                  value={row.amount}
                  aria-invalid={problem === "amount" || !!rowErrors.amount}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => {
                    if (/^\d*(\.\d{0,2})?$/.test(e.target.value))
                      update(i, { amount: e.target.value });
                  }}
                />
                {cap !== undefined && (
                  <small className={overCap ? "refund-cap over" : "refund-cap muted"}>
                    {t(overCap ? "refund.capOver" : "refund.cap", {
                      amount: `${currency} ${cap}`,
                    })}
                  </small>
                )}
                {rowErrors.amount && (
                  <small className="field-error" role="alert">
                    {rowErrors.amount}
                  </small>
                )}
              </label>
            </div>
            {needsReference(row.method) && (
              <label>
                {t(referenceLabel[row.method])}
                <input
                  aria-label={t("refund.referenceN", { n: i + 1 })}
                  dir="ltr"
                  maxLength={120}
                  value={row.reference}
                  aria-invalid={problem === "reference" || !!rowErrors.reference}
                  onChange={(e) => update(i, { reference: e.target.value })}
                />
                {rowErrors.reference ? (
                  <small className="field-error" role="alert">
                    {rowErrors.reference}
                  </small>
                ) : (
                  problem === "reference" && (
                    <small className="muted">{t("refund.needReference")}</small>
                  )
                )}
              </label>
            )}
            {row.method === "credit" && creditTarget}
            {rows.length > 1 && (
              <button
                type="button"
                className="text-button danger-text"
                onClick={() => set(rows.filter((_, j) => j !== i))}
              >
                {t("refund.remove")}
              </button>
            )}
          </div>
        );
      })}
      <div className="row between refund-actions">
        <button
          type="button"
          className="text-button"
          disabled={rows.length >= 10}
          onClick={addRow}
        >
          {t("refund.split")}
        </button>
        {draft !== null && !!suggested?.length && (
          <button type="button" className="text-button" onClick={() => onDraft(null)}>
            {t("refund.useSuggested")}
          </button>
        )}
      </div>
      {due !== null && (
        <div
          className={`refund-sum ${difference === 0n ? "ok" : "off"}`}
          role="status"
          aria-live="polite"
        >
          <span>{t("refund.total")}</span>
          <strong>
            <bdi>
              {currency} {total}
            </bdi>
          </strong>
          {difference !== null && difference !== 0n && (
            <small>
              {difference > 0n
                ? t("refund.sumShort", { amount: formatted(difference) })
                : t("refund.sumOver", { amount: formatted(-difference) })}
            </small>
          )}
        </div>
      )}
    </fieldset>
  );
}

/** Read-only list of refund rows (method · amount · reference). */
export function RefundList({
  refunds,
  currency,
}: {
  refunds: RefundRow[];
  currency: string;
}) {
  const { t } = useI18n();
  return (
    <ul className="refund-list">
      {refunds.map((r, i) => (
        <li key={i}>
          <span>{refundLabel(t, r.method)}</span>
          <bdi>
            {currency} {r.amount}
          </bdi>
          {r.reference && (
            <small>
              <bdi dir="ltr">{r.reference}</bdi>
            </small>
          )}
        </li>
      ))}
    </ul>
  );
}
