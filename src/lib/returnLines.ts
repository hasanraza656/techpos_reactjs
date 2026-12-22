import { formatted, scaled } from "./decimal";
import type { SaleDocument } from "./operations";
import type { ReturnLinePayload } from "./refunds";

/** What the cashier chose for one line of the original sale. */
export type ReturnLineValue = { quantity: string; restock: boolean; serials: string[] };

export const initialReturnValues = (sale: SaleDocument): ReturnLineValue[] =>
  sale.lines.map(() => ({ quantity: "0.000", restock: true, serials: [] }));

/** The line sold IMEI / serial units: the cashier ticks the ones coming back. */
export const serialLine = (sale: SaleDocument, i: number) =>
  !!sale.lines[i].serials?.length;

/** Quantity coming back on line `i` (serialized lines: one unit per ticked serial). */
export function returnQuantity(sale: SaleDocument, values: ReturnLineValue[], i: number) {
  return serialLine(sale, i)
    ? formatted(BigInt(values[i].serials.length) * 1000n, 3)
    : values[i].quantity;
}

/**
 * Lines with a quantity above zero, in the request shape. Throws on a malformed quantity
 * (e.g. "1.2345") so callers can show it before sending.
 */
export function returnPayload(
  sale: SaleDocument,
  values: ReturnLineValue[],
): ReturnLinePayload[] {
  return sale.lines.flatMap((l, i) => {
    const quantity = returnQuantity(sale, values, i);
    const amount = scaled(quantity || "0", 3);
    if (amount <= 0n || !l.product) return [];
    return [
      {
        product: l.product,
        quantity: formatted(amount, 3),
        restock: values[i].restock,
        ...(serialLine(sale, i) ? { serials: values[i].serials } : {}),
      },
    ];
  });
}

/** `returnPayload`, or null while a typed quantity is not a valid decimal yet. */
export function tryReturnPayload(sale: SaleDocument, values: ReturnLineValue[]) {
  try {
    return returnPayload(sale, values);
  } catch {
    return null;
  }
}
