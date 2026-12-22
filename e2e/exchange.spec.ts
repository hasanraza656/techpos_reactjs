import { test, expect } from "@playwright/test";
import type { Page, Route } from "@playwright/test";

// Refund methods and cashier exchanges against a fully mocked API: no backend data is read or
// written. All ids, names, receipt numbers, references and the e-mail are fictional fixtures.
const T = "00000000-0000-4000-8000-0000000003a1";
const U = "00000000-0000-4000-8000-0000000003a2";
const B = "00000000-0000-4000-8000-0000000003a3";
const W = "00000000-0000-4000-8000-0000000003a4";
const R = "00000000-0000-4000-8000-0000000003a5";
const SHIFT = "00000000-0000-4000-8000-0000000003a6";
const ORIG = "00000000-0000-4000-8000-0000000003b1"; // paid by card
const SPLIT = "00000000-0000-4000-8000-0000000003b2"; // paid cash + card
const NEW_SALE = "00000000-0000-4000-8000-0000000003b3";
const RET = "00000000-0000-4000-8000-0000000003c1";
const EX = "00000000-0000-4000-8000-0000000003c2";
const CHARGER = "00000000-0000-4000-8000-0000000003d1";
const EARBUDS = "00000000-0000-4000-8000-0000000003d2";
const CUSTOMER = "00000000-0000-4000-8000-0000000003e1";

const header = (language: "en" | "ur" | "both" = "en") => ({
  display_name: "QA Electronics",
  address: "Shop 4, Test Market",
  phone: null,
  email: null,
  tax_label: "NTN No",
  tax_number: null,
  header_note: null,
  policy: null,
  footer_message: null,
  show_logo: false,
  show_customer: true,
  language,
});
const product = (id: string, name: string, sku: string, price: string) => ({
  public_id: id,
  name,
  alternate_name: null,
  sku,
  brand: null,
  type: "standard",
  unit: "piece",
  selling_price: price,
  wholesale_price: null,
  tax_rate: "0.0000",
  tax_inclusive: false,
  track_stock: true,
  active: true,
  reorder_level: "0.000",
  stock_quantity: "10.000",
  version: 1,
  category: null,
  category_name: "Accessories",
  barcodes: [],
  image: null,
  serial_tracking: "none",
  warranty_months: null,
  warranty_note: null,
});
const charger = product(CHARGER, "Test Charger 20W", "CHG-20", "900.00");
const earbuds = product(EARBUDS, "Test Earbuds", "EAR-1", "1500.00");

const line = (name: string, sku: string, id: string, qty: string, price: string, total: string) => ({
  product: id,
  name,
  sku,
  quantity: qty,
  returned_quantity: "0.000",
  stock_tracked: true,
  unit_price: price,
  total,
  tax: "0.00",
  line_discount: "0.00",
  cart_discount: "0.00",
  serials: [],
  returned_serials: [],
  warranty_months: null,
  warranty_note: null,
  warranty_ends_at: null,
});
const original = (id: string, language: "en" | "ur" | "both" = "en") => ({
  public_id: id,
  receipt_number: id === ORIG ? "TP-261222-0101" : "TP-261222-0102",
  business_name: "QA Electronics",
  branch_name: "Main branch",
  receipt_header: header(language),
  cashier_name: "Counter Cashier",
  currency: "PKR",
  finalized_at: "2026-12-22 06:30:00",
  subtotal: "1800.00",
  line_discount: "0.00",
  cart_discount: "0.00",
  tax_total: "0.00",
  total: "1800.00",
  change_due: "0.00",
  amount_tendered: "1800.00",
  channel: "online",
  customer: null,
  lines: [line("Test Charger 20W", "CHG-20", CHARGER, "2.000", "900.00", "1800.00")],
  payments:
    id === ORIG
      ? [{ method: "external_card", amount: "1800.00", reference: "4421", verification: "externally_recorded" }]
      : [
          { method: "cash", amount: "1000.00", reference: null, verification: "cash_received" },
          { method: "external_card", amount: "800.00", reference: "7788", verification: "externally_recorded" },
        ],
  returns: [],
  exchange: null,
});
const cents = (v: string) => Math.round(Number(v) * 100);
const money = (c: number) => (c / 100).toFixed(2);

