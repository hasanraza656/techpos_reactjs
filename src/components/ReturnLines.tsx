import { formatted, scaled } from "../lib/decimal";
import type { SaleDocument } from "../lib/operations";
import { serialLine } from "../lib/returnLines";
import type { ReturnLineValue } from "../lib/returnLines";
import { useI18n } from "../i18n/core";

/** Pick the quantities (or IMEI / serial units) coming back and whether they go back to stock. */
export function ReturnLines({
  sale,
  values,
  onChange,
  autoFocus = false,
}: {
  sale: SaleDocument;
  values: ReturnLineValue[];
  onChange: (values: ReturnLineValue[]) => void;
  /** Start on the first line (cashier: straight from the receipt scan to the quantity). */
  autoFocus?: boolean;
}) {
  const { t } = useI18n();
  const set = (i: number, patch: Partial<ReturnLineValue>) =>
    onChange(values.map((v, j) => (j === i ? { ...v, ...patch } : v)));
  return (
    <>
      {sale.lines.map((l, i) => {
        // IMEI / serial lines: the units still with the customer, picked one by one.
        const back = l.returned_serials ?? [];
        return (
          <div className="tender-row" key={l.product ?? i}>
            {serialLine(sale, i) ? (
              <fieldset className="serial-return">
                <legend>
                  <bdi>{l.name}</bdi> ·{" "}
                  {t("sales.serialsToReturn", { count: values[i].serials.length })}
                </legend>
                <small className="muted">{t("sales.serialsHint")}</small>
                <ul className="serial-list">
                  {(l.serials ?? []).map((serial) => {
                    const returned = back.includes(serial);
                    return (
                      <li key={serial}>
                        <label className="check-label serial-option">
                          <input
                            type="checkbox"
                            autoFocus={
                              autoFocus &&
                              i === 0 &&
                              serial === (l.serials ?? []).find((x) => !back.includes(x))
                            }
                            disabled={returned}
                            checked={values[i].serials.includes(serial)}
                            onChange={(e) =>
                              set(i, {
                                serials: e.target.checked
                                  ? [...values[i].serials, serial]
                                  : values[i].serials.filter((x) => x !== serial),
                              })
                            }
                          />
                          <bdi dir="ltr" className="serial-text">
                            {serial}
                          </bdi>
                          {returned && (
                            <small className="muted">{t("sales.serialReturned")}</small>
                          )}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </fieldset>
            ) : (
              <label>
                {t("sales.returnQuantity", { name: l.name })}
                <input
                  aria-label={t("sales.returnQuantityFor", { name: l.name })}
                  autoFocus={autoFocus && i === 0}
                  inputMode="decimal"
                  dir="ltr"
                  required
                  value={values[i].quantity}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => set(i, { quantity: e.target.value })}
                />
                <small className="muted">
                  {t("sales.unreturned", {
                    quantity: formatted(
                      scaled(l.quantity, 3) - scaled(l.returned_quantity ?? "0", 3),
                      3,
                    ),
                  })}
                </small>
              </label>
            )}
            {!!l.stock_tracked && (
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={values[i].restock}
                  onChange={(e) => set(i, { restock: e.target.checked })}
                />
                {t("sales.restock")}
              </label>
            )}
            {serialLine(sale, i) && !values[i].restock && !!values[i].serials.length && (
              <small className="muted">{t("sales.serialWriteOff")}</small>
            )}
          </div>
        );
      })}
    </>
  );
}
