import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Layers } from "lucide-react";
import { ApiError } from "../lib/api";
import { isSerialized, ops, query } from "../lib/operations";
import type { Page, Product, ProductGroupSummary } from "../lib/operations";
import { cachedGroupVariants } from "../lib/posStorage";
import { linePrice, scaled } from "../lib/decimal";
import { sortVariants, valueOf, variantLabel } from "../lib/variants";
import { useI18n } from "../i18n/core";
import { ErrorBox, Loading, Modal } from "./ui";

/** The group whose picker is open, with the variants already on screen (shown at once). */
export type VariantChoice = { group: ProductGroupSummary; seed: Product[] };

/**
 * Cashier: "Choose a variant" for a product group (model / colour / storage). Option chips
 * narrow the list; ↑ ↓ move, Enter adds the highlighted variant. Picking returns an ordinary
 * product row, so serial pickers, expiry warnings and stock rules work unchanged.
 */
export function VariantPicker({
  choice,
  tenant,
  user,
  branch,
  warehouse,
  online,
  tier,
  currency,
  onPick,
  onClose,
}: {
  /** Open while set. */
  choice: VariantChoice | null;
  tenant: string;
  user: string;
  branch: string;
  warehouse: string;
  online: boolean;
  /** Customer price tier (wholesale customers see wholesale prices). */
  tier?: string;
  currency: string;
  onPick: (product: Product) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <Modal
      open={!!choice}
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
      // The cashier puts focus back on the scan box (or the serial picker that opens
      // next), not on the group card that opened this dialog.
      onCloseAutoFocus={(e) => e.preventDefault()}
      // Start on the highlighted variant (not the close button) so Enter adds it straight away.
      onOpenAutoFocus={(e) => {
        const row = (e.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>(
          ".variant-row[tabindex='0']",
        );
        if (row) {
          e.preventDefault();
          row.focus();
        }
      }}
      title={t("variants.pickTitle")}
      description={
        choice ? t("variants.pickDesc", { name: choice.group.name }) : ""
      }
    >
      {choice && (
        <PickerBody
          key={choice.group.public_id}
          choice={choice}
          tenant={tenant}
          user={user}
          branch={branch}
          warehouse={warehouse}
          online={online}
          tier={tier}
          currency={currency}
          onPick={onPick}
        />
      )}
    </Modal>
  );
}

function PickerBody({
  choice,
  tenant,
  user,
  branch,
  warehouse,
  online,
  tier,
  currency,
  onPick,
}: {
  choice: VariantChoice;
  tenant: string;
  user: string;
  branch: string;
  warehouse: string;
  online: boolean;
  tier?: string;
  currency: string;
  onPick: (product: Product) => void;
}) {
  const { t } = useI18n();
  const group = choice.group;
  const variants = useQuery({
    // Under "pos-products" so every catalog/stock refresh (sales, counts, edits) refreshes it.
    queryKey: [
      "pos-products",
      "variants",
      tenant,
      branch,
      warehouse,
      group.public_id,
      online,
    ],
    queryFn: async () => {
      const cached = () =>
        cachedGroupVariants(tenant, user, branch, warehouse, group.public_id);
      if (!online) return { rows: await cached(), offline: true };
      try {
        const page = await ops<Page<Product>>(
          "products?" +
            query({
              branch,
              warehouse,
              group: group.public_id,
              per_page: 100,
            }),
        );
        return { rows: page.data, offline: false };
      } catch (e) {
        if (e instanceof ApiError) throw e;
        return { rows: await cached(), offline: true };
      }
    },
    networkMode: "always",
    retry: false,
    staleTime: 15_000,
  });
  const all = useMemo(
    () =>
      sortVariants(
        (variants.data?.rows ?? choice.seed).filter((p) => p.active),
        group.options,
      ),
    [variants.data, choice.seed, group.options],
  );
  const [picked, setPicked] = useState<Record<string, string>>({});
  const matches = (p: Product, skip?: string) =>
    Object.entries(picked).every(
      ([option, value]) =>
        option === skip || valueOf(p.variant_values, option) === value,
    );
  const shown = all.filter((p) => matches(p));
  const [cursor, setCursor] = useState(0);
  const active = Math.min(cursor, Math.max(shown.length - 1, 0));
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const focusedOnce = useRef(false);
  // Focus the first variant once the list is there, so Enter adds it straight away.
  useEffect(() => {
    if (focusedOnce.current || !shown.length) return;
    focusedOnce.current = true;
    const id = window.setTimeout(() => rows.current[0]?.focus(), 0);
    return () => window.clearTimeout(id);
  }, [shown.length]);
  const move = (to: number) => {
    if (!shown.length) return;
    const next = (to + shown.length) % shown.length;
    setCursor(next);
    rows.current[next]?.focus();
    rows.current[next]?.scrollIntoView({ block: "nearest" });
  };
  const choose = (option: string, value: string) => {
    setPicked((current) => {
      const next = { ...current };
      if (next[option] === value) delete next[option];
      else next[option] = value;
      return next;
    });
    setCursor(0);
  };
  const chips = group.options.length > 1 || all.length > 6;
  const outOfStock = (p: Product) =>
    p.track_stock && scaled(p.stock_quantity || "0", 3) <= 0n;
  return (
    <div className="variant-picker">
      <ErrorBox error={variants.error} />
      {variants.data?.offline && (
        <p className="muted small-print">{t("variants.offlineCached")}</p>
      )}
      {chips &&
        group.options.map((option) => (
          <div
            key={option.name}
            className="variant-option"
            role="group"
            aria-label={option.name}
          >
            <span className="variant-option-name">
              <bdi>{option.name}</bdi>
            </span>
            <div className="variant-chips">
              {option.values.map((value) => {
                const selected = picked[option.name] === value;
                // Values no remaining variant has (with the other choices) look faded.
                const possible = all.some(
                  (p) =>
                    matches(p, option.name) &&
                    valueOf(p.variant_values, option.name) === value,
                );
                return (
                  <button
                    type="button"
                    key={value}
                    className={`variant-chip ${possible ? "" : "unavailable"}`}
                    aria-pressed={selected}
                    onClick={() => choose(option.name, value)}
                  >
                    <bdi>{value}</bdi>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      {chips && !!Object.keys(picked).length && (
        <button
          type="button"
          className="text-button"
          onClick={() => {
            setPicked({});
            setCursor(0);
          }}
        >
          {t("variants.clear")}
        </button>
      )}
      {variants.isPending && !all.length ? (
        <Loading />
      ) : !all.length ? (
        <p className="empty">{t("variants.none")}</p>
      ) : !shown.length ? (
        <p className="empty">{t("variants.noMatch")}</p>
      ) : (
        <>
          <small className="muted">{t("variants.chooseHint")}</small>
          <ul
            className="variant-list"
            aria-label={group.name}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                move(active + 1);
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                move(active - 1);
              } else if (e.key === "Home") {
                e.preventDefault();
                move(0);
              } else if (e.key === "End") {
                e.preventDefault();
                move(shown.length - 1);
              }
            }}
          >
            {shown.map((p, i) => {
              const empty = outOfStock(p);
              return (
                <li key={p.public_id}>
                  <button
                    type="button"
                    ref={(el) => {
                      rows.current[i] = el;
                    }}
                    className={`variant-row ${i === active ? "active" : ""} ${empty ? "out" : ""}`}
                    tabIndex={i === active ? 0 : -1}
                    onFocus={() => setCursor(i)}
                    onClick={() => onPick(p)}
                  >
                    <span className="variant-row-main">
                      <strong>
                        <bdi>
                          {variantLabel(p.variant_values, group.options) ||
                            p.name}
                        </bdi>
                      </strong>
                      <small>
                        <bdi dir="ltr">{p.sku}</bdi>
                        {isSerialized(p) && (
                          <span
                            className={`serial-badge ${online ? "" : "offline"}`}
                          >
                            {!online
                              ? t("pos.serialNeedsInternet")
                              : p.serial_tracking === "imei"
                                ? t("serial.badgeImei")
                                : t("serial.badgeSerial")}
                          </span>
                        )}
                      </small>
                    </span>
                    <span className="variant-row-side">
                      <strong className="product-price">
                        <bdi>
                          {currency} {linePrice(p, tier)}
                        </bdi>
                      </strong>
                      <small className={empty ? "danger-text" : "muted"}>
                        {!p.track_stock
                          ? t("pos.nonStock")
                          : empty
                            ? t("variants.outOfStock")
                            : t("pos.inStock", {
                                quantity: p.stock_quantity.replace(/\.000$/, ""),
                                unit: p.unit,
                              })}
                      </small>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

/** Small "Variants" marker for group cards. */
export function VariantsBadge({ count }: { count: number }) {
  const { t } = useI18n();
  return (
    <span className="variant-badge">
      <Layers size={12} />
      {t("variants.count", { count })}
    </span>
  );
}