/** The new sale of an exchange, as the server returns it (returned block included). */
function exchangeSale(
  returnValue: number,
  newTotal: number,
  payments: { method: string; amount: string; reference?: string }[],
  refunds: { method: string; amount: string; reference?: string | null }[],
  language: "en" | "ur" | "both" = "en",
) {
  const applied = Math.min(returnValue, newTotal);
  const net = Math.abs(newTotal - returnValue);
  const direction = newTotal > returnValue ? "pay" : newTotal < returnValue ? "refund" : "even";
  const paid = payments.reduce((a, p) => a + cents(p.amount), 0);
  const summary = {
    public_id: EX,
    return_value: money(returnValue),
    new_total: money(newTotal),
    net: money(net),
    direction,
    created_at: "2026-12-22 07:00:00",
  };
  const returnRefunds = [
    { method: "exchange", amount: money(applied), reference: null },
    ...refunds.map((r) => ({ ...r, reference: r.reference ?? null })),
  ];
  const sale = {
    ...original(NEW_SALE, language),
    receipt_number: "TP-261222-0201",
    finalized_at: "2026-12-22 07:00:00",
    subtotal: money(newTotal),
    total: money(newTotal),
    amount_tendered: money(applied + paid),
    change_due: money(Math.max(0, applied + paid - newTotal)),
    lines: [line("Test Earbuds", "EAR-1", EARBUDS, "1.000", "1500.00", "1500.00")],
    payments: [
      { method: "exchange_credit", amount: money(applied), reference: null, verification: "exchange_credit" },
      ...payments.map((p) => ({
        method: p.method,
        amount: p.amount,
        reference: p.reference ?? null,
        verification: p.method === "cash" ? "cash_received" : "externally_recorded",
      })),
    ],
    exchange: {
      ...summary,
      return: {
        public_id: RET,
        receipt_number: "CR-QA0001",
        total: money(returnValue),
        tax_total: "0.00",
        sale: { public_id: ORIG, receipt_number: "TP-261222-0101" },
        refunds: returnRefunds,
        // The real server sends plain numbers here.
        lines: [
          {
            name: "Test Charger 20W",
            quantity: returnValue / 90000,
            total: returnValue / 100,
            tax: 0,
            restocked: 1,
            serials: [],
          },
        ],
      },
    },
  };
  return {
    return: {
      public_id: RET,
      receipt_number: "CR-QA0001",
      total: money(returnValue),
      tax_total: "0.00",
      refunds: returnRefunds,
      lines: sale.exchange.return.lines,
    },
    sale,
    exchange: summary,
  };
}

