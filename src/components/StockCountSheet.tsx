import { forwardRef } from "react";
import { entryTime } from "../lib/ledger";
import {
  countStatusLabels,
  qtyText,
  scopeLabels,
  signedMoney,
  signedQty,
  varianceOf,
} from "../lib/stockCount";
import type {
  StockCountDetail,
  StockCountLine,
} from "../lib/stockCount";

/**
 * Printable A4 document for a stock count:
 * - "sheet": the counting sheet staff fill in by hand (blank Counted column when uncounted;
 *   system quantities left out on a blind count).
 * - "report": the variance report (differences only, with value when allowed).
 */
export const StockCountSheet = forwardRef<
  HTMLDivElement,
  {
    mode: "sheet" | "report";
    count: StockCountDetail;
    lines: StockCountLine[];
    business: { name: string; currency: string; timezone: string };
  }
>(({ mode, count, lines, business }, ref) => {
  const seeExpected = count.can.see_expected;
  const viewCost = count.can.view_cost;
  const summary = count.summary;
  return (
    <div className="stock-count-document" ref={ref}>
      <h2>{business.name}</h2>
      <p>
        <strong>
          {mode === "sheet" ? "STOCK COUNT SHEET" : "STOCK COUNT VARIANCE REPORT"}
        </strong>{" "}
        · {count.number}
        <br />
        <small>
          {count.branch?.name ? `${count.branch.name} · ` : ""}
          {count.warehouse?.name ?? "—"} · {scopeLabels[count.scope] ?? count.scope}
          {count.category ? ` (${count.category.name})` : ""} ·{" "}
          {countStatusLabels[count.status] ?? count.status}
        </small>
        <br />
        <small>
          Started {entryTime(count.created_at, business.timezone)}
          {count.created_by ? ` by ${count.created_by}` : ""}
          {count.completed_at
            ? ` · completed ${entryTime(count.completed_at, business.timezone)}${count.completed_by ? ` by ${count.completed_by}` : ""}`
            : ""}
        </small>
      </p>
      {mode === "report" && summary && (
        <p>
          Counted {summary.counted} of {summary.total} items
          {summary.with_variance !== undefined &&
            ` · ${summary.with_variance} with a difference`}
          {summary.surplus_quantity !== undefined && (
            <>
              <br />
              Surplus {signedQty(qtyBig(summary.surplus_quantity))}
              {viewCost && summary.surplus_value != null
                ? ` (${business.currency} ${signedMoney(summary.surplus_value)})`
                : ""}{" "}
              · Shortage {signedQty(qtyBig(summary.shortage_quantity))}
              {viewCost && summary.shortage_value != null
                ? ` (${business.currency} ${signedMoney(summary.shortage_value)})`
                : ""}
              {viewCost && summary.net_value != null && (
                <>
                  <br />
                  <strong>
                    Net value {business.currency}{" "}
                    {signedMoney(summary.net_value)}
                  </strong>
                </>
              )}
            </>
          )}
        </p>
      )}
      <table>
        <thead>
          <tr>
            <th>Product</th>
            {seeExpected && <th>Expected</th>}
            <th>Counted</th>
            {mode === "report" && seeExpected && <th>Difference</th>}
            {mode === "report" && seeExpected && viewCost && <th>Value</th>}
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => {
            const expected = l.expected_quantity ?? l.current_quantity;
            const diff =
              l.variance_quantity !== null
                ? qtyBig(l.variance_quantity)
                : varianceOf(l.counted_quantity, l.expected_quantity);
            return (
              <tr key={l.product.public_id}>
                <td>
                  {l.product.name}
                  <br />
                  <small>
                    {[l.product.sku, l.product.barcode]
                      .filter(Boolean)
                      .join(" · ")}
                    {l.note ? ` · ${l.note}` : ""}
                  </small>
                </td>
                {seeExpected && <td>{qtyText(expected) || "—"}</td>}
                <td>
                  {l.counted_quantity !== null
                    ? qtyText(l.counted_quantity)
                    : mode === "sheet"
                      ? "________"
                      : "—"}
                </td>
                {mode === "report" && seeExpected && (
                  <td>{signedQty(diff)}</td>
                )}
                {mode === "report" && seeExpected && viewCost && (
                  <td>{signedMoney(l.variance_value)}</td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {!lines.length && (
        <p>
          {mode === "report"
            ? "No differences — every counted item matched the system."
            : "No items in this count."}
        </p>
      )}
      <p>
        <small>
          {mode === "sheet"
            ? "Write the quantity you find on the shelf. Count every unit, including opened packs."
            : "Uncounted items were left unchanged."}
        </small>
      </p>
      {mode === "sheet" && (
        <p>
          Counted by: ____________________ Date: ____________ Signature:
          ____________
        </p>
      )}
    </div>
  );
});
StockCountSheet.displayName = "StockCountSheet";

function qtyBig(value: string | undefined | null) {
  return varianceOf(value ?? null, "0");
}
