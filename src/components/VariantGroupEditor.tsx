import { useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertCircle, Plus, X } from "lucide-react";
import { api, ApiError, json } from "../lib/api";
import { attemptKey, ops, query } from "../lib/operations";
import type { SerialTracking, VariantOption } from "../lib/operations";
import {
  MAX_OPTIONS,
  MAX_VARIANTS,
  cleanText,
  combinations,
  optionProblem,
  valueOf,
  valueProblem,
  variantKey,
  variantLabel,
} from "../lib/variants";
import type {
  ProductGroupDetail,
  VariantRequestRow,
  VariantValues,
} from "../lib/variants";
import { useI18n } from "../i18n/core";
import type { MessageKey } from "../i18n/core";
import { ErrorBox, Loading } from "./ui";

/** Per-combination inputs of the variant matrix. */
type RowDraft = {
  include: boolean;
  sku: string;
  selling_price: string;
  cost_price: string;
  barcode: string;
};
const blankRow = (include: boolean): RowDraft => ({
  include,
  sku: "",
  selling_price: "",
  cost_price: "",
  barcode: "",
});
const requestRow = (values: VariantValues, r: RowDraft): VariantRequestRow => ({
  values,
  sku: r.sku.trim() || null,
  selling_price: r.selling_price.trim() || null,
  cost_price: r.cost_price.trim() || null,
  barcode: r.barcode.trim() || null,
});

/**
 * 422s from the group endpoints name variant rows by index (`variants.3.sku`); show them
 * with the row's label so the owner knows which combination to fix.
 */
function GroupError({
  error,
  list,
  labels,
}: {
  error: unknown;
  list: "variants" | "add_variants";
  labels: string[];
}) {
  if (!error) return null;
  if (!(error instanceof ApiError) || !Object.keys(error.errors).length)
    return <ErrorBox error={error} />;
  const lines = Object.entries(error.errors).map(([field, messages]) => {
    const m = new RegExp(`^${list}\\.(\\d+)\\.`).exec(field);
    const label = m ? labels[Number(m[1])] : "";
    return `${label ? label + ": " : ""}${messages.join(" ")}`;
  });
  return (
    <div className="alert error" role="alert">
      <AlertCircle size={18} />
      <span>
        {lines.map((line, i) => (
          <span key={i} className="variant-error-line">
            {line}
          </span>
        ))}
      </span>
    </div>
  );
}

