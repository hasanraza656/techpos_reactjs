import { test, expect } from "@playwright/test";
import type { Page, Route } from "@playwright/test";

// IMEI / serial numbers and warranty against a fully mocked API: no backend data is read
// or written. All ids, names, IMEIs and the e-mail below are fictional test fixtures.
const T = "00000000-0000-4000-8000-0000000000e1";
const U = "00000000-0000-4000-8000-0000000000e2";
const B = "00000000-0000-4000-8000-0000000000e3";
const W = "00000000-0000-4000-8000-0000000000e4";
const R = "00000000-0000-4000-8000-0000000000e5";
const SHIFT = "00000000-0000-4000-8000-0000000000e6";
const SALE = "00000000-0000-4000-8000-0000000000e7";
const PHONE = "00000000-0000-4000-8000-0000000000f1";
const IMEI_A = "490154203237518";
const IMEI_B = "356938035643809";

const header = {
  display_name: "QA Mobile Centre",
  address: "Shop 9, Test Plaza",
  phone: null,
  email: null,
  tax_label: "NTN No",
  tax_number: null,
  header_note: null,
  policy: null,
  footer_message: null,
  show_logo: false,
  show_customer: true,
  language: "en",
};
const phone = {
  public_id: PHONE,
  name: "Test Phone X1",
  alternate_name: null,
  sku: "PHN-X1",
  brand: null,
  type: "standard",
  unit: "piece",
  selling_price: "50000.00",
  wholesale_price: null,
  tax_rate: "0.00",
  tax_inclusive: false,
  track_stock: true,
  active: true,
  reorder_level: "0.000",
  stock_quantity: "2.000",
  version: 1,
  category: null,
  category_name: "Mobiles",
  barcodes: [],
  image: null,
  serial_tracking: "imei",
  warranty_months: 12,
  warranty_note: null,
};
const saleDocument = (serials: string[]) => ({
  public_id: SALE,
  receipt_number: "TP-261222-0009",
  business_name: "QA Mobile Centre",
  branch_name: "Main branch",
  receipt_header: header,
  cashier_name: "Counter Cashier",
  currency: "PKR",
  finalized_at: "2026-12-22 06:30:00",
  subtotal: "50000.00",
  line_discount: "0.00",
  cart_discount: "0.00",
  tax_total: "0.00",
  total: "50000.00",
  change_due: "0.00",
  amount_tendered: "50000.00",
  channel: "online",
  customer: null,
  lines: [
    {
      product: PHONE,
      name: "Test Phone X1",
      sku: "PHN-X1",
      quantity: "1.000",
      returned_quantity: "0.000",
      stock_tracked: true,
      unit_price: "50000.00",
      total: "50000.00",
      tax: "0.00",
      line_discount: "0.00",
      cart_discount: "0.00",
      serials,
      returned_serials: [],
      warranty_months: 12,
      warranty_note: null,
      warranty_ends_at: "2027-12-22",
    },
  ],
  payments: [
    {
      method: "cash",
      amount: "50000.00",
      reference: null,
      verification: "cash_received",
    },
  ],
});

function mockApi(page: Page) {
  const state = { sales: [] as unknown[], returns: [] as unknown[] };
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
          locale: "en",
        },
        tenants: [
          { public_id: T, name: "QA Mobile Centre", status: "active", is_owner: true },
        ],
      });
    if (path === "business")
      return fulfill(route, {
        tenant: {
          public_id: T,
          name: "QA Mobile Centre",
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
            permissions: ["sales.create", "sales.view", "sales.refund"],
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
        modules: { pos: true, inventory: false, offline_basic: true },
      });
    if (path === "operations/products")
      return fulfill(route, {
        data: url.searchParams.get("barcode") ? [] : [phone],
        current_page: 1,
        last_page: 1,
        total: 1,
      });
    if (path === "operations/serials/available") {
      const q = (url.searchParams.get("q") ?? "").toUpperCase();
      const rows = [IMEI_A, IMEI_B]
        .filter((s) => !q || s.includes(q))
        .map((serial, i) => ({
          public_id: `00000000-0000-4000-8000-00000000010${i}`,
          serial,
          received_at: "2026-12-01T05:00:00+00:00",
          product: {
            public_id: PHONE,
            name: phone.name,
            sku: phone.sku,
            serial_tracking: "imei",
            warranty_months: 12,
            warranty_note: null,
          },
        }));
      return fulfill(route, { data: rows });
    }
    if (path === "operations/sales" && method === "POST") {
      const body = req.postDataJSON() as {
        lines: { serials?: string[] }[];
      };
      state.sales.push(body);
      return fulfill(route, saleDocument(body.lines[0].serials ?? []), 201);
    }
    if (path === "operations/sales" && method === "GET")
      return fulfill(route, {
        data: [
          {
            public_id: SALE,
            receipt_number: "TP-261222-0009",
            total: "50000.00",
            currency: "PKR",
            finalized_at: "2026-12-22 06:30:00",
          },
        ],
        current_page: 1,
        last_page: 1,
        total: 1,
      });
    if (path === `operations/sales/${SALE}`)
      return fulfill(route, saleDocument([IMEI_A]));
    if (path === `operations/sales/${SALE}/returns` && method === "POST") {
      state.returns.push(req.postDataJSON());
      return fulfill(
        route,
        {
          public_id: "00000000-0000-4000-8000-0000000000e8",
          receipt_number: "TP-R-261222-0001",
          total: "50000.00",
          tax_total: "0.00",
          lines: [
            {
              name: "Test Phone X1",
              quantity: "1.000",
              total: "50000.00",
              restocked: true,
              serials: [IMEI_A],
            },
          ],
        },
        201,
      );
    }
    if (path === "modules")
      return fulfill(route, [{ key: "returns", enabled: true }]);
    if (path === "operations/serials/lookup")
      return fulfill(route, {
        data: [
          {
            public_id: "00000000-0000-4000-8000-000000000100",
            serial: IMEI_A,
            product: {
              public_id: PHONE,
              name: phone.name,
              sku: phone.sku,
              serial_tracking: "imei",
            },
            status: "sold",
            warehouse: null,
            sale: {
              public_id: SALE,
              receipt_number: "TP-261222-0009",
              finalized_at: "2026-12-22T06:30:00+00:00",
              customer: null,
              cashier: "Counter Cashier",
            },
            warranty: {
              months: 12,
              note: null,
              ends_at: "2027-12-22",
              status: "active",
              days_left: 365,
            },
            events: [
              {
                type: "received",
                at: "2026-12-01T05:00:00+00:00",
                source_type: "goods_receipt",
                source_id: "00000000-0000-4000-8000-000000000200",
                reference: "GRN-0001",
                warehouse: "Main stockroom",
                user: "Store Owner",
                note: null,
              },
              {
                type: "sold",
                at: "2026-12-22T06:30:00+00:00",
                source_type: "sale",
                source_id: SALE,
                reference: "TP-261222-0009",
                warehouse: "Main stockroom",
                user: "Counter Cashier",
                note: null,
              },
            ],
          },
        ],
      });
    if (path === "devices") return fulfill(route, {});
    return fulfill(route, { message: `Unmocked ${method} ${path}` }, 404);
  });
  return state;
}

