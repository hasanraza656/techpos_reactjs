import { test, expect } from "@playwright/test";
import type { Page, Route } from "@playwright/test";

// Product variants (model / colour / storage) against a fully mocked API: no backend data is
// read or written. All ids, names, barcodes, IMEIs and the e-mail are fictional fixtures.
const T = "00000000-0000-4000-8000-0000000002a1";
const U = "00000000-0000-4000-8000-0000000002a2";
const B = "00000000-0000-4000-8000-0000000002a3";
const W = "00000000-0000-4000-8000-0000000002a4";
const R = "00000000-0000-4000-8000-0000000002a5";
const SHIFT = "00000000-0000-4000-8000-0000000002a6";
const G = "00000000-0000-4000-8000-0000000002b1";
const V_BLACK_128 = "00000000-0000-4000-8000-0000000002c1";
const V_BLACK_256 = "00000000-0000-4000-8000-0000000002c2";
const V_BLUE_128 = "00000000-0000-4000-8000-0000000002c3";
const CHARGER = "00000000-0000-4000-8000-0000000002d1";
const IMEI = "490154203237518";

const options = [
  { name: "Colour", values: ["Black", "Blue"] },
  { name: "Storage", values: ["128GB", "256GB"] },
];
const groupSummary = { public_id: G, name: "Test Phone A15", options };
const base = {
  alternate_name: null,
  brand: "TestBrand",
  type: "standard",
  unit: "piece",
  wholesale_price: null,
  tax_rate: "0.0000",
  tax_inclusive: false,
  track_stock: true,
  active: true,
  reorder_level: "0.000",
  version: 1,
  category: null,
  category_name: "Mobiles",
  image: null,
  serial_tracking: "none",
  warranty_months: null,
  warranty_note: null,
};
const variant = (
  id: string,
  colour: string,
  storage: string,
  extra: Record<string, unknown>,
) => ({
  ...base,
  public_id: id,
  name: `Test Phone A15 (${colour}, ${storage})`,
  sku: `TPA15-${colour.slice(0, 3).toUpperCase()}-${storage.replace("GB", "")}`,
  group: groupSummary,
  variant_values: { Colour: colour, Storage: storage },
  ...extra,
});
const black128 = variant(V_BLACK_128, "Black", "128GB", {
  selling_price: "38999.00",
  stock_quantity: "5.000",
  barcodes: [{ barcode: "8900000000128", quantity: "1.000" }],
});
const black256 = variant(V_BLACK_256, "Black", "256GB", {
  selling_price: "42999.00",
  stock_quantity: "2.000",
  barcodes: [],
  serial_tracking: "imei",
  warranty_months: 12,
});
const blue128 = variant(V_BLUE_128, "Blue", "128GB", {
  selling_price: "38999.00",
  stock_quantity: "0.000",
  barcodes: [],
});
const charger = {
  ...base,
  public_id: CHARGER,
  name: "Test Charger",
  sku: "CHG-1",
  selling_price: "900.00",
  stock_quantity: "10.000",
  barcodes: [],
  group: null,
  variant_values: null,
};
const variants = [black128, black256, blue128];
const groupDetail = (version = 3) => ({
  public_id: G,
  name: "Test Phone A15",
  brand: "TestBrand",
  category: null,
  category_name: null,
  options,
  version,
  price_range: { min: "38999.00", max: "42999.00" },
  created_at: "2026-12-01 05:00:00",
  updated_at: "2026-12-01 05:00:00",
  variants: variants.map((v) => ({
    ...v,
    cost_price: "30000.0000",
    track_expiry: false,
    updated_at: "2026-12-01 05:00:00",
  })),
});