type Body = Record<string, unknown>;
function mockApi(
  page: Page,
  opts: {
    credit?: boolean;
    exchangeFailFirst?: Body;
    saleLanguage?: "en" | "ur" | "both";
    returnFailFirst?: Body;
  } = {},
) {
  const state = {
    exchanges: [] as Body[],
    returns: [] as Body[],
    previews: [] as Body[],
  };
  const fulfill = (route: Route, json: unknown, status = 200) => route.fulfill({ status, json });
  page.route("**/sanctum/csrf-cookie", (route) => route.fulfill({ status: 204, body: "" }));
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
        tenants: [{ public_id: T, name: "QA Electronics", status: "active", is_owner: true }],
      });
    if (path === "business")
      return fulfill(route, {
        tenant: { public_id: T, name: "QA Electronics", timezone: "Asia/Karachi", locale: "en", currency: "PKR" },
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
            permissions: ["sales.create", "sales.view", "sales.refund", "reports.view"],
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
        receipt: header(),
        logo: null,
        default_paper: "80",
        modules: { pos: true, inventory: false, offline_basic: true, customer_credit: !!opts.credit },
      });
    if (path === "operations/products")
      return fulfill(route, { data: [charger, earbuds], current_page: 1, last_page: 1, total: 2 });
    if (path === "operations/sales" && method === "GET") {
      const q = url.searchParams.get("q") ?? "";
      const rows = [original(ORIG), original(SPLIT)]
        .filter((s) => s.receipt_number.includes(q))
        .map(({ public_id, receipt_number, total, currency, finalized_at }) => ({
          public_id,
          receipt_number,
          total,
          currency,
          finalized_at,
        }));
      return fulfill(route, { data: rows, current_page: 1, last_page: 1, total: rows.length });
    }
    if (path === `operations/sales/${ORIG}`) return fulfill(route, original(ORIG));
    if (path === `operations/sales/${SPLIT}`) return fulfill(route, original(SPLIT));
    if (path === `operations/sales/${NEW_SALE}`)
      return fulfill(
        route,
        exchangeSale(90000, 150000, [{ method: "cash", amount: "1000.00" }], [], opts.saleLanguage).sale,
      );
    const preview = path.match(/^operations\/sales\/([0-9a-f-]+)\/returns\/preview$/);
    if (preview && method === "POST") {
      const body = req.postDataJSON() as { lines: { quantity: string }[] };
      state.previews.push(body);
      const total = body.lines.reduce((a, l) => a + Math.round(Number(l.quantity) * 90000), 0);
      const split = preview[1] === SPLIT;
      return fulfill(route, {
        total: money(total),
        tax_total: "0.00",
        refunds: split
          ? [
              { method: "cash", amount: money(Math.round(total * 0.5556)), reference: null },
              { method: "card", amount: money(total - Math.round(total * 0.5556)), reference: "7788" },
            ]
          : [{ method: "card", amount: money(total), reference: "4421" }],
        refundable: split ? { cash: "1000.00", card: "800.00" } : { card: "1800.00" },
        customer: null,
        lines: [
          {
            product: CHARGER,
            name: "Test Charger 20W",
            quantity: body.lines[0].quantity,
            total: money(total),
            tax: "0.00",
          },
        ],
      });
    }
    const ret = path.match(/^operations\/sales\/([0-9a-f-]+)\/returns$/);
    if (ret && method === "POST") {
      const body = req.postDataJSON() as Body & { refunds?: Body[] };
      state.returns.push(body);
      if (opts.returnFailFirst && state.returns.length === 1)
        return fulfill(route, opts.returnFailFirst, 422);
      return fulfill(
        route,
        {
          public_id: RET,
          receipt_number: "CR-QA0002",
          total: "900.00",
          tax_total: "0.00",
          refunds: body.refunds ?? [
            { method: "cash", amount: "500.00", reference: null },
            { method: "card", amount: "400.00", reference: "7788" },
          ],
          lines: [{ name: "Test Charger 20W", quantity: "1.000", total: "900.00", restocked: true, serials: [] }],
        },
        201,
      );
    }
    if (path === "operations/exchanges" && method === "POST") {
      const body = req.postDataJSON() as {
        return_lines: { quantity: string }[];
        settlement?: { payments?: Body[]; refunds?: Body[] };
      };
      state.exchanges.push(body);
      if (opts.exchangeFailFirst && state.exchanges.length === 1)
        return fulfill(route, opts.exchangeFailFirst, 422);
      const returnValue = body.return_lines.reduce((a, l) => a + Math.round(Number(l.quantity) * 90000), 0);
      return fulfill(
        route,
        exchangeSale(
          returnValue,
          150000,
          (body.settlement?.payments ?? []) as { method: string; amount: string }[],
          (body.settlement?.refunds ?? []) as { method: string; amount: string }[],
        ),
        201,
      );
    }
    if (path === "operations/customers")
      return fulfill(route, {
        data: [
          {
            public_id: CUSTOMER,
            name: "Test Customer Bilal",
            phone: "03000000000",
            email: null,
            price_tier: "retail",
            balance: "0.00",
            credit_limit: "5000.00",
          },
        ],
        current_page: 1,
        last_page: 1,
        total: 1,
      });
    if (path === "modules") return fulfill(route, [{ key: "returns", enabled: true }]);
    if (path === "operations/reports/summary")
      return fulfill(route, {
        currency: "PKR",
        timezone: "Asia/Karachi",
        sales_count: 2,
        returns_count: 1,
        gross_receipts: "2400.00",
        cash_refunds: "0.00",
        net_receipts: "1500.00",
        tax_net: "0.00",
        revenue_ex_tax: "1500.00",
        sale_discounts: "0.00",
        payments_net: { cash: "600.00", external_card: "1400.00", bank_transfer: "0.00", credit: "0.00" },
        refunds_by_method: { cash: "0.00", card: "400.00", bank_transfer: "0.00", credit: "0.00", exchange: "900.00" },
        exchange_credit: "900.00",
        exchanges_count: 1,
        note: "Test note.",
      });
    if (path === "operations/categories") return fulfill(route, []);
    if (path === "devices") return fulfill(route, {});
    return fulfill(route, { message: `Unmocked ${method} ${path}` }, 404);
  });
  return state;
}

