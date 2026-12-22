import { useState } from "react";
import { Pencil, ShieldCheck, X } from "lucide-react";
import { isSerialized } from "../lib/operations";
import type { CartLine, Product } from "../lib/operations";
import { useI18n } from "../i18n/core";
import { Modal } from "./ui";
import { SerialChooser } from "./SerialInput";

/**
 * Cashier: "Select serial / IMEI" for one serialized product. The selection replaces the
 * cart line's serials (quantity = number of serials); an empty selection removes the line.
 */
export function SerialPicker({
  product,
  warehouse,
  online,
  initial,
  onConfirm,
  onClose,
}: {
  /** Open while set. */
  product: Product | null;
  warehouse: string;
  online: boolean;
  /** Serials already on the cart line for this product. */
  initial: string[];
  onConfirm: (product: Product, serials: string[]) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <Modal
      open={!!product}
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
      title={t("pos.serialTitle")}
      description={product ? t("pos.serialDesc", { name: product.name }) : ""}
    >
      {product && (
        <PickerBody
          key={product.public_id}
          product={product}
          warehouse={warehouse}
          online={online}
          initial={initial}
          onConfirm={onConfirm}
        />
      )}
    </Modal>
  );
}

function PickerBody({
  product,
  warehouse,
  online,
  initial,
  onConfirm,
}: {
  product: Product;
  warehouse: string;
  online: boolean;
  initial: string[];
  onConfirm: (product: Product, serials: string[]) => void;
}) {
  const { t } = useI18n();
  const [selected, setSelected] = useState(initial);
  const editing = initial.length > 0;
  return (
    <form
      className="serial-picker"
      onSubmit={(e) => {
        e.preventDefault();
        if (selected.length || editing) onConfirm(product, selected);
      }}
    >
      {(!!product.warranty_months || !!product.warranty_note) && (
        <p className="serial-warranty">
          <ShieldCheck size={15} />
          {product.warranty_months
            ? t("pos.warrantyMonths", { months: product.warranty_months })
            : t("pos.warrantyNote", { note: product.warranty_note ?? "" })}
          {!!product.warranty_months && product.warranty_note && (
            <span dir="auto"> · {product.warranty_note}</span>
          )}
        </p>
      )}
      <SerialChooser
        warehouse={warehouse}
        product={product}
        value={selected}
        onChange={setSelected}
        online={online}
      />
      <button
        className="button full mt"
        disabled={!online || (!selected.length && !editing)}
      >
        {!selected.length && editing
          ? t("pos.serialRemoveLine")
          : editing
            ? t("pos.serialUpdate", { count: selected.length })
            : t("pos.serialConfirm", { count: selected.length })}
      </button>
    </form>
  );
}

/** Under a cart line: its IMEI / serial chips (removable) and the warranty it carries. */
export function CartLineSerials({
  line,
  onRemove,
  onEdit,
}: {
  line: CartLine;
  onRemove: (serial: string) => void;
  onEdit: () => void;
}) {
  const { t } = useI18n();
  const p = line.product;
  const serialized = isSerialized(p);
  if (!serialized && !p.warranty_months && !p.warranty_note) return null;
  return (
    <div className="cart-line-serials">
      {serialized && (
        <div className="serial-chips-row">
          <ul className="serial-chips">
            {(line.serials ?? []).map((s) => (
              <li key={s} className="serial-chip">
                <bdi dir="ltr">{s}</bdi>
                <button
                  type="button"
                  aria-label={t("serial.remove", { value: s })}
                  onClick={() => onRemove(s)}
                >
                  <X size={12} />
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="icon-button"
            aria-label={t("pos.serialEdit", { name: p.name })}
            onClick={onEdit}
          >
            <Pencil size={14} />
          </button>
        </div>
      )}
      {(!!p.warranty_months || !!p.warranty_note) && (
        <small className="serial-warranty">
          <ShieldCheck size={13} />
          {p.warranty_months
            ? t("pos.warrantyMonths", { months: p.warranty_months })
            : t("pos.warrantyNote", { note: p.warranty_note ?? "" })}
        </small>
      )}
    </div>
  );
}
