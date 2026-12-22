import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm, useWatch } from "react-hook-form";
import { Link } from "react-router-dom";
import { ArrowUpRight, Printer, ReceiptText } from "lucide-react";
import { api, ApiError, json, useClient } from "../lib/api";
import { useWorkspace } from "../App";
import type {
  PaperWidth,
  ReceiptHeader,
  ReceiptSettings,
  SaleDocument,
} from "../lib/operations";
import { printElement } from "../lib/printing";
import { networkFailure } from "../lib/sessionCache";
import { useReceiptBranding } from "../hooks/useReceiptBranding";
import { ErrorBox, Loading } from "./ui";
import { ProductImage } from "./ProductImage";
import { Receipt } from "./Receipt";
import { receiptLanguage, useI18n } from "../i18n/core";
import type { ReceiptLanguage } from "../i18n/core";

type Response = { receipt: ReceiptSettings; source: "saved" | "defaults" };
type Values = {
  show_logo: boolean;
  display_name: string;
  address: string;
  phone: string;
  email: string;
  show_tax_number: boolean;
  header_note: string;
  policy: string;
  footer_message: string;
  show_customer: boolean;
  default_paper: PaperWidth;
  language: ReceiptLanguage;
};
const blank: Values = {
  show_logo: true,
  display_name: "",
  address: "",
  phone: "",
  email: "",
  show_tax_number: true,
  header_note: "",
  policy: "",
  footer_message: "",
  show_customer: true,
  default_paper: "80",
  language: "en",
};
const toValues = (r: ReceiptSettings): Values => ({
  show_logo: r.show_logo,
  display_name: r.display_name ?? "",
  address: r.address ?? "",
  phone: r.phone ?? "",
  email: r.email ?? "",
  show_tax_number: r.show_tax_number,
  header_note: r.header_note ?? "",
  policy: r.policy ?? "",
  footer_message: r.footer_message ?? "",
  show_customer: r.show_customer,
  default_paper: r.default_paper,
  language: receiptLanguage(r.language),
});
const text = (v: string) => v.trim() || null;
const toBody = (v: Values) => ({
  show_logo: v.show_logo,
  display_name: text(v.display_name),
  address: text(v.address),
  phone: text(v.phone),
  email: text(v.email),
  show_tax_number: v.show_tax_number,
  header_note: text(v.header_note),
  policy: text(v.policy),
  footer_message: text(v.footer_message),
  show_customer: v.show_customer,
  default_paper: v.default_paper,
  language: receiptLanguage(v.language),
});
const paperLabels: Record<PaperWidth, string> = {
  "58": "58mm thermal",
  "80": "80mm thermal",
  a4: "A4 invoice",
};
function fieldError(error: unknown, field: keyof Values) {
  const message =
    error instanceof ApiError ? error.errors[field]?.join(" ") : undefined;
  return message ? (
    <small className="field-error" id={`receipt-${field}-error`}>
      {message}
    </small>
  ) : null;
}
/** A realistic sale so the preview looks like what the counter will print. */
function sampleSale(
  header: ReceiptHeader,
  business: { name: string; currency: string; branch: string },
  cashier: string,
): SaleDocument {
  const line = (name: string, quantity: string, unit: string, total: string) => ({
    name,
    sku: "",
    quantity,
    unit_price: unit,
    total,
    tax: "0.00",
    line_discount: "0.00",
    cart_discount: "0.00",
  });
  return {
    public_id: "receipt-preview",
    receipt_number: "TEST RECEIPT · NOT A SALE",
    business_name: business.name,
    branch_name: business.branch,
    currency: business.currency,
    finalized_at: new Date().toISOString(),
    subtotal: "49198.00",
    line_discount: "0.00",
    cart_discount: "198.00",
    tax_total: "0.00",
    total: "49000.00",
    change_due: "1000.00",
    amount_tendered: "50000.00",
    channel: "online",
    receipt_header: header,
    cashier_name: cashier,
    customer: { name: "Ali Raza", phone: "03001234567" },
    lines: [
      line("Samsung Galaxy A15 (128GB)", "1.000", "42999.00", "42999.00"),
      line("Basmati rice 5kg", "2.000", "1850.00", "3700.00"),
      line("USB-C charger 25W", "1.000", "2499.00", "2499.00"),
    ],
    payments: [
      {
        method: "cash",
        amount: "50000.00",
        reference: null,
        verification: "cash_received",
      },
    ],
  };
}