async function openCashier(page: Page) {
  await page.goto("/pos");
  await page.getByRole("button", { name: "Skip walkthrough" }).click();
}
/** Exchange / Return → scan the receipt number → return `qty` chargers as credit. */
async function returnChargers(page: Page, qty: string) {
  await page.getByRole("button", { name: "Exchange / Return" }).first().click();
  const find = page.getByRole("dialog", { name: "Exchange / Return" });
  await expect(find).toBeVisible();
  await expect(find.getByText("TP-261222-0102")).toBeVisible();
  const search = find.getByRole("textbox", { name: "Receipt no. or IMEI / serial" });
  await search.fill("TP-261222-0101");
  await search.press("Enter");
  await find.getByLabel("Return quantity for Test Charger 20W").fill(qty);
  const add = find.getByRole("button", { name: /Add to cart as credit/ });
  await expect(add).toContainText(`PKR −${qty === "1" ? "900.00" : "1800.00"}`);
  await add.click();
  await expect(find).toBeHidden();
}

test("exchange, customer pays the difference: credit block, one call, combined receipt", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const state = mockApi(page);
  await openCashier(page);
  await returnChargers(page, "1");
  const cart = page.locator(".cashier-cart");
  const credit = cart.locator(".exchange-credit");
  await expect(credit).toContainText("Test Charger 20W");
  await expect(credit).toContainText("−900.00");
  await expect(credit).toContainText("From receipt TP-261222-0101");
  await page.getByRole("button", { name: /Test Earbuds/ }).first().click();
  await expect(cart.locator(".exchange-summary")).toContainText("Customer pays");
  await expect(cart.locator(".exchange-summary")).toContainText("PKR 600.00");
  await cart.getByRole("button", { name: /Settle exchange/ }).click();
  const pay = page.getByRole("dialog", { name: "Settle exchange" });
  await expect(pay.locator(".exchange-totals")).toContainText("PKR 600.00");
  const amount = pay.getByLabel("Amount received 1");
  await expect(amount).toHaveValue("600.00");
  await amount.fill("1000");
  await pay.getByRole("button", { name: "Complete sale" }).click();
  const receiptDialog = page.getByRole("dialog", { name: "Exchange completed" });
  await expect(receiptDialog).toBeVisible();
  expect(state.exchanges).toHaveLength(1);
  const body = state.exchanges[0] as Record<string, unknown> & {
    new_sale: Record<string, unknown>;
  };
  expect(body.idempotency_key).toMatch(/^[0-9a-f-]{36}$/);
  expect(body).toMatchObject({
    branch: B,
    shift: SHIFT,
    sale: ORIG,
    reason: "Customer exchange",
    return_lines: [{ product: CHARGER, quantity: "1.000", restock: true }],
    settlement: { payments: [{ method: "cash", amount: "1000.00" }] },
  });
  expect(body.new_sale).toMatchObject({
    warehouse: W,
    customer: null,
    cart_discount: "0.00",
    expected_total: "1500.00",
    lines: [{ product: EARBUDS, quantity: "1.000", discount: "0.00", expected_unit_price: "1500.00" }],
  });
  expect(body.new_sale).not.toHaveProperty("payments");
  const receipt = receiptDialog.locator(".receipt");
  await expect(receipt).toContainText("RETURNED ITEMS");
  await expect(receipt).toContainText("−900.00");
  await expect(receipt).toContainText("NEW ITEMS");
  await expect(receipt).toContainText("Exchange credit: 900.00");
  await expect(receipt).toContainText("Exchange value applied: −900.00");
  await expect(receipt).toContainText("Net paid: PKR 600.00");
  await expect(receipt).toContainText("Change: 400.00");
  // Cart cleared, credit gone.
  await receiptDialog.getByRole("button", { name: "Next customer" }).click();
  await expect(cart.locator(".exchange-credit")).toHaveCount(0);
  await expect(cart).toContainText("Ready for the next customer");
  expect(errors).toEqual([]);
});