/** Option names and their value chips. `locked` options keep their name (existing groups). */
function OptionsEditor({
  options,
  onChange,
  lockedNames = 0,
  lockedValue,
  originalValues,
}: {
  options: VariantOption[];
  onChange: (options: VariantOption[]) => void;
  /** The first N options already exist: their names stay and they cannot be removed. */
  lockedNames?: number;
  /** A value that cannot be removed (an active variant uses it); returns why, or null. */
  lockedValue?: (option: string, value: string) => string | null;
  /** Values that existed before (new ones are highlighted). */
  originalValues?: (option: string) => string[];
}) {
  const { t } = useI18n();
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [problems, setProblems] = useState<Record<number, MessageKey | null>>(
    {},
  );
  const suggestions: MessageKey[] = [
    "variants.suggestColour",
    "variants.suggestStorage",
    "variants.suggestSize",
    "variants.suggestModel",
    "variants.suggestRam",
  ];
  const update = (i: number, next: Partial<VariantOption>) =>
    onChange(options.map((o, k) => (k === i ? { ...o, ...next } : o)));
  const addValue = (i: number) => {
    const raw = drafts[i] ?? "";
    // A pasted "Black, Blue, Red" adds every value.
    const parts = raw
      .split(",")
      .map(cleanText)
      .filter(Boolean);
    if (!parts.length) return;
    let values = options[i].values;
    for (const part of parts) {
      const problem = valueProblem(values, part);
      if (problem) {
        setProblems((p) => ({ ...p, [i]: problem }));
        if (values !== options[i].values) update(i, { values });
        return;
      }
      values = [...values, part];
    }
    update(i, { values });
    setDrafts((d) => ({ ...d, [i]: "" }));
    setProblems((p) => ({ ...p, [i]: null }));
  };
  const usedNames = options.map((o) => cleanText(o.name).toLocaleLowerCase());
  return (
    <div>
      {options.map((option, i) => {
        const locked = i < lockedNames;
        const before = originalValues?.(option.name) ?? [];
        const label = cleanText(option.name) || t("variants.optionName");
        return (
          <div className="variant-option-editor" key={i}>
            <div className="variant-option-head">
              <label>
                {t("variants.optionName")}
                <input
                  required
                  maxLength={40}
                  dir="auto"
                  value={option.name}
                  readOnly={locked}
                  list="variant-option-suggestions"
                  onChange={(e) => update(i, { name: e.target.value })}
                />
              </label>
              {!locked && options.length > 1 && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t("variants.removeOption", { name: label })}
                  onClick={() => onChange(options.filter((_, k) => k !== i))}
                >
                  <X size={16} />
                </button>
              )}
            </div>
            {!locked && !option.name.trim() && (
              <div className="variant-suggestions">
                {suggestions
                  .map((key) => t(key))
                  .filter((s) => !usedNames.includes(s.toLocaleLowerCase()))
                  .map((s) => (
                    <button
                      type="button"
                      key={s}
                      className="variant-chip"
                      onClick={() => update(i, { name: s })}
                    >
                      {s}
                    </button>
                  ))}
              </div>
            )}
            <div
              className="variant-value-entry"
              role="group"
              aria-label={t("variants.optionValues", { name: label })}
            >
              {option.values.map((value) => {
                const why = lockedValue?.(option.name, value) ?? null;
                const isNew =
                  !!originalValues && !before.some((b) => b === value);
                return (
                  <span
                    key={value}
                    className={`variant-value-chip ${why ? "locked" : ""} ${isNew ? "new" : ""}`}
                    title={why ?? undefined}
                  >
                    <bdi>{value}</bdi>
                    {!why && (
                      <button
                        type="button"
                        aria-label={t("variants.removeValue", { value })}
                        onClick={() =>
                          update(i, {
                            values: option.values.filter((v) => v !== value),
                          })
                        }
                      >
                        <X size={12} />
                      </button>
                    )}
                  </span>
                );
              })}
              <input
                aria-label={t("variants.optionValues", { name: label })}
                placeholder={t("variants.valuePlaceholder")}
                maxLength={200}
                dir="auto"
                value={drafts[i] ?? ""}
                onChange={(e) => {
                  setDrafts((d) => ({ ...d, [i]: e.target.value }));
                  setProblems((p) => ({ ...p, [i]: null }));
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === ",") {
                    e.preventDefault();
                    addValue(i);
                  } else if (
                    e.key === "Backspace" &&
                    !(drafts[i] ?? "") &&
                    option.values.length
                  ) {
                    const last = option.values[option.values.length - 1];
                    if (!lockedValue?.(option.name, last))
                      update(i, { values: option.values.slice(0, -1) });
                  }
                }}
                onBlur={() => addValue(i)}
              />
              <button
                type="button"
                className="button secondary"
                onClick={() => addValue(i)}
              >
                <Plus size={15} />
                {t("variants.addValue")}
              </button>
            </div>
            {problems[i] && (
              <p className="field-error" role="alert">
                {t(problems[i]!)}
              </p>
            )}
          </div>
        );
      })}
      <datalist id="variant-option-suggestions">
        {suggestions.map((key) => (
          <option key={key} value={t(key)} />
        ))}
      </datalist>
      {options.length < MAX_OPTIONS && (
        <button
          type="button"
          className="text-button"
          onClick={() => onChange([...options, { name: "", values: [] }])}
        >
          <Plus size={15} />
          {t("variants.addOption")}
        </button>
      )}
    </div>
  );
}