export function ReceiptSettingsPanel({
  tax,
}: {
  /** Current tax profile, when this member may read it, for the preview's tax line. */
  tax?: { name: string; registration_number: string | null } | null;
}) {
  const { t } = useI18n();
  const { business, me } = useWorkspace();
  const tenant = business.tenant.public_id;
  const client = useQueryClient();
  const notify = useClient((s) => s.notify);
  const { setup } = useReceiptBranding();
  const previewRef = useRef<HTMLDivElement>(null);
  const [testPaper, setTestPaper] = useState<PaperWidth | null>(null);
  const [printError, setPrintError] = useState<unknown>();
  const form = useForm<Values>({ defaultValues: blank });
  const settings = useQuery({
    queryKey: ["receipt-settings", tenant],
    queryFn: () => api<Response>("settings/receipt"),
  });
  const stored = settings.data?.receipt;
  useEffect(() => {
    if (stored) form.reset(toValues(stored));
  }, [stored, form]);
  const save = useMutation({
    mutationFn: async (v: Values) => {
      try {
        return await api<Response>("settings/receipt", json("PUT", toBody(v)));
      } catch (e) {
        if (networkFailure(e))
          throw new Error(
            "Could not reach the server, so receipt settings were not saved. Check the connection and try again.",
          );
        throw e;
      }
    },
    onSuccess: (data) => {
      client.setQueryData(["receipt-settings", tenant], data);
      void client.invalidateQueries({ queryKey: ["operations-bootstrap"] });
      notify(
        "Receipt settings saved. New sales use them; receipts already issued keep the header they were printed with.",
      );
    },
  });
  const v = useWatch({ control: form.control }) as Values;
  const paper = testPaper ?? v.default_paper ?? "80";
  const branch = business.branches[0];
  const sale = useMemo(() => {
    // Tax line exactly as the server resolves it: "<tax name> No: <registration number>".
    const taxNumber = v.show_tax_number
      ? tax
        ? tax.registration_number?.trim() || null
        : (setup?.receipt?.tax_number ?? null)
      : null;
    const header: ReceiptHeader = {
      display_name: v.display_name?.trim() || business.tenant.name,
      address: text(v.address ?? ""),
      phone: text(v.phone ?? ""),
      email: text(v.email ?? ""),
      tax_label: tax
        ? tax.name.trim()
          ? `${tax.name.trim()} No`
          : "Tax No"
        : (setup?.receipt?.tax_label ?? "Tax No"),
      tax_number: taxNumber,
      header_note: text(v.header_note ?? ""),
      policy: text(v.policy ?? ""),
      footer_message: text(v.footer_message ?? ""),
      show_logo: !!v.show_logo,
      show_customer: !!v.show_customer,
      language: receiptLanguage(v.language),
    };
    return sampleSale(
      header,
      {
        name: business.tenant.name,
        currency: business.tenant.currency,
        branch: branch?.name ?? "Main branch",
      },
      me.user.name,
    );
  }, [v, tax, setup?.receipt, business.tenant, branch?.name, me.user.name]);
  const canEditLogo = business.permissions.includes("onboarding.manage");
  const disabled = save.isPending || !me.user.email_verified_at;
  const err = save.error;
  const described = (field: keyof Values) =>
    err instanceof ApiError && err.errors[field]
      ? { "aria-invalid": true, "aria-describedby": `receipt-${field}-error` }
      : {};
  return (
    <section className="panel settings-wide" aria-labelledby="receipt-settings-title">
      <div className="settings-heading">
        <span className="module-icon">
          <ReceiptText size={22} />
        </span>
        <div>
          <h2 id="receipt-settings-title">Receipt</h2>
          <p className="muted">
            What customers see on printed sale, return and payment receipts.
          </p>
        </div>
      </div>
      {!stored && settings.isPending ? (
        <Loading message="Loading receipt settings…" />
      ) : !stored ? (
        <ErrorBox error={settings.error} />
      ) : (
        <div className="receipt-settings">
          <form
            className="receipt-settings-form"
            onSubmit={form.handleSubmit((values) => save.mutate(values))}
          >
            <fieldset className="receipt-fieldset">
              <legend>Logo</legend>
              <div className="receipt-logo-state">
                {business.logo ? (
                  <ProductImage image={business.logo} name="Business logo" />
                ) : null}
                <div>
                  <p>
                    {business.logo
                      ? "Your business logo prints small and in grayscale at the top."
                      : "No logo uploaded yet."}{" "}
                    Receipts always use the current logo.
                  </p>
                  {canEditLogo ? (
                    <Link to="/onboarding" className="text-button">
                      {business.logo ? "Change logo" : "Add a logo"} in Business
                      setup
                      <ArrowUpRight size={14} className="flip-rtl" />
                    </Link>
                  ) : (
                    <small className="muted">
                      Ask your business owner to change the logo in Business
                      setup.
                    </small>
                  )}
                </div>
              </div>
              <label className="check-label">
                <input type="checkbox" {...form.register("show_logo")} />
                Print logo on receipts
              </label>
            </fieldset>
            <fieldset className="receipt-fieldset">
              <legend>Header</legend>
              <div className="form-grid">
                <label className="span-two">
                  Name on receipt <small className="muted">Optional</small>
                  <input
                    dir="auto"
                    maxLength={80}
                    placeholder={business.tenant.name}
                    {...described("display_name")}
                    {...form.register("display_name")}
                  />
                  {fieldError(err, "display_name")}
                </label>
                <label className="span-two">
                  Header note <small className="muted">Optional</small>
                  <input
                    dir="auto"
                    maxLength={200}
                    placeholder="e.g. Wholesale & retail · Open 9am–10pm"
                    {...described("header_note")}
                    {...form.register("header_note")}
                  />
                  {fieldError(err, "header_note")}
                </label>
                <label className="span-two">
                  Address
                  <textarea
                    dir="auto"
                    rows={2}
                    maxLength={255}
                    {...described("address")}
                    {...form.register("address")}
                  />
                  <small className="muted receipt-field-hint">
                    A branch with its own address prints that instead.
                  </small>
                  {fieldError(err, "address")}
                </label>
                <label>
                  Phone
                  <input
                    dir="auto"
                    type="tel"
                    inputMode="tel"
                    maxLength={40}
                    {...described("phone")}
                    {...form.register("phone")}
                  />
                  <small className="muted receipt-field-hint">
                    {t("branchSettings.phoneReceiptHint")}
                  </small>
                  {fieldError(err, "phone")}
                </label>
                <label>
                  Email <small className="muted">Optional</small>
                  <input
                    type="email"
                    maxLength={120}
                    {...described("email")}
                    {...form.register("email")}
                  />
                  {fieldError(err, "email")}
                </label>
              </div>
              <label className="check-label">
                <input type="checkbox" {...form.register("show_tax_number")} />
                Print tax registration number
              </label>
              {v.show_tax_number && tax && !tax.registration_number?.trim() && (
                <p className="muted receipt-hint">
                  No registration number is saved in Tax defaults, so no tax line
                  prints.
                </p>
              )}
            </fieldset>
            <fieldset className="receipt-fieldset">
              <legend>Footer</legend>
              <label>
                Return / exchange / warranty policy{" "}
                <small className="muted">Optional</small>
                <textarea
                  dir="auto"
                  rows={3}
                  maxLength={600}
                  placeholder="e.g. Exchange within 7 days with receipt. No refund on opened electronics."
                  {...described("policy")}
                  {...form.register("policy")}
                />
                {fieldError(err, "policy")}
              </label>
              <label>
                Thank-you message <small className="muted">Optional</small>
                <textarea
                  dir="auto"
                  rows={2}
                  maxLength={300}
                  {...described("footer_message")}
                  {...form.register("footer_message")}
                />
                {fieldError(err, "footer_message")}
              </label>
              <label className="check-label">
                <input type="checkbox" {...form.register("show_customer")} />
                Print customer name on sale receipts
              </label>
              <p className="muted receipt-hint">
                Khata (credit) sales and payment receipts always show the
                customer.
              </p>
            </fieldset>
            <label>
              {t("receiptSettings.language")}
              <select
                {...described("language")}
                {...form.register("language")}
              >
                <option value="en" lang="en">
                  {t("receiptSettings.languageEnglish")}
                </option>
                <option value="ur" lang="ur">
                  {t("receiptSettings.languageUrdu")}
                </option>
                <option value="both">{t("receiptSettings.languageBoth")}</option>
              </select>
              <small className="muted receipt-field-hint">
                {t("receiptSettings.languageHint")}
              </small>
              {fieldError(err, "language")}
            </label>
            <label>
              Default receipt paper
              <select {...form.register("default_paper")}>
                {(Object.keys(paperLabels) as PaperWidth[]).map((p) => (
                  <option key={p} value={p}>
                    {paperLabels[p]}
                  </option>
                ))}
              </select>
              <small className="muted receipt-field-hint">
                Used on devices where the cashier has not picked a paper size.
              </small>
              {fieldError(err, "default_paper")}
            </label>
            <ErrorBox error={err} />
            <div className="receipt-settings-actions">
              <button className="button" disabled={disabled}>
                {save.isPending ? "Saving…" : "Save receipt settings"}
              </button>
              {form.formState.isDirty && !save.isPending && (
                <span className="muted">Unsaved changes</span>
              )}
            </div>
            {!me.user.email_verified_at && (
              <p className="muted">
                Verify your email before changing receipt settings.
              </p>
            )}
            <p className="muted">
              Receipts already issued keep the header they were printed with.
            </p>
          </form>
          <aside className="receipt-preview" aria-label="Receipt preview">
            <div className="receipt-preview-bar">
              <strong>Live preview</strong>
              <label className="receipt-preview-paper">
                <span className="sr-only">Test print paper size</span>
                <select
                  value={paper}
                  onChange={(e) => setTestPaper(e.target.value as PaperWidth)}
                >
                  {(Object.keys(paperLabels) as PaperWidth[]).map((p) => (
                    <option key={p} value={p}>
                      {paperLabels[p]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <ErrorBox error={printError} />
            <div className="receipt-preview-paper-sheet" data-paper={paper}>
              <Receipt ref={previewRef} sale={sale} />
            </div>
            <button
              type="button"
              className="button secondary full"
              onClick={() => {
                setPrintError(undefined);
                try {
                  printElement(previewRef.current, paper);
                } catch (e) {
                  setPrintError(e);
                }
              }}
            >
              <Printer size={16} />
              Print test receipt
            </button>
          </aside>
        </div>
      )}
    </section>
  );
}
