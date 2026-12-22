// Cashier support for scale (price-embedded) labels: "22" + PLU + grams + check digit.
// The PLU is matched against weighted products; the cart quantity is the weight in kg.
import { businessStore } from "./offline";
import { ops, query } from "./operations";
import type { Page, Product } from "./operations";
import { kgText, parseScaleBarcode } from "./barcode";

const INDEX_TTL = 10 * 60 * 1000;
/** Online fallback when no offline catalog is cached: PLU → product, per stockroom. */
const indexes = new Map<string, { at: number; byPlu: Map<number, Product> }>();

const isScaleProduct = (p: Product | undefined, plu: number): p is Product =>
  !!p && p.type === "weighted" && p.active && p.plu === plu;

async function fromDeviceCatalog(
  tenant: string,
  user: string,
  branch: string,
  warehouse: string,
  plu: number,
) {
  const db = businessStore(tenant, user);
  try {
    const location = (await db.metadata.get("catalog-location"))?.value as
      | { branch: string; warehouse: string }
      | undefined;
    if (location?.branch !== branch || location.warehouse !== warehouse)
      return undefined;
    return await db.products.filter((p) => isScaleProduct(p, plu)).first();
  } finally {
    db.close();
  }
}
async function fromServerIndex(branch: string, warehouse: string, plu: number) {
  const key = `${branch}:${warehouse}`;
  let index = indexes.get(key);
  const age = index ? Date.now() - index.at : Infinity;
  // A PLU we have not seen triggers one re-read per minute at most (new products).
  if (age > INDEX_TTL || (!index?.byPlu.has(plu) && age > 60_000)) {
    const byPlu = new Map<number, Product>();
    let page = 1;
    let last = 1;
    do {
      const data = await ops<Page<Product>>(
        "products?" + query({ branch, warehouse, page, per_page: 100 }),
      );
      for (const p of data.data)
        if (p.type === "weighted" && p.plu) byPlu.set(p.plu, p);
      last = data.last_page;
      page++;
    } while (page <= last);
    index = { at: Date.now(), byPlu };
    indexes.set(key, index);
  }
  return index?.byPlu.get(plu);
}
/** Fresh copy (current price/stock) of a product found in a cache; the cached one on failure. */
async function refreshed(p: Product, branch: string, warehouse: string) {
  try {
    const rows = await ops<Page<Product>>(
      "products?" + query({ branch, warehouse, q: p.sku, per_page: 20 }),
    );
    return rows.data.find((r) => r.public_id === p.public_id) ?? p;
  } catch {
    return p;
  }
}

/**
 * If `code` is a scale label whose PLU belongs to a weighted product, that product and the
 * cart quantity (kg, 3 dp). Otherwise null, and the caller does its normal barcode lookup.
 * Looks in the products on screen, then the offline catalog, then (online) the server.
 */
export async function findScaleProduct({
  code,
  tenant,
  user,
  branch,
  warehouse,
  online,
  visible,
}: {
  code: string;
  tenant: string;
  user: string;
  branch: string;
  warehouse: string;
  online: boolean;
  visible: Product[] | undefined;
}): Promise<{ product: Product; quantity: string } | null> {
  const scale = parseScaleBarcode(code);
  if (!scale) return null;
  const { plu, grams } = scale;
  const quantity = kgText(grams);
  const shown = visible?.find((p) => isScaleProduct(p, plu));
  if (shown) return { product: shown, quantity };
  let found: Product | undefined;
  try {
    found = await fromDeviceCatalog(tenant, user, branch, warehouse, plu);
  } catch {
    found = undefined;
  }
  if (!online) return found ? { product: found, quantity } : null;
  try {
    found ??= await fromServerIndex(branch, warehouse, plu);
  } catch {
    // The normal barcode lookup still runs (and reports a real connection problem).
    return null;
  }
  if (!found) return null;
  const product = await refreshed(found, branch, warehouse);
  return isScaleProduct(product, plu) ? { product, quantity } : null;
}