/** The combination table: tick boxes plus per-variant SKU, price, cost and barcode. */
function VariantMatrix({
  combos,
  options,
  rows,
  onRow,
  defaultInclude,
  showCost,
  pricePlaceholder,
  costPlaceholder,
  title,
}: {
  combos: VariantValues[];
  options: VariantOption[];
  rows: Record<string, RowDraft>;
  onRow: (key: string, row: RowDraft) => void;
  defaultInclude: boolean;
  showCost: boolean;
  pricePlaceholder: string;
  costPlaceholder: string;
  title: (count: number, total: number) => ReactNode;
}) {
  const { t } = useI18n();
  const rowOf = (key: string) => rows[key] ?? blankRow(defaultInclude);
  const included = combos.filter((c) => rowOf(variantKey(c)).include).length;
  return (
    <>
      <h3>{title(included, combos.length)}</h3>
      <p className="muted small-print">{t("variants.matrixHint")}</p>
      <div className="variant-matrix-actions">
        <button
          type="button"
          className="text-button"
          onClick={() =>
            combos.forEach((c) =>
              onRow(variantKey(c), { ...rowOf(variantKey(c)), include: true }),
            )
          }
        >
          {t("variants.selectAll")}
        </button>
        <button
          type="button"
          className="text-button"
          onClick={() =>
            combos.forEach((c) =>
              onRow(variantKey(c), { ...rowOf(variantKey(c)), include: false }),
            )
          }
        >
          {t("variants.selectNone")}
        </button>
      </div>
      <div className="variant-matrix">
        <table>
          <thead>
            <tr>
              <th>{t("variants.include")}</th>
              <th>{t("variants.variant")}</th>
              <th>{t("variants.sku")}</th>
              <th>{t("variants.price")}</th>
              {showCost && <th>{t("variants.cost")}</th>}
              <th>{t("variants.barcode")}</th>
            </tr>
          </thead>
          <tbody>
            {combos.map((values) => {
              const key = variantKey(values);
              const row = rowOf(key);
              const label = variantLabel(values, options);
              const set = (patch: Partial<RowDraft>) =>
                onRow(key, { ...row, ...patch });
              return (
                <tr key={key} className={row.include ? "" : "excluded"}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={t("variants.includeVariant", { name: label })}
                      checked={row.include}
                      onChange={(e) => set({ include: e.target.checked })}
                    />
                  </td>
                  <td>
                    <bdi>{label}</bdi>
                  </td>
                  <td>
                    <input
                      aria-label={`${t("variants.sku")} · ${label}`}
                      placeholder={t("variants.skuAuto")}
                      maxLength={80}
                      dir="ltr"
                      disabled={!row.include}
                      value={row.sku}
                      onChange={(e) => set({ sku: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      aria-label={`${t("variants.price")} · ${label}`}
                      inputMode="decimal"
                      dir="ltr"
                      placeholder={pricePlaceholder}
                      disabled={!row.include}
                      value={row.selling_price}
                      onChange={(e) => set({ selling_price: e.target.value })}
                    />
                  </td>
                  {showCost && (
                    <td>
                      <input
                        aria-label={`${t("variants.cost")} · ${label}`}
                        inputMode="decimal"
                        dir="ltr"
                        placeholder={costPlaceholder}
                        disabled={!row.include}
                        value={row.cost_price}
                        onChange={(e) => set({ cost_price: e.target.value })}
                      />
                    </td>
                  )}
                  <td>
                    <input
                      aria-label={`${t("variants.barcode")} · ${label}`}
                      maxLength={100}
                      dir="ltr"
                      disabled={!row.include}
                      value={row.barcode}
                      onChange={(e) => set({ barcode: e.target.value })}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function useCategories() {
  return useQuery({
    queryKey: ["categories"],
    queryFn: () => ops<{ public_id: string; name: string }[]>("categories"),
  });
}

/** Catalog: "New product with variants" (options, shared defaults, combination matrix). */
export function CreateVariantGroup({
  tenant,
  canCost,
  canTax,
  onSaved,
}: {
  tenant: string;
  canCost: boolean;
  canTax: boolean;
  onSaved: (group: ProductGroupDetail) => void;
}) {
  const { t } = useI18n();
  const categories = useCategories();
  const [name, setName] = useState("");
  const [brand, setBrand] = useState("");
  const [category, setCategory] = useState("");
  const [options, setOptions] = useState<VariantOption[]>([
    { name: "", values: [] },
  ]);
  const [d, setD] = useState({
    unit: "piece",
    cost_price: "",
    selling_price: "",
    wholesale_price: "",
    reorder_level: "0.000",
    serial_tracking: "none" as SerialTracking,
    warranty_months: "",
    warranty_note: "",
    track_expiry: false,
  });
  // Null until edited: the business tax profile (when readable) is the default.
  const [taxRate, setTaxRate] = useState<string | null>(null);
  const [taxInclusive, setTaxInclusive] = useState<boolean | null>(null);
  const set = (patch: Partial<typeof d>) => setD((v) => ({ ...v, ...patch }));
  const tax = useQuery({
    queryKey: ["tax-profile", tenant],
    queryFn: () =>
      api<{ tax_profile: { default_rate: string; tax_inclusive: boolean } }>(
        "settings/tax",
      ),
    enabled: canTax,
  });
  const rate = taxRate ?? tax.data?.tax_profile.default_rate ?? "0.0000";
  const inclusive =
    taxInclusive ?? tax.data?.tax_profile.tax_inclusive ?? false;
  const [rows, setRows] = useState<Record<string, RowDraft>>({});
  const combos = useMemo(
    () =>
      combinations(
        options.filter((o) => cleanText(o.name) && o.values.length),
      ),
    [options],
  );
  const included = combos.filter((c) => rows[variantKey(c)]?.include ?? true);
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const save = useMutation({
    mutationFn: async () => {
      if (!cleanText(name)) throw new Error(t("variants.errName"));
      const problem = optionProblem(options);
      if (problem) throw new Error(t(problem.key, problem.vars));
      if (!included.length) throw new Error(t("variants.errNoVariants"));
      if (included.length > MAX_VARIANTS)
        throw new Error(t("variants.errTooMany"));
      const months = d.warranty_months.trim();
      if (months && (!/^\d{1,3}$/.test(months) || Number(months) > 120))
        throw new Error(t("product.warrantyInvalid"));
      const body = {
        name: cleanText(name),
        brand: brand.trim() || null,
        category: category || null,
        options: options.map((o) => ({
          name: cleanText(o.name),
          values: o.values,
        })),
        defaults: {
          type: "standard",
          unit: d.unit.trim(),
          cost_price: d.cost_price.trim(),
          selling_price: d.selling_price.trim(),
          wholesale_price: d.wholesale_price.trim() || null,
          tax_rate: rate.trim(),
          tax_inclusive: inclusive,
          reorder_level: d.reorder_level.trim(),
          serial_tracking: d.serial_tracking,
          warranty_months: months ? Number(months) : null,
          warranty_note: d.warranty_note.trim() || null,
          track_expiry: d.track_expiry,
        },
        variants: included.map((values) =>
          requestRow(values, rows[variantKey(values)] ?? blankRow(true)),
        ),
      };
      return ops<ProductGroupDetail>(
        "product-groups",
        json("POST", { ...body, idempotency_key: attemptKey(attempt, body) }),
      );
    },
    onSuccess: onSaved,
  });
  return (
    <form
      className="variant-editor"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <GroupError
        error={save.error ?? categories.error}
        list="variants"
        labels={included.map((v) => variantLabel(v, options))}
      />
      <div className="form-grid">
        <label>
          {t("variants.groupName")}
          <input
            required
            maxLength={180}
            dir="auto"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <small className="muted">{t("variants.groupNameHint")}</small>
        </label>
        <label>
          {t("variants.brand")}
          <input
            maxLength={100}
            dir="auto"
            value={brand}
            onChange={(e) => setBrand(e.target.value)}
          />
        </label>
        <label>
          {t("variants.category")}
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">{t("variants.uncategorized")}</option>
            {categories.data?.map((c) => (
              <option key={c.public_id} value={c.public_id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <fieldset>
        <legend>{t("variants.options")}</legend>
        <p className="muted small-print">{t("variants.optionsHint")}</p>
        <OptionsEditor options={options} onChange={setOptions} />
      </fieldset>
      <fieldset>
        <legend>{t("variants.defaults")}</legend>
        <p className="muted small-print">{t("variants.defaultsHint")}</p>
        <div className="form-grid">
          <label>
            {t("variants.unit")}
            <input
              required
              maxLength={30}
              value={d.unit}
              onChange={(e) => set({ unit: e.target.value })}
            />
          </label>
          {canCost && (
            <label>
              {t("variants.costPrice")}
              <input
                required
                inputMode="decimal"
                dir="ltr"
                value={d.cost_price}
                onChange={(e) => set({ cost_price: e.target.value })}
              />
            </label>
          )}
          <label>
            {t("variants.sellingPrice")}
            <input
              required
              inputMode="decimal"
              dir="ltr"
              value={d.selling_price}
              onChange={(e) => set({ selling_price: e.target.value })}
            />
          </label>
          <label>
            {t("variants.wholesalePrice")}
            <input
              inputMode="decimal"
              dir="ltr"
              value={d.wholesale_price}
              onChange={(e) => set({ wholesale_price: e.target.value })}
            />
          </label>
          <label>
            {t("variants.taxRate")}
            <input
              required
              inputMode="decimal"
              dir="ltr"
              value={rate}
              onChange={(e) => {
                setTaxRate(e.target.value);
              }}
            />
          </label>
          <label>
            {t("variants.reorderLevel")}
            <input
              required
              inputMode="decimal"
              dir="ltr"
              value={d.reorder_level}
              onChange={(e) => set({ reorder_level: e.target.value })}
            />
          </label>
          <label>
            {t("product.serialTracking")}
            <select
              value={d.serial_tracking}
              onChange={(e) =>
                set({ serial_tracking: e.target.value as SerialTracking })
              }
            >
              <option value="none">{t("product.serialNone")}</option>
              <option value="serial">{t("product.serialSerial")}</option>
              <option value="imei">{t("product.serialImei")}</option>
            </select>
            <small className="muted">{t("product.serialHint")}</small>
          </label>
          <label>
            {t("product.warrantyMonths")}
            <input
              inputMode="numeric"
              maxLength={3}
              dir="ltr"
              value={d.warranty_months}
              onChange={(e) => set({ warranty_months: e.target.value })}
            />
          </label>
          <label>
            {t("product.warrantyNote")}
            <input
              maxLength={120}
              dir="auto"
              placeholder={t("product.warrantyNotePlaceholder")}
              value={d.warranty_note}
              onChange={(e) => set({ warranty_note: e.target.value })}
            />
          </label>
        </div>
        <div className="row">
          <label className="check-label">
            <input
              type="checkbox"
              checked={inclusive}
              onChange={(e) => {
                setTaxInclusive(e.target.checked);
              }}
            />
            {t("variants.taxInclusive")}
          </label>
          <label className="check-label">
            <input
              type="checkbox"
              checked={d.track_expiry}
              onChange={(e) => set({ track_expiry: e.target.checked })}
            />
            {t("product.trackExpiry")}
          </label>
        </div>
      </fieldset>
      {!!combos.length && (
        <VariantMatrix
          combos={combos}
          options={options}
          rows={rows}
          onRow={(key, row) => setRows((r) => ({ ...r, [key]: row }))}
          defaultInclude
          showCost={canCost}
          pricePlaceholder={d.selling_price}
          costPlaceholder={d.cost_price}
          title={(count, total) =>
            t("variants.combinations", { count, total })
          }
        />
      )}
      <button
        className="button full mt"
        disabled={save.isPending || !included.length}
      >
        {t("variants.save", { count: included.length })}
      </button>
    </form>
  );
}

/** Catalog: rename a product group, add values / variants, archive variants. */
export function ManageVariantGroup({
  id,
  warehouse,
  currency,
  canCreate,
  canCost,
  onSaved,
  onEditProduct,
}: {
  id: string;
  warehouse: string;
  currency: string;
  canCreate: boolean;
  canCost: boolean;
  onSaved: (group: ProductGroupDetail) => void;
  onEditProduct: (product: string) => void;
}) {
  const detail = useQuery({
    queryKey: ["product-group", id, warehouse],
    queryFn: () =>
      ops<ProductGroupDetail>(
        `product-groups/${id}?` + query({ warehouse }),
      ),
    // The form is seeded from this; never refetch under unsaved input.
    staleTime: Infinity,
    gcTime: 0,
  });
  if (detail.isPending) return <Loading />;
  if (!detail.data) return <ErrorBox error={detail.error} />;
  return (
    <ManageForm
      key={detail.data.version}
      group={detail.data}
      currency={currency}
      canCreate={canCreate}
      canCost={canCost}
      onSaved={onSaved}
      onEditProduct={onEditProduct}
      onReload={() => detail.refetch()}
    />
  );
}

function ManageForm({
  group,
  currency,
  canCreate,
  canCost,
  onSaved,
  onEditProduct,
  onReload,
}: {
  group: ProductGroupDetail;
  currency: string;
  canCreate: boolean;
  canCost: boolean;
  onSaved: (group: ProductGroupDetail) => void;
  onEditProduct: (product: string) => void;
  onReload: () => void;
}) {
  const { t } = useI18n();
  const categories = useCategories();
  const [name, setName] = useState(group.name);
  const [brand, setBrand] = useState(group.brand ?? "");
  const [category, setCategory] = useState(group.category ?? "");
  const [options, setOptions] = useState<VariantOption[]>(() =>
    group.options.map((o) => ({ name: o.name, values: [...o.values] })),
  );
  const [archive, setArchive] = useState<string[]>([]);
  const [rows, setRows] = useState<Record<string, RowDraft>>({});
  const usable = options.filter((o) => cleanText(o.name) && o.values.length);
  // Values each variant will have after saving (a new option gives them its first value).
  const projected = (values: VariantValues | null) => {
    const out: VariantValues = {};
    for (const o of usable)
      out[cleanText(o.name)] = valueOf(values, o.name) ?? o.values[0];
    return out;
  };
  const existing = new Set(
    group.variants.map((v) => variantKey(projected(v.variant_values))),
  );
  const missing = combinations(usable).filter(
    (c) => !existing.has(variantKey(c)),
  );
  const adding = missing.filter((c) => rows[variantKey(c)]?.include);
  const lockedValue = (option: string, value: string) => {
    const user = group.variants.find(
      (v) =>
        v.active &&
        !archive.includes(v.public_id) &&
        valueOf(v.variant_values, option)?.toLocaleLowerCase() ===
          value.toLocaleLowerCase(),
    );
    return user ? t("variants.valueInUse", { value }) : null;
  };
  const template = group.variants.find((v) => v.active) ?? group.variants[0];
  const save = useMutation({
    mutationFn: async () => {
      if (!cleanText(name)) throw new Error(t("variants.errName"));
      const problem = optionProblem(options);
      if (problem) throw new Error(t(problem.key, problem.vars));
      if (adding.length > MAX_VARIANTS) throw new Error(t("variants.errTooMany"));
      return ops<ProductGroupDetail>(
        `product-groups/${group.public_id}`,
        json("PUT", {
          name: cleanText(name),
          brand: brand.trim() || null,
          category: category || null,
          options: options.map((o) => ({
            name: cleanText(o.name),
            values: o.values,
          })),
          version: group.version,
          ...(adding.length
            ? {
                add_variants: adding.map((values) =>
                  requestRow(values, rows[variantKey(values)]),
                ),
              }
            : {}),
          ...(archive.length ? { archive_variants: archive } : {}),
        }),
      );
    },
    onSuccess: onSaved,
  });
  const conflict = save.error instanceof ApiError && save.error.status === 409;
  return (
    <form
      className="variant-editor"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <GroupError
        error={save.error ?? categories.error}
        list="add_variants"
        labels={adding.map((v) => variantLabel(v, usable))}
      />
      {conflict && (
        <button type="button" className="button secondary" onClick={onReload}>
          {t("variants.reload")}
        </button>
      )}
      <div className="form-grid">
        <label>
          {t("variants.groupName")}
          <input
            required
            maxLength={180}
            dir="auto"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {cleanText(name) !== group.name && (
            <small className="muted">{t("variants.renameHint")}</small>
          )}
        </label>
        <label>
          {t("variants.brand")}
          <input
            maxLength={100}
            dir="auto"
            value={brand}
            onChange={(e) => setBrand(e.target.value)}
          />
        </label>
        <label>
          {t("variants.category")}
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">{t("variants.uncategorized")}</option>
            {categories.data?.map((c) => (
              <option key={c.public_id} value={c.public_id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <fieldset>
        <legend>{t("variants.options")}</legend>
        <p className="muted small-print">
          {t("variants.optionsHint")} {t("variants.newOptionHint")}
        </p>
        <OptionsEditor
          options={options}
          onChange={setOptions}
          lockedNames={group.options.length}
          lockedValue={lockedValue}
          originalValues={(option) =>
            group.options.find(
              (o) => o.name.toLocaleLowerCase() === option.toLocaleLowerCase(),
            )?.values ?? []
          }
        />
      </fieldset>
      <h3>{t("variants.existing")}</h3>
      <p className="muted small-print">{t("variants.archiveHint")}</p>
      <div className="variant-matrix">
        <table>
          <thead>
            <tr>
              <th>{t("variants.variant")}</th>
              <th>{t("variants.sku")}</th>
              <th>{t("variants.price")}</th>
              <th>{t("variants.stock")}</th>
              <th>{t("variants.archive")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {group.variants.map((v) => {
              const label = variantLabel(v.variant_values, group.options) || v.name;
              return (
                <tr key={v.public_id} className={v.active ? "" : "archived"}>
                  <td>
                    <bdi>{label}</bdi>
                  </td>
                  <td className="mono">
                    <bdi dir="ltr">{v.sku}</bdi>
                  </td>
                  <td>
                    <bdi>
                      {currency} {v.selling_price}
                    </bdi>
                  </td>
                  <td>
                    {v.track_stock
                      ? (v.stock_quantity ?? "—").replace(/\.000$/, "")
                      : "—"}
                  </td>
                  <td>
                    {v.active ? (
                      <input
                        type="checkbox"
                        aria-label={t("variants.archiveVariant", {
                          name: label,
                        })}
                        checked={archive.includes(v.public_id)}
                        onChange={(e) =>
                          setArchive((list) =>
                            e.target.checked
                              ? [...list, v.public_id]
                              : list.filter((x) => x !== v.public_id),
                          )
                        }
                      />
                    ) : (
                      t("variants.archived")
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => onEditProduct(v.public_id)}
                    >
                      {t("variants.edit")}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {canCreate &&
        (missing.length ? (
          <VariantMatrix
            combos={missing}
            options={usable}
            rows={rows}
            onRow={(key, row) => setRows((r) => ({ ...r, [key]: row }))}
            defaultInclude={false}
            showCost={canCost}
            pricePlaceholder={template?.selling_price ?? ""}
            costPlaceholder={template?.cost_price ?? ""}
            title={(count, total) =>
              `${t("variants.missing")} · ${t("variants.combinations", { count, total })}`
            }
          />
        ) : (
          <p className="variant-note mt">{t("variants.missingNone")}</p>
        ))}
      <button className="button full mt" disabled={save.isPending}>
        {t("variants.saveChanges")}
      </button>
    </form>
  );
}