function mockApi(page: Page, locale: "en" | "ur" = "en") {
  const state = {
    sales: [] as unknown[],
    groupPosts: [] as Record<string, unknown>[],
    groupPuts: [] as Record<string, unknown>[],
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
          name: "Shop Owner",
          email: "shop-owner@example.test",
          is_superadmin: false,
          email_verified_at: "2026-01-01T00:00:00Z",
          locale,
        },
        tenants: [
          { public_id: T, name: "QA Mobile Mart", status: "active", is_owner: true },
        ],
      });
    if (path === "business")
      return fulfill(route, {
        tenant: {
          public_id: T,
          name: "QA Mobile Mart",
          timezone: "Asia/Karachi",
          locale: "en",
          currency: "PKR",
        },
        permissions: [
          "products.view",
          "products.create",
          "products.edit",
          "products.view_cost",
        ],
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
            permissions: ["sales.create", "sales.view", "inventory.adjust"],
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
        logo: null,
        default_paper: "80",
        modules: { pos: true, inventory: true, offline_basic: true },
      });
    if (path === "operations/products") {
      const barcode = url.searchParams.get("barcode");
      const group = url.searchParams.get("group");
      const data = barcode
        ? [charger, ...variants].filter((p) =>
            p.barcodes.some((b) => b.barcode === barcode),
          )
        : group
          ? variants
          : [charger, ...variants];
      return fulfill(route, {
        data,
        current_page: 1,
        last_page: 1,
        total: data.length,
      });
    }
    if (path === `operations/product-groups/${G}` && method === "GET")
      return fulfill(route, groupDetail());
    if (path === `operations/product-groups/${G}` && method === "PUT") {
      state.groupPuts.push(req.postDataJSON());
      return fulfill(route, groupDetail(4));
    }
    if (path === "operations/product-groups" && method === "POST") {
      state.groupPosts.push(req.postDataJSON());
      return fulfill(route, { ...groupDetail(1), public_id: G }, 201);
    }
    if (path === "operations/serials/available")
      return fulfill(route, {
        data: [
          {
            public_id: "00000000-0000-4000-8000-0000000002e1",
            serial: IMEI,
            received_at: "2026-12-01T05:00:00+00:00",
            product: {
              public_id: V_BLACK_256,
              name: black256.name,
              sku: black256.sku,
              serial_tracking: "imei",
              warranty_months: 12,
              warranty_note: null,
            },
          },
        ],
      });
    if (path === "operations/categories") return fulfill(route, []);
    if (path === "settings/tax")
      return fulfill(route, {
        tax_profile: { default_rate: "0.0000", tax_inclusive: false },
      });
    if (path === "operations/expiry/alerts") return fulfill(route, { data: [] });
    if (path === "devices") return fulfill(route, {});
    return fulfill(route, { message: `Unmocked ${method} ${path}` }, 404);
  });
  return state;
}

test("cashier: one card per phone model, variant picker with chips, stock and keyboard", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  mockApi(page);
  await page.goto("/pos");
  await page.getByRole("button", { name: "Skip walkthrough" }).click();
  const grid = page.locator(".pos-product-grid");
  // The three variants collapse into one card with a price range; the charger is unchanged.
  await expect(grid.locator(".pos-product-card")).toHaveCount(2);
  const card = grid.getByRole("button", { name: /Test Phone A15: 3 variants/ });
  await expect(card).toContainText("PKR 38999.00–42999.00");
  await card.click();
  const picker = page.getByRole("dialog", { name: "Choose a variant" });
  await expect(picker).toBeVisible();
  await expect(picker.locator(".variant-row")).toHaveCount(3);
  await expect(picker.locator(".variant-row.out")).toContainText("Out of stock");
  // Chips narrow the list.
  await picker.getByRole("button", { name: "Blue", exact: true }).click();
  await expect(picker.locator(".variant-row")).toHaveCount(1);
  await picker.getByRole("button", { name: "Clear choices" }).click();
  await expect(picker.locator(".variant-row")).toHaveCount(3);
  // The first variant has focus: Enter adds it.
  await picker.locator(".variant-row").first().focus();
  await page.keyboard.press("Enter");
  await expect(picker).toBeHidden();
  const cart = page.locator(".cashier-cart");
  await expect(cart).toContainText("Test Phone A15 (Black, 128GB)");
  expect(errors).toEqual([]);
});

test("cashier: a serialized variant opens the IMEI picker after it is chosen", async ({
  page,
}) => {
  mockApi(page);
  await page.goto("/pos");
  await page.getByRole("button", { name: "Skip walkthrough" }).click();
  await page.getByRole("button", { name: /Test Phone A15: 3 variants/ }).click();
  const picker = page.getByRole("dialog", { name: "Choose a variant" });
  await picker.locator(".variant-row").first().focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(picker).toBeHidden();
  const serials = page.getByRole("dialog", { name: "Select serial / IMEI" });
  await expect(serials).toBeVisible();
  await serials.getByRole("checkbox").first().check();
  await serials.getByRole("button", { name: "Add 1 to sale" }).click();
  const cart = page.locator(".cashier-cart");
  await expect(cart).toContainText("Test Phone A15 (Black, 256GB)");
  await expect(cart.locator(".serial-chip", { hasText: IMEI })).toBeVisible();
});

test("cashier: scanning a variant barcode adds that variant directly; plain products unchanged", async ({
  page,
}) => {
  mockApi(page);
  await page.goto("/pos");
  await page.getByRole("button", { name: "Skip walkthrough" }).click();
  const scan = page.getByRole("textbox", { name: /Scan/ }).first();
  await scan.fill("8900000000128");
  await scan.press("Enter");
  const cart = page.locator(".cashier-cart");
  await expect(cart).toContainText("Test Phone A15 (Black, 128GB)");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: /Test Charger/ }).first().click();
  await expect(cart).toContainText("Test Charger");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("cashier variant picker in Urdu", async ({ page }) => {
  mockApi(page, "ur");
  await page.goto("/pos");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await page.getByRole("button", { name: "چھوڑیں", exact: true }).click();
  await page.getByRole("button", { name: /Test Phone A15: 3 اقسام/ }).click();
  const picker = page.getByRole("dialog", { name: "قسم منتخب کریں" });
  await expect(picker).toBeVisible();
  await expect(picker.getByText("اسٹاک ختم")).toBeVisible();
});