test("cashier sells a phone by picking its IMEI; the receipt prints IMEI and warranty", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const state = mockApi(page);
  await page.goto("/pos");
  await page.getByRole("button", { name: "Skip walkthrough" }).click();
  await expect(page.getByText("IMEI", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: /Test Phone X1/ }).first().click();
  const picker = page.getByRole("dialog", { name: "Select serial / IMEI" });
  await expect(picker).toBeVisible();
  await expect(picker.getByText("Warranty 12 months")).toBeVisible();
  await picker.getByRole("checkbox").first().check();
  await picker.getByRole("button", { name: "Add 1 to sale" }).click();
  await expect(picker).toBeHidden();
  const cart = page.locator(".cashier-cart");
  await expect(cart.locator(".serial-chip", { hasText: IMEI_A })).toBeVisible();
  await expect(cart.getByText("Warranty 12 months")).toBeVisible();
  await page.getByRole("button", { name: /Take payment/ }).first().click();
  await page.getByRole("button", { name: "Complete sale" }).click();
  const receipt = page.locator(".receipt");
  await expect(receipt).toContainText(`IMEI: ${IMEI_A}`);
  await expect(receipt).toContainText("Warranty: 12 months — till 22 Dec 2027");
  expect(state.sales).toHaveLength(1);
  const body = state.sales[0] as {
    channel: string;
    lines: { quantity: string; serials: string[] }[];
  };
  expect(body.channel).toBe("online");
  expect(body.lines[0]).toMatchObject({ quantity: "1.000", serials: [IMEI_A] });
  expect(errors).toEqual([]);
});

test("scanning an IMEI in the main scan box adds that exact unit", async ({
  page,
}) => {
  mockApi(page);
  await page.goto("/pos");
  await page.getByRole("button", { name: "Skip walkthrough" }).click();
  const scan = page.getByRole("textbox", { name: /Scan/ }).first();
  await scan.fill(IMEI_B);
  await scan.press("Enter");
  const cart = page.locator(".cashier-cart");
  await expect(cart.locator(".serial-chip", { hasText: IMEI_B })).toBeVisible();
  await expect(cart.locator(".quantity-stepper input")).toHaveValue("1.000");
});

test("a return names the IMEI that comes back", async ({ page }) => {
  const state = mockApi(page);
  await page.goto("/sales");
  await page.getByRole("button", { name: "View sale" }).click();
  await expect(page.locator(".receipt")).toContainText(`IMEI: ${IMEI_A}`);
  await page.getByRole("button", { name: "Record cash return" }).click();
  await page.getByRole("checkbox", { name: IMEI_A }).check();
  await page.getByLabel("Return reason").fill("Customer changed mind");
  await page.getByRole("button", { name: "Confirm cash refund" }).click();
  await expect(page.getByText(/Credit note TP-R-261222-0001/)).toBeVisible();
  expect(state.returns).toHaveLength(1);
  expect(
    (state.returns[0] as { lines: unknown[] }).lines[0],
  ).toMatchObject({ product: PHONE, quantity: "1.000", serials: [IMEI_A] });
});

test("serial lookup shows status, warranty and history", async ({ page }) => {
  mockApi(page);
  await page.goto("/serial-lookup");
  await page.getByLabel("IMEI or serial number").fill("37518");
  await page.getByRole("button", { name: "Find", exact: true }).click();
  const card = page.locator(".serial-card");
  await expect(card).toContainText("Test Phone X1");
  await expect(card).toContainText("Sold");
  await expect(card).toContainText("Warranty active · 365 days left");
  await expect(card).toContainText("Received into stock");
  await expect(card).toContainText("GRN-0001");
});