test("exchange refund: suggested card split, split rows, server 422 shown at the field", async ({ page }) => {
  const state = mockApi(page, {
    exchangeFailFirst: {
      message: "Card, bank and wallet refunds need a reference.",
      errors: { "settlement.refunds.1.reference": ["Card, bank and wallet refunds need a reference."] },
    },
  });
  await openCashier(page);
  await returnChargers(page, "2");
  await page.getByRole("button", { name: /Test Earbuds/ }).first().click();
  const cart = page.locator(".cashier-cart");
  await expect(cart.locator(".exchange-summary")).toContainText("Refund to customer");
  await expect(cart.locator(".exchange-summary")).toContainText("PKR 300.00");
  await cart.getByRole("button", { name: /Settle exchange/ }).click();
  const dialog = page.getByRole("dialog", { name: "Settle exchange" });
  // The original sale was paid by card: the suggestion refunds the difference to that card.
  await expect(dialog.getByLabel("Refund method 1")).toHaveValue("card");
  await expect(dialog.getByLabel("Refund amount 1")).toHaveValue("300.00");
  await expect(dialog.getByLabel("Refund reference 1")).toHaveValue("4421");
  await expect(dialog.getByText("Paid this way: up to PKR 1800.00")).toBeVisible();
  // Split: 100 cash + 200 back to card.
  await dialog.getByLabel("Refund method 1").selectOption("cash");
  await dialog.getByLabel("Refund amount 1").fill("100");
  await expect(dialog.locator(".refund-sum")).toContainText("200.00 still to assign");
  const confirm = dialog.getByRole("button", { name: /Refund PKR 300.00/ });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("button", { name: "+ Split refund" }).click();
  await expect(dialog.getByLabel("Refund method 2")).toHaveValue("card");
  await expect(dialog.getByLabel("Refund amount 2")).toHaveValue("200.00");
  await expect(confirm).toBeDisabled(); // card reference still missing
  await dialog.getByLabel("Refund reference 2").fill("x1");
  await dialog.getByLabel("Refund reference 2").fill("4421");
  await expect(confirm).toBeEnabled();
  await confirm.click();
  // The server's message appears next to the reference it is about.
  await expect(
    dialog.locator(".refund-row").nth(1).getByText("Card, bank and wallet refunds need a reference."),
  ).toBeVisible();
  await confirm.click();
  await expect(page.getByRole("dialog", { name: "Exchange completed" })).toBeVisible();
  expect(state.exchanges).toHaveLength(2);
  // An unchanged retry reuses the idempotency key.
  expect(state.exchanges[1].idempotency_key).toBe(state.exchanges[0].idempotency_key);
  expect(state.exchanges[1]).toMatchObject({
    return_lines: [{ product: CHARGER, quantity: "2.000", restock: true }],
    settlement: {
      refunds: [
        { method: "cash", amount: "100.00" },
        { method: "card", amount: "200.00", reference: "4421" },
      ],
    },
  });
  const receipt = page.locator(".receipt");
  await expect(receipt).toContainText("Net refunded: PKR 300.00");
  await expect(receipt).toContainText("Refunded by");
  await expect(receipt).toContainText("Card: 200.00 · Reference: 4421");
});