test("catalog: create a product with variants (options, matrix, untick, SKU)", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const state = mockApi(page);
  await page.goto("/catalog");
  await page.getByRole("button", { name: "Product with variants" }).click();
  const dialog = page.getByRole("dialog", { name: "New product with variants" });
  await dialog.getByLabel("Product name (without colour or size)").fill("Test Phone B20");
  await dialog.getByRole("button", { name: "Colour", exact: true }).click();
  const colourValues = dialog.getByRole("textbox", { name: "Values of Colour" });
  await colourValues.fill("Black");
  await colourValues.press("Enter");
  await colourValues.fill("Blue");
  await colourValues.press("Enter");
  await dialog.getByRole("button", { name: "Add another option" }).click();
  await dialog.getByRole("button", { name: "Storage", exact: true }).click();
  const storageValues = dialog.getByRole("textbox", { name: "Values of Storage" });
  await storageValues.fill("64GB, 128GB");
  await storageValues.press("Enter");
  await dialog.getByLabel("Cost price").fill("30000");
  await dialog.getByLabel("Selling price").fill("40000");
  await expect(dialog.getByText("Variants to create (4 of 4)")).toBeVisible();
  await dialog.getByRole("checkbox", { name: "Create Blue, 64GB" }).uncheck();
  await dialog.getByRole("textbox", { name: "SKU · Black, 128GB" }).fill("B20-BLK-128");
  await dialog.getByRole("textbox", { name: "Price · Black, 128GB" }).fill("42000");
  await dialog.getByRole("button", { name: "Create 3 variants" }).click();
  await expect(dialog).toBeHidden();
  expect(state.groupPosts).toHaveLength(1);
  const body = state.groupPosts[0] as {
    name: string;
    options: { name: string; values: string[] }[];
    defaults: Record<string, unknown>;
    variants: { values: Record<string, string>; sku: string | null; selling_price: string | null }[];
    idempotency_key: string;
  };
  expect(body.name).toBe("Test Phone B20");
  expect(body.options).toEqual([
    { name: "Colour", values: ["Black", "Blue"] },
    { name: "Storage", values: ["64GB", "128GB"] },
  ]);
  expect(body.defaults).toMatchObject({
    type: "standard",
    unit: "piece",
    cost_price: "30000",
    selling_price: "40000",
  });
  expect(body.variants).toHaveLength(3);
  expect(body.variants).toContainEqual(
    expect.objectContaining({
      values: { Colour: "Black", Storage: "128GB" },
      sku: "B20-BLK-128",
      selling_price: "42000",
    }),
  );
  expect(body.variants.some((v) => v.values.Colour === "Blue" && v.values.Storage === "64GB")).toBe(false);
  expect(body.idempotency_key).toMatch(/^[0-9a-f-]{36}$/);
  expect(errors).toEqual([]);
});

test("catalog: variants are grouped, and the group can gain a colour and archive a variant", async ({
  page,
}) => {
  const state = mockApi(page);
  await page.goto("/catalog");
  const card = page.locator(".catalog-card.variant-group-card");
  await expect(card).toContainText("Test Phone A15");
  await card.getByRole("button", { name: "Show 3 variants" }).click();
  await expect(card.locator(".variant-group-variants li")).toHaveCount(3);
  await card.getByRole("button", { name: "Manage variants" }).click();
  const dialog = page.getByRole("dialog", { name: "Manage variants" });
  // Blue 256GB was never created: it is offered (unticked) as a missing combination.
  await expect(dialog.getByText("Add missing combinations · Variants to create (0 of 1)")).toBeVisible();
  const colourValues = dialog.getByRole("textbox", { name: "Values of Colour" });
  await colourValues.fill("Green");
  await colourValues.press("Enter");
  await expect(dialog.getByText("Add missing combinations · Variants to create (0 of 3)")).toBeVisible();
  await dialog.getByRole("checkbox", { name: "Create Green, 128GB" }).check();
  await dialog.getByRole("checkbox", { name: "Archive Blue, 128GB" }).check();
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).toBeHidden();
  expect(state.groupPuts).toHaveLength(1);
  expect(state.groupPuts[0]).toMatchObject({
    name: "Test Phone A15",
    version: 3,
    options: [
      { name: "Colour", values: ["Black", "Blue", "Green"] },
      { name: "Storage", values: ["128GB", "256GB"] },
    ],
    add_variants: [
      expect.objectContaining({ values: { Colour: "Green", Storage: "128GB" } }),
    ],
    archive_variants: [V_BLUE_128],
  });
});
