import { test, expect } from "@playwright/test";
import type { Page, Route } from "@playwright/test";

// Urdu interface against a fully mocked API: no backend data is read or written.
// All ids, names and the e-mail below are fictional test fixtures.
const T = "00000000-0000-4000-8000-0000000000c1";
const U = "00000000-0000-4000-8000-0000000000c2";
const B = "00000000-0000-4000-8000-0000000000c3";
const W = "00000000-0000-4000-8000-0000000000c4";
const R = "00000000-0000-4000-8000-0000000000c5";
const SHIFT = "00000000-0000-4000-8000-0000000000c6";
const SALE = "00000000-0000-4000-8000-0000000000c7";
const TEA = "00000000-0000-4000-8000-0000000000d1";

function mockApi(page: Page, opts: { receiptLanguage: "en" | "ur" | "both" }) {
  const state = {
    locale: null as string | null,
    preferenceBodies: [] as unknown[],
  };
  const header = {
    display_name: "QA Kiryana Store",
    address: "Shop 4, Test Market",
    phone: "0300-0000000",
    email: null,
    tax_label: "NTN No",
    tax_number: null,
    header_note: null,
    policy: null,
    footer_message: "Thank you",
    show_logo: false,
    show_customer: true,
    language: opts.receiptLanguage,
  };
  const fulfill = (route: Route, json: unknown, status = 200) =>
    route.fulfill({ status, json });
  page.route("**/sanctum/csrf-cookie", (route) =>
    route.fulfill({ status: 204, body: "" }),
  );
  page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api\/v1\//, "");
    const method = req.method();
    if (path === "auth/me")
      return fulfill(route, {
        user: {
          public_id: U,
          name: "Counter Cashier",
          email: "counter-cashier@example.test",
          is_superadmin: false,
          email_verified_at: "2026-01-01T00:00:00Z",
          locale: state.locale,
        },
        tenants: [
          { public_id: T, name: "QA Kiryana Store", status: "active", is_owner: true },
        ],
      });
    if (path === "account/preferences" && method === "PUT") {
      const body = req.postDataJSON() as { locale: string | null };
      state.preferenceBodies.push(body);
      state.locale = body.locale;
      return fulfill(route, { locale: body.locale });
    }
    if (path === "business")
      return fulfill(route, {
        tenant: {
          public_id: T,
          name: "QA Kiryana Store",
          timezone: "Asia/Karachi",
          locale: "en",
          currency: "PKR",
        },
        permissions: [],
        plan: {
          id: 1,
          key: "basic",
          name: "Basic",
          description: "",
          limits: { branches: 1 },
          prices: [{ amount: "0", currency: "PKR" }],
        },
        subscription: { ends_at: null, status: "active" },
        branches: [{ public_id: B, name: "Main branch", address: null }],
        onboarding: { step: 5, completed_at: "2026-01-01T00:00:00Z" },
      });
    if (path === "operations/bootstrap")
      return fulfill(route, {
        branches: [
          {
            public_id: B,
            name: "Main branch",
            permissions: ["sales.create", "sales.view"],
          },
        ],
        warehouses: [{ public_id: W, name: "Main stockroom", branch: B }],
        registers: [{ public_id: R, name: "Counter 1", branch: B }],
        shift: {
          public_id: SHIFT,
          branch: B,
          register: R,
          opening_float: "1000.00",
          expected_cash: "1000.00",
          opened_at: "2026-12-22T04:00:00Z",
        },
        currency: "PKR",
        timezone: "Asia/Karachi",
        receipt: header,
        logo: null,
        default_paper: "80",
        modules: { pos: true, inventory: true, offline_basic: true },
      });
    if (path === "operations/products")
      return fulfill(route, {
        data: [
          {
            public_id: TEA,
            name: "Counter Tea 250g",
            alternate_name: null,
            sku: "TEA-250",
            brand: null,
            type: "standard",
            unit: "piece",
            selling_price: "450.00",
            wholesale_price: null,
            tax_rate: "0.00",
            tax_inclusive: false,
            track_stock: true,
            active: true,
            reorder_level: "0.000",
            stock_quantity: "12.000",
            version: 1,
            category: null,
            category_name: "Grocery",
            barcodes: [{ barcode: "896000000011", quantity: "1.000" }],
            image: null,
          },
        ],
        current_page: 1,
        last_page: 1,
        total: 1,
      });
    if (path === "operations/sales" && method === "GET")
      return fulfill(route, {
        data: [
          {
            public_id: SALE,
            receipt_number: "TP-261222-0001",
            total: "900.00",
            currency: "PKR",
            finalized_at: "2026-12-22 06:30:00",
          },
        ],
        current_page: 1,
        last_page: 1,
        total: 1,
      });
    if (path === `operations/sales/${SALE}`)
      return fulfill(route, {
        public_id: SALE,
        receipt_number: "TP-261222-0001",
        business_name: "QA Kiryana Store",
        branch_name: "Main branch",
        receipt_header: header,
        cashier_name: "Counter Cashier",
        currency: "PKR",
        finalized_at: "2026-12-22 06:30:00",
        subtotal: "900.00",
        line_discount: "0.00",
        cart_discount: "0.00",
        tax_total: "0.00",
        total: "900.00",
        change_due: "100.00",
        amount_tendered: "1000.00",
        channel: "online",
        customer: null,
        lines: [
          {
            product: TEA,
            name: "Counter Tea 250g",
            sku: "TEA-250",
            quantity: "2.000",
            unit_price: "450.00",
            total: "900.00",
            tax: "0.00",
            line_discount: "0.00",
            cart_discount: "0.00",
          },
        ],
        payments: [
          {
            method: "cash",
            amount: "1000.00",
            reference: null,
            verification: "cash_received",
          },
        ],
      });
    if (path === "devices") return fulfill(route, {});
    return fulfill(route, { message: `Unmocked ${method} ${path}` }, 404);
  });
  return state;
}