test("exchange is online only; removing the credit block takes it out of the cart", async ({ page, context }) => {
  mockApi(page);
  await openCashier(page);
  await returnChargers(page, "1");
  const cart = page.locator(".cashier-cart");
  await cart.getByRole("button", { name: "Remove returned items" }).click();
  await expect(cart.locator(".exchange-credit")).toHaveCount(0);
  await context.setOffline(true);
  const button = cart.getByRole("button", { name: "Exchange / Return" });
  await expect(button).toBeDisabled();
  await expect(cart.getByText("Exchange and return need internet.")).toBeVisible();
  await context.setOffline(false);
  await expect(button).toBeEnabled();
});

test("sales return: suggested refund mix from preview, sent as-is when untouched", async ({ page }) => {
  const state = mockApi(page);
  await page.goto("/sales");
  await page.getByRole("button", { name: "View sale" }).nth(1).click();
  await page.getByRole("button", { name: "Record return" }).click();
  await page.getByLabel("Return quantity for Test Charger 20W").fill("1");
  await expect(page.getByLabel("Refund method 1")).toHaveValue("cash");
  await expect(page.getByLabel("Refund amount 1")).toHaveValue("500.04");
  await expect(page.getByLabel("Refund method 2")).toHaveValue("card");
  await expect(page.getByLabel("Refund reference 2")).toHaveValue("7788");
  await expect(page.getByText("Paid this way: up to PKR 800.00")).toBeVisible();
  await page.getByLabel("Return reason").fill("Faulty unit");
  await page.getByRole("button", { name: "Confirm return" }).click();
  await expect(page.getByText(/Credit note CR-QA0002/)).toBeVisible();
  expect(state.returns).toHaveLength(1);
  expect(state.returns[0]).not.toHaveProperty("refunds");
  expect(state.returns[0]).toMatchObject({ shift: SHIFT, reason: "Faulty unit" });
  // Debounced: not one preview per keystroke.
  expect(state.previews.length).toBeLessThanOrEqual(2);
  await page.getByText("Show return receipt").click();
  const returnReceipt = page.locator(".return-receipt .receipt");
  await expect(returnReceipt).toContainText("Cash: 500.00");
  await expect(returnReceipt).toContainText("Card: 400.00 · Reference: 7788");
});

test("sales return: edited split must add up; khata on a walk-in sale needs a customer; 422 at the field", async ({
  page,
}) => {
  const state = mockApi(page, {
    credit: true,
    returnFailFirst: {
      message: "Refunds must add up to 900.00.",
      errors: { refunds: ["Refunds must add up to 900.00."] },
    },
  });
  await page.goto("/sales");
  await page.getByRole("button", { name: "View sale" }).nth(1).click();
  await page.getByRole("button", { name: "Record return" }).click();
  await page.getByLabel("Return quantity for Test Charger 20W").fill("1");
  await expect(page.getByLabel("Refund amount 1")).toHaveValue("500.04");
  await page.getByLabel("Return reason").fill("Faulty unit");
  const confirm = page.getByRole("button", { name: "Confirm return" });
  // Khata credit instead of cash: a walk-in sale needs the customer who gets the credit.
  await page.getByLabel("Refund method 1").selectOption("credit");
  await expect(page.getByText("Walk-in sale: choose the customer")).toBeVisible();
  await expect(confirm).toBeDisabled();
  await page.getByRole("button", { name: /Test Customer Bilal/ }).click();
  await expect(page.getByText("Khata credit goes to Test Customer Bilal")).toBeVisible();
  await expect(confirm).toBeEnabled();
  await page.getByLabel("Refund amount 1").fill("400");
  await expect(page.locator(".refund-sum")).toContainText("100.04 still to assign");
  await expect(confirm).toBeDisabled();
  await page.getByLabel("Refund amount 1").fill("500.04");
  await confirm.click();
  await expect(page.locator(".refund-methods .field-error")).toHaveText("Refunds must add up to 900.00.");
  await confirm.click();
  await expect(page.getByText(/Credit note CR-QA0002/)).toBeVisible();
  expect(state.returns).toHaveLength(2);
  expect(state.returns[1]).toMatchObject({
    customer: CUSTOMER,
    refunds: [
      { method: "credit", amount: "500.04" },
      { method: "card", amount: "399.96", reference: "7788" },
    ],
  });
});

