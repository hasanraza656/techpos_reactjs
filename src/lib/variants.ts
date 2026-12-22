import { linePrice, scaled } from "./decimal";
import type { Product, ProductGroupSummary, VariantOption } from "./operations";
import type { MessageKey } from "../i18n/core";

/** Server limits for product groups (ProductGroups::MAX_*). */
export const MAX_OPTIONS = 3;
export const MAX_VALUES = 30;
export const MAX_VARIANTS = 100;

export type VariantValues = Record<string, string>;

/** `GET operations/product-groups/{uuid}` variant row. */
export type GroupVariant = {
  public_id: string;
  name: string;
  sku: string;
  variant_values: VariantValues | null;
  type: Product["type"];
  unit: string;
  selling_price: string;
  wholesale_price: string | null;
  cost_price?: string;
  tax_rate: string;
  tax_inclusive: boolean;
  reorder_level: string;
  track_stock: boolean;
  track_expiry: boolean;
  serial_tracking: string;
  warranty_months: number | null;
  warranty_note: string | null;
  active: boolean;
  version: number;
  updated_at: string | null;
  barcodes: { barcode: string; quantity: string }[];
  image: Product["image"];
  /** Null unless `?warehouse=` was given. */
  stock_quantity: string | null;
};
/** `GET operations/product-groups/{uuid}` (also the POST/PUT result). */
export type ProductGroupDetail = {
  public_id: string;
  name: string;
  brand: string | null;
  category: string | null;
  category_name: string | null;
  options: VariantOption[];
  version: number;
  price_range: { min: string; max: string } | null;
  created_at: string | null;
  updated_at: string | null;
  variants: GroupVariant[];
};
/** One variant row of a create / add-variants request. */
export type VariantRequestRow = {
  values: VariantValues;
  sku?: string | null;
  selling_price?: string | null;
  cost_price?: string | null;
  wholesale_price?: string | null;
  barcode?: string | null;
};

const lower = (v: string) => v.trim().replace(/\s+/g, " ").toLocaleLowerCase();
export const cleanText = (v: string) => v.trim().replace(/\s+/g, " ");

/** Normalized combination key (case-insensitive), as the server's `variant_key`. */
export function variantKey(values: VariantValues | null | undefined) {
  return Object.entries(values ?? {})
    .map(([k, v]) => `${lower(k)}=${lower(v)}`)
    .sort()
    .join("|");
}

/** "Black, 128GB" in the group's option order. */
export function variantLabel(
  values: VariantValues | null | undefined,
  options?: VariantOption[],
) {
  if (!values) return "";
  if (!options?.length) return Object.values(values).join(", ");
  return options
    .map((o) => valueOf(values, o.name))
    .filter((v): v is string => !!v)
    .join(", ");
}

/** A variant's value for an option (option names match case-insensitively). */
export function valueOf(values: VariantValues | null | undefined, option: string) {
  if (!values) return undefined;
  if (option in values) return values[option];
  const key = lower(option);
  const hit = Object.keys(values).find((k) => lower(k) === key);
  return hit === undefined ? undefined : values[hit];
}

/** Every combination of the options' values, in option order (first option varies slowest). */
export function combinations(options: VariantOption[]): VariantValues[] {
  const usable = options.filter((o) => o.name.trim() && o.values.length);
  if (!usable.length) return [];
  let out: VariantValues[] = [{}];
  for (const option of usable) {
    const next: VariantValues[] = [];
    for (const base of out)
      for (const value of option.values)
        next.push({ ...base, [cleanText(option.name)]: value });
    out = next;
  }
  return out;
}

/** Client-side checks matching the server rules; returns a message key + vars or null. */
export function optionProblem(
  options: VariantOption[],
): { key: MessageKey; vars?: Record<string, string> } | null {
  if (!options.length) return { key: "variants.errNoOptions" };
  if (options.length > MAX_OPTIONS) return { key: "variants.errOptionLimit" };
  const seen = new Set<string>();
  for (const o of options) {
    const name = cleanText(o.name);
    if (!name || name.length > 40) return { key: "variants.errOptionName" };
    if (/[|=.*]/.test(name)) return { key: "variants.errOptionChars", vars: { name } };
    if (seen.has(lower(name)))
      return { key: "variants.errOptionDuplicate", vars: { name } };
    seen.add(lower(name));
    if (!o.values.length) return { key: "variants.errOptionValues", vars: { name } };
  }
  return null;
}

/** Validate a new option value; null when it may be added. */
export function valueProblem(
  values: string[],
  raw: string,
): MessageKey | null {
  const v = cleanText(raw);
  if (v.includes("|")) return "variants.errValueChars";
  if (v.length > 60) return "variants.errValueLong";
  if (values.some((x) => lower(x) === lower(v))) return "variants.errValueDuplicate";
  if (values.length >= MAX_VALUES) return "variants.errValueLimit";
  return null;
}

/** Lowest–highest price of products (tier-aware), or null for none. */
export function priceRange(products: Product[], tier?: string) {
  if (!products.length) return null;
  let min = linePrice(products[0], tier);
  let max = min;
  for (const p of products) {
    const price = linePrice(p, tier);
    if (scaled(price) < scaled(min)) min = price;
    if (scaled(price) > scaled(max)) max = price;
  }
  return { min, max };
}

/** Grid entries: ordinary products, or one entry per product group (first position kept). */
export type GridEntry =
  | { kind: "product"; product: Product }
  | { kind: "group"; group: ProductGroupSummary; variants: Product[] };

/**
 * Collapse variants of the same group into one entry at the position of the first one.
 * With `collapseSingle: false` a group with only one listed variant stays a plain product
 * (e.g. a search that found one exact variant).
 */
export function gridEntries(
  products: Product[],
  options: { collapseSingle: boolean } = { collapseSingle: true },
): GridEntry[] {
  const out: GridEntry[] = [];
  const groups = new Map<string, { kind: "group"; group: ProductGroupSummary; variants: Product[] }>();
  for (const p of products) {
    if (!p.group) {
      out.push({ kind: "product", product: p });
      continue;
    }
    const existing = groups.get(p.group.public_id);
    if (existing) existing.variants.push(p);
    else {
      const entry = { kind: "group" as const, group: p.group, variants: [p] };
      groups.set(p.group.public_id, entry);
      out.push(entry);
    }
  }
  return options.collapseSingle
    ? out
    : out.map((e) =>
        e.kind === "group" && e.variants.length === 1
          ? { kind: "product", product: e.variants[0] }
          : e,
      );
}

/** Sort variants in the group's option/value order (as the server's detail does). */
export function sortVariants<T extends { variant_values?: VariantValues | null }>(
  list: T[],
  options: VariantOption[],
): T[] {
  const position = (v: T) =>
    options.map((o) => {
      const value = valueOf(v.variant_values, o.name);
      const i = value === undefined ? -1 : o.values.findIndex((x) => lower(x) === lower(value));
      return i < 0 ? 999 : i;
    });
  return [...list].sort((a, b) => {
    const pa = position(a);
    const pb = position(b);
    for (let i = 0; i < pa.length; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
    return 0;
  });
}
