import { useId, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useClient } from "../lib/api";
import type { SerialTracking } from "../lib/operations";
import {
  availableSerials,
  cleanSerial,
  receiptDate,
  serialIssues,
  splitSerials,
} from "../lib/serials";
import type { AvailableSerial } from "../lib/serials";
import { useI18n } from "../i18n/core";
import { ErrorBox, Loading } from "./ui";

/**
 * Stock coming IN: scan one IMEI / serial per Enter, or paste a list. Entries are kept
 * normalized; bad formats (IMEI length / check digit) and duplicates are highlighted.
 */
export function SerialEntry({
  mode,
  value,
  onChange,
  expected,
  label,
  disabled = false,
}: {
  mode: SerialTracking | undefined;
  value: string[];
  onChange: (next: string[]) => void;
  /** Units the line needs; shows "n of expected". Omit when the count IS the quantity. */
  expected?: number;
  label?: string;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const [draft, setDraft] = useState("");
  const issues = useMemo(() => serialIssues(t, mode, value), [t, mode, value]);
  const append = (text: string) => {
    const entries = splitSerials(text).map((raw) => cleanSerial(mode, raw) || raw);
    if (!entries.length) return;
    onChange([...value, ...entries]);
    setDraft("");
  };
  const done = expected !== undefined && value.length === expected && !issues.size;
  return (
    <div className="serial-entry">
      <div className="serial-entry-head">
        <label htmlFor={id}>
          {label ??
            (mode === "imei"
              ? t("serial.entryLabelImei")
              : t("serial.entryLabelSerial"))}
        </label>
        <span
          className={`serial-count ${done ? "done" : expected !== undefined && value.length > expected ? "over" : ""}`}
          role="status"
          aria-live="polite"
        >
          {expected !== undefined
            ? t("serial.countOf", { count: value.length, total: expected })
            : t("serial.count", { count: value.length })}
        </span>
      </div>
      <div className="serial-entry-input">
        <input
          id={id}
          dir="ltr"
          autoComplete="off"
          enterKeyHint="next"
          inputMode={mode === "imei" ? "numeric" : "text"}
          placeholder={t("serial.scanPlaceholder")}
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onPaste={(e) => {
            const text = e.clipboardData.getData("text");
            if (!/[\r\n\t,;]/.test(text)) return;
            e.preventDefault();
            append(draft + text);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            // Never submit the surrounding form from the scan box.
            e.preventDefault();
            append(draft);
          }}
        />
        <button
          type="button"
          className="button secondary"
          disabled={disabled || !draft.trim()}
          onClick={() => append(draft)}
        >
          {t("serial.add")}
        </button>
      </div>
      <small className="muted">{t("serial.entryHint")}</small>
      {!!value.length && (
        <ul className="serial-chips">
          {value.map((s, i) => (
            <li
              key={`${s}-${i}`}
              className={`serial-chip ${issues.has(i) ? "invalid" : ""}`}
              title={issues.get(i)}
            >
              <bdi dir="ltr">{s}</bdi>
              <button
                type="button"
                aria-label={t("serial.remove", { value: s })}
                disabled={disabled}
                onClick={() => onChange(value.filter((_, j) => j !== i))}
              >
                <X size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!!issues.size && (
        <ul className="serial-issues" role="alert">
          {[...issues.values()].slice(0, 5).map((m, i) => (
            <li key={i}>{m}</li>
          ))}
          {issues.size > 5 && <li>…</li>}
        </ul>
      )}
      {value.length > 1 && !disabled && (
        <button type="button" className="text-button" onClick={() => onChange([])}>
          {t("serial.clearAll")}
        </button>
      )}
    </div>
  );
}

/**
 * Stock going OUT: tick units that are in stock in a warehouse (cashier sale, write-off).
 * The filter box doubles as a scan box — Enter selects the unit with that exact number.
 */
export function SerialChooser({
  warehouse,
  product,
  value,
  onChange,
  online = true,
}: {
  warehouse: string;
  product: { public_id: string; name: string; serial_tracking?: SerialTracking };
  value: string[];
  onChange: (next: string[]) => void;
  online?: boolean;
}) {
  const { t } = useI18n();
  const tenant = useClient((s) => s.tenant);
  const [filter, setFilter] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  // Units found by an exact scan beyond the first 200 listed.
  const [extra, setExtra] = useState<AvailableSerial[]>([]);
  const list = useQuery({
    queryKey: ["serials-available", tenant, warehouse, product.public_id],
    queryFn: ({ signal }) =>
      availableSerials({ warehouse, product: product.public_id }, signal),
    enabled: online && !!warehouse,
    staleTime: 0,
    gcTime: 0,
  });
  const rows = useMemo(() => {
    const all = [...(list.data ?? [])];
    for (const e of extra)
      if (!all.some((r) => r.serial === e.serial)) all.push(e);
    return all;
  }, [list.data, extra]);
  const term = cleanSerial(product.serial_tracking, filter);
  const shown = term
    ? rows.filter((r) => r.serial.includes(term) || r.serial.includes(filter.trim().toUpperCase()))
    : rows;
  const missing = value.filter((s) => !rows.some((r) => r.serial === s));
  const toggle = (serial: string, on: boolean) =>
    onChange(on ? [...value.filter((s) => s !== serial), serial] : value.filter((s) => s !== serial));
  async function pick() {
    const code = cleanSerial(product.serial_tracking, filter);
    if (!code) return;
    setNotice("");
    setError(undefined);
    if (value.includes(code)) {
      setNotice(t("serial.alreadyChosen", { value: code }));
      setFilter("");
      return;
    }
    let row = rows.find((r) => r.serial === code);
    if (!row && (list.data?.length ?? 0) >= 200) {
      setBusy(true);
      try {
        const found = await availableSerials({
          warehouse,
          product: product.public_id,
          q: code,
        });
        row = found.find((r) => r.serial === code);
        if (row) setExtra((x) => [...x, row!]);
      } catch (e) {
        setError(e);
        return;
      } finally {
        setBusy(false);
      }
    }
    if (!row) {
      setNotice(t("serial.noMatch", { value: code }));
      return;
    }
    toggle(row.serial, true);
    setFilter("");
  }
  if (!online)
    return (
      <div className="alert warn compact" role="status">
        {t("serial.needsInternet")}
      </div>
    );
  return (
    <div className="serial-chooser">
      <label>
        {t("serial.filter")}
        <input
          dir="ltr"
          autoFocus
          autoComplete="off"
          enterKeyHint="done"
          placeholder={t("serial.scanPlaceholder")}
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setNotice("");
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            if (!busy) pick();
          }}
        />
      </label>
      {notice && (
        <div className="alert warn compact" role="status">
          {notice}
        </div>
      )}
      <ErrorBox error={error ?? list.error} />
      <div className="row between serial-chooser-head">
        <strong>{t("serial.inStockList")}</strong>
        <span className="serial-count" role="status" aria-live="polite">
          {t("serial.selected", { count: value.length })}
        </span>
      </div>
      {!!missing.length && (
        <ul className="serial-chips">
          {missing.map((s) => (
            <li key={s} className="serial-chip invalid" title={t("serial.notInList")}>
              <bdi dir="ltr">{s}</bdi>
              <button
                type="button"
                aria-label={t("serial.remove", { value: s })}
                onClick={() => toggle(s, false)}
              >
                <X size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {list.isPending ? (
        <Loading />
      ) : !rows.length ? (
        <p className="muted">{t("serial.noneInStock")}</p>
      ) : (
        <ul className="serial-list">
          {shown.map((r) => (
            <li key={r.public_id}>
              <label className="check-label serial-option">
                <input
                  type="checkbox"
                  checked={value.includes(r.serial)}
                  onChange={(e) => toggle(r.serial, e.target.checked)}
                />
                <bdi dir="ltr" className="serial-text">
                  {r.serial}
                </bdi>
                {r.received_at && (
                  <small className="muted">
                    {t("serial.receivedOn", { date: receiptDate(r.received_at) })}
                  </small>
                )}
              </label>
            </li>
          ))}
        </ul>
      )}
      {(list.data?.length ?? 0) >= 200 && (
        <small className="muted">{t("serial.showingFirst", { count: 200 })}</small>
      )}
    </div>
  );
}