test("exchange receipt in Urdu, and the summary shows refunds by method", async ({ page }) => {
  mockApi(page, { saleLanguage: "ur" });
  // Registered last, so it wins over the general mock: the list shows the exchange sale.
  await page.route("**/api/v1/operations/sales?*", (route) =>
    route.fulfill({
      json: {
        data: [
          {
            public_id: NEW_SALE,
            receipt_number: "TP-261222-0201",
            total: "1500.00",
            currency: "PKR",
            finalized_at: "2026-12-22 07:00:00",
          },
        ],
        current_page: 1,
        last_page: 1,
        total: 1,
      },
    }),
  );
  await page.goto("/sales");
  await page.getByRole("button", { name: "View sale" }).click();
  const receipt = page.locator(".receipt").first();
  await expect(receipt).toHaveAttribute("dir", "rtl");
  await expect(receipt).toContainText("واپس شدہ اشیاء");
  await expect(receipt).toContainText("نئی اشیاء");
  await expect(receipt).toContainText("تبادلہ کریڈٹ");
  await expect(receipt).toContainText("تبادلے کی رقم منہا");
  await expect(receipt).toContainText("خالص ادا کیا");
  await page.goto("/reports");
  await expect(page.getByText("Refunds · Card")).toBeVisible();
  await expect(page.getByText("Refunds · Exchange credit")).toBeVisible();
  await expect(page.getByText("Exchange credit used")).toBeVisible();
  await expect(page.getByText("Exchanges", { exact: true })).toBeVisible();
});

test.describe("phone-sized screen", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("exchange through the cart sheet; the bar shows the net to pay", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const state = mockApi(page);
    await openCashier(page);
    const bar = page.locator(".mobile-cart-summary");
    const sheet = page.getByRole("dialog", { name: /^Current sale/ });
    await bar.click();
    await sheet.getByRole("button", { name: "Exchange / Return" }).click();
    await expect(sheet).toBeHidden();
    const find = page.getByRole("dialog", { name: "Exchange / Return" });
    const search = find.getByRole("textbox", { name: "Receipt no. or IMEI / serial" });
    await search.fill("TP-261222-0101");
    await search.press("Enter");
    await find.getByLabel("Return quantity for Test Charger 20W").fill("1");
    await find.getByRole("button", { name: /Add to cart as credit/ }).click();
    await expect(find).toBeHidden();
    await expect(bar).toContainText("Refund to customer");
    await expect(bar).toContainText("PKR 900.00");
    await page.getByRole("button", { name: /Test Earbuds/ }).first().click();
    await expect(bar).toContainText("Customer pays");
    await expect(bar).toContainText("PKR 600.00");
    await bar.click();
    await expect(sheet.locator(".exchange-credit")).toContainText("Test Charger 20W");
    await sheet.getByRole("button", { name: /Settle exchange/ }).click();
    const pay = page.getByRole("dialog", { name: "Settle exchange" });
    await pay.getByLabel("Amount received 1").fill("1000");
    await pay.getByRole("button", { name: "Complete sale" }).click();
    const done = page.getByRole("dialog", { name: "Exchange completed" });
    await expect(done.locator(".receipt")).toContainText("Change: 400.00");
    expect(state.exchanges).toHaveLength(1);
    await done.getByRole("button", { name: "Next customer" }).click();
    await expect(bar).not.toContainText("Customer pays");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });
});