test("cashier switches the interface to Urdu (right-to-left) and it sticks", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const state = mockApi(page, { receiptLanguage: "en" });
  await page.goto("/pos");
  // Default stays English.
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(
    page.getByRole("link", { name: "Cashier", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Skip walkthrough" }).click();
  await expect(page.getByRole("button", { name: /Take payment/ })).toBeVisible();

  await page.getByRole("button", { name: /اردو/ }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("html")).toHaveAttribute("lang", "ur");
  expect(state.preferenceBodies).toEqual([{ locale: "ur" }]);
  // Shell in Urdu.
  await expect(page.getByRole("link", { name: "کیشیئر", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "گاہک", exact: true })).toBeVisible();
  await expect(page.getByText("آن لائن ·", { exact: false }).first()).toBeVisible();
  // Cashier in Urdu.
  await expect(page.getByRole("button", { name: /ادائیگی لیں/ })).toBeVisible();
  await expect(
    page.getByPlaceholder("بارکوڈ اسکین کریں یا پروڈکٹ تلاش کریں…"),
  ).toBeVisible();
  await expect(page.getByText("اگلے گاہک کے لیے تیار۔")).toBeVisible();
  // Prices keep Western digits.
  await expect(page.getByText("PKR 450.00")).toBeVisible();

  // The saved choice (and the device cache) survive a reload.
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("button", { name: /ادائیگی لیں/ })).toBeVisible();

  // Switching back is one tap.
  await page.getByRole("button", { name: /English/ }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(page.getByRole("button", { name: /Take payment/ })).toBeVisible();
  expect(state.preferenceBodies).toEqual([{ locale: "ur" }, { locale: "en" }]);
  expect(errors).toEqual([]);
});

test("receipt with language 'both' prints bilingual labels, independent of the screen language", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  mockApi(page, { receiptLanguage: "both" });
  await page.goto("/sales");
  await page.getByRole("button", { name: "View sale" }).click();
  const receipt = page.locator(".receipt");
  await expect(receipt).toHaveAttribute("data-receipt-language", "both");
  await expect(receipt).toHaveAttribute("dir", "ltr");
  await expect(receipt).toContainText("TOTAL / کل رقم");
  await expect(receipt).toContainText("PKR 900.00");
  await expect(receipt).toContainText("Change / بقایا واپس");
  await expect(receipt).toContainText("Cash / نقد");
  await expect(receipt.locator("th").first()).toHaveText("Item / آئٹم");
  expect(errors).toEqual([]);
});

test("Urdu receipt prints right-to-left even when the screen is English", async ({
  page,
}) => {
  mockApi(page, { receiptLanguage: "ur" });
  await page.goto("/sales");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await page.getByRole("button", { name: "View sale" }).click();
  const receipt = page.locator(".receipt");
  await expect(receipt).toHaveAttribute("dir", "rtl");
  await expect(receipt).toHaveAttribute("lang", "ur");
  await expect(receipt).toContainText("کل رقم");
  await expect(receipt).toContainText("رسید نمبر");
  await expect(receipt).not.toContainText("TOTAL");
  // Amounts and receipt numbers stay Western digits, isolated left-to-right.
  await expect(receipt.locator('bdi[dir="ltr"]', { hasText: "TP-261222-0001" })).toBeVisible();
});
