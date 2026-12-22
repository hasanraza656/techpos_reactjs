import { test, expect } from "@playwright/test";
import type { Page, Route } from "@playwright/test";

// Repair tickets (job cards) against a fully mocked API: no backend data is read or written.
// All ids, names, phone numbers, IMEIs and the e-mail are fictional fixtures.
const T = "00000000-0000-4000-8000-0000000004a1";
const U = "00000000-0000-4000-8000-0000000004a2";
const B = "00000000-0000-4000-8000-0000000004a3";
const W = "00000000-0000-4000-8000-0000000004a4";
const R = "00000000-0000-4000-8000-0000000004a5";
const SHIFT = "00000000-0000-4000-8000-0000000004a6";
const TECH = "00000000-0000-4000-8000-0000000004a7";
const CUSTOMER = "00000000-0000-4000-8000-0000000004b1";
const READY = "00000000-0000-4000-8000-0000000004c1";
const CHECKING = "00000000-0000-4000-8000-0000000004c2";
const NEW_TICKET = "00000000-0000-4000-8000-0000000004c3";
const SVC = "00000000-0000-4000-8000-0000000004d1";
const PART = "00000000-0000-4000-8000-0000000004d2";
const SALE = "00000000-0000-4000-8000-0000000004e1";
const SOLD_IMEI = "356789012345678";

const header = {
  display_name: "QA Mobile Clinic",
  address: "Shop 9, Test Plaza",
  phone: "0300-0000000",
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
const product = (
  id: string,
  name: string,
  sku: string,
  price: string,
  type: "standard" | "service",
) => ({
  public_id: id,
  name,
  alternate_name: null,
  sku,
  brand: null,
  type,
  unit: type === "service" ? "job" : "piece",
  selling_price: price,
  wholesale_price: null,
  tax_rate: "0.0000",
  tax_inclusive: false,
  track_stock: type !== "service",
  active: true,
  reorder_level: "0.000",
  stock_quantity: type === "service" ? "0.000" : "5.000",
  version: 1,
  category: null,
  category_name: null,
  barcodes: [],
  image: null,
  serial_tracking: "none",
  warranty_months: null,
  warranty_note: null,
});
const service = product(SVC, "Repair service", "REPAIR-SVC", "0.00", "service");
const part = product(PART, "Test Screen A15", "SCR-A15", "2000.00", "standard");

type Ticket = {
  public_id: string;
  number: string;
  status: string;
  customer: { public_id: string | null; name: string; phone: string; balance: string | null };
  device: { type: string; brand: string; model: string; serial: string | null };
  accessories: string | null;
  condition_note: string | null;
  problem: string;
  estimate: string | null;
  promised_at: string | null;
  assigned_to: { public_id: string; name: string } | null;
  under_warranty: boolean;
  warranty_ends_at: string | null;
  deposits: { public_id: string; amount: string; method: string; reference: string | null; created_at: string }[];
  events: { type: string; from_status: string | null; to_status: string | null; note: string | null; user: { name: string }; created_at: string }[];
  version: number;
  sale: { public_id: string; receipt_number: string; total: string } | null;
  created_at: string;
};
const total = (t: Ticket) =>
  (t.deposits.reduce((a, d) => a + Math.round(Number(d.amount) * 100), 0) / 100).toFixed(2);
const doc = (t: Ticket) => ({
  ...t,
  branch: { public_id: B, name: "Main branch" },
  created_by: { public_id: U, name: "Counter Cashier" },
  warranty: {
    product_serial: !!t.warranty_ends_at,
    ends_at: t.warranty_ends_at,
    under_warranty: t.under_warranty,
    sale: t.warranty_ends_at ? { public_id: SALE, receipt_number: "TP-261101-0007" } : null,
  },
  deposits_total: total(t),
  delivered_at: null,
  updated_at: t.created_at,
  job_card: { ...header, terms_text: "Device not collected within 30 days is not our responsibility." },
});
const row = (t: Ticket) => ({
  public_id: t.public_id,
  number: t.number,
  status: t.status,
  customer: { public_id: t.customer.public_id, name: t.customer.name, phone: t.customer.phone },
  device: t.device,
  problem: t.problem,
  estimate: t.estimate,
  deposits_total: total(t),
  assigned_to: t.assigned_to,
  promised_at: t.promised_at,
  under_warranty: t.under_warranty,
  created_at: t.created_at,
  updated_at: t.created_at,
});
const event = (type: string, to: string | null = null, note: string | null = null) => ({
  type,
  from_status: null,
  to_status: to,
  note,
  user: { name: "Counter Cashier" },
  created_at: "2026-12-20T06:00:00Z",
});

type Body = Record<string, unknown>;
function mockApi(page: Page) {
  const tickets: Record<string, Ticket> = {
    [READY]: {
      public_id: READY,
      number: "R-000002",
      status: "ready",
      customer: { public_id: CUSTOMER, name: "Test Customer Bilal", phone: "0300-1234567", balance: "-500.00" },
      device: { type: "Mobile", brand: "Samsung", model: "A15", serial: null },
      accessories: "Charger",
      condition_note: null,
      problem: "Screen broken",
      estimate: "3500.00",
      promised_at: "2026-12-21",
      assigned_to: { public_id: TECH, name: "Test Technician Ali" },
      under_warranty: false,
      warranty_ends_at: null,
      deposits: [{ public_id: "dep-1", amount: "500.00", method: "cash", reference: null, created_at: "2026-12-20T06:10:00Z" }],
      events: [event("created", "received"), event("deposit", null, "Advance 500.00 (cash)"), event("status", "ready")],
      version: 3,
      sale: null,
      created_at: "2026-12-20T06:00:00Z",
    },
    [CHECKING]: {
      public_id: CHECKING,
      number: "R-000001",
      status: "diagnosing",
      customer: { public_id: null, name: "Walk-in Test Kamran", phone: "03111111111", balance: null },
      device: { type: "LED TV", brand: "Haier", model: "H32", serial: null },
      accessories: "Remote",
      condition_note: "Scratched frame",
      problem: "No display",
      estimate: null,
      promised_at: null,
      assigned_to: null,
      under_warranty: false,
      warranty_ends_at: null,
      deposits: [],
      events: [event("created", "received"), event("status", "diagnosing")],
      version: 2,
      sale: null,
      created_at: "2026-12-19T06:00:00Z",
    },
  };
  const state = {
    tickets,
    creates: [] as Body[],
    statuses: [] as Body[],
    notes: [] as Body[],
    deposits: [] as Body[],
    updates: [] as Body[],
    sales: [] as Body[],
    listQueries: [] as string[],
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
        tenants: [{ public_id: T, name: "QA Mobile Clinic", status: "active", is_owner: true }],
      });
    if (path === "business")
      return fulfill(route, {
        tenant: { public_id: T, name: "QA Mobile Clinic", timezone: "Asia/Karachi", locale: "en", currency: "PKR" },
        permissions: ["employees.view"],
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
            permissions: [
              "sales.create",
              "sales.view",
              "products.view",
              "products.change_price",
              "customers.credit_sell",
              "repairs.manage",
            ],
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
        modules: { pos: true, inventory: true, offline_basic: true, customer_credit: true, repairs: true, returns: true },
      });
    if (path === "members")
      return fulfill(route, [
        { public_id: U, name: "Counter Cashier", email: "counter-cashier@example.test", is_owner: true, assignments: [] },
        { public_id: TECH, name: "Test Technician Ali", email: "tech@example.test", is_owner: false, assignments: [{ branch: B }] },
      ]);
    if (path === "operations/repairs/warranty-check") {
      const serial = url.searchParams.get("serial");
      return fulfill(
        route,
        serial === SOLD_IMEI
          ? {
              found: true,
              product: { name: "Samsung A15 128GB" },
              sale: { public_id: SALE, receipt_number: "TP-261101-0007", finalized_at: "2026-11-01T08:00:00Z" },
              warranty_ends_at: "2027-11-01",
              under_warranty: true,
            }
          : { found: false, product: null, sale: null, warranty_ends_at: null, under_warranty: false },
      );
    }
    if (path === "operations/repairs" && method === "GET") {
      state.listQueries.push(url.search);
      const status = url.searchParams.get("status") ?? "open";
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const open = ["received", "diagnosing", "waiting_parts", "in_repair", "ready"];
      const all = Object.values(state.tickets).sort((a, b) => b.number.localeCompare(a.number));
      const rows = all
        .filter((t) => (status === "open" ? open.includes(t.status) : status === "all" || t.status === status))
        .filter(
          (t) =>
            !q ||
            t.number.toLowerCase().includes(q) ||
            t.customer.phone.includes(q) ||
            t.customer.name.toLowerCase().includes(q) ||
            t.device.model.toLowerCase().includes(q),
        )
        .map(row);
      const counts = Object.fromEntries(open.map((s) => [s, all.filter((t) => t.status === s).length]));
      return fulfill(route, { data: rows, current_page: 1, last_page: 1, per_page: 25, total: rows.length, counts });
    }
    if (path === "operations/repairs" && method === "POST") {
      const body = req.postDataJSON() as Body;
      state.creates.push(body);
      const t: Ticket = {
        public_id: NEW_TICKET,
        number: "R-000003",
        status: "received",
        customer: {
          public_id: (body.customer as string) ?? null,
          name: (body.customer_name as string) ?? "Test Customer Bilal",
          phone: (body.customer_phone as string) ?? "0300-1234567",
          balance: body.customer ? "0.00" : null,
        },
        device: {
          type: body.device_type as string,
          brand: body.brand as string,
          model: body.model as string,
          serial: (body.serial as string) ?? null,
        },
        accessories: (body.accessories as string) ?? null,
        condition_note: (body.condition_note as string) ?? null,
        problem: body.problem as string,
        estimate: (body.estimate as string) ?? null,
        promised_at: (body.promised_at as string) ?? null,
        assigned_to: body.assigned_to === TECH ? { public_id: TECH, name: "Test Technician Ali" } : null,
        under_warranty: body.serial === SOLD_IMEI,
        warranty_ends_at: body.serial === SOLD_IMEI ? "2027-11-01" : null,
        deposits: [],
        events: [event("created", "received")],
        version: 1,
        sale: null,
        created_at: "2026-12-22T05:00:00Z",
      };
      state.tickets[NEW_TICKET] = t;
      return fulfill(route, doc(t), 201);
    }
    const one = path.match(/^operations\/repairs\/([0-9a-f-]{36})(?:\/(status|notes|deposits))?$/);
    if (one) {
      const t = state.tickets[one[1]];
      if (!t) return fulfill(route, { message: "Repair ticket not found." }, 404);
      const action = one[2];
      if (!action && method === "GET") return fulfill(route, doc(t));
      const body = (req.postDataJSON() ?? {}) as Body;
      if (!action && method === "PUT") {
        state.updates.push(body);
        if (body.version !== t.version)
          return fulfill(route, { message: "This repair ticket changed since you opened it. Reload before saving." }, 409);
        Object.assign(t, {
          problem: body.problem ?? t.problem,
          estimate: body.estimate ?? null,
          version: t.version + 1,
        });
        t.events.push(event("updated", null, "Changed: problem"));
        return fulfill(route, doc(t));
      }
      if (action === "status") {
        state.statuses.push(body);
        const to = body.status as string;
        if ((to === "cancelled" || to === "unrepairable") && !(body.note as string | undefined)?.trim())
          return fulfill(route, { message: "Give a reason.", errors: { note: ["Give a reason."] } }, 422);
        t.events.push({ ...event("status", to, (body.note as string) ?? null), from_status: t.status });
        t.status = to;
        t.version += 1;
        return fulfill(route, doc(t));
      }
      if (action === "notes") {
        state.notes.push(body);
        t.events.push(event("note", null, body.note as string));
        return fulfill(route, doc(t));
      }
      if (action === "deposits") {
        state.deposits.push(body);
        t.deposits.push({
          public_id: `dep-${t.deposits.length + 2}`,
          amount: body.amount as string,
          method: body.method as string,
          reference: (body.reference as string) ?? null,
          created_at: "2026-12-22T05:30:00Z",
        });
        t.events.push(event("deposit", null, `Advance ${body.amount as string} (cash)`));
        return fulfill(route, doc(t), 201);
      }
    }
    if (path === "operations/customers")
      return fulfill(route, {
        data: [
          {
            public_id: CUSTOMER,
            name: "Test Customer Bilal",
            phone: "0300-1234567",
            email: null,
            price_tier: "retail",
            balance: state.tickets[READY].status === "delivered" ? "0.00" : "-500.00",
            credit_limit: "0.00",
          },
        ],
        current_page: 1,
        last_page: 1,
        total: 1,
      });
    if (path === "operations/products")
      return fulfill(route, { data: [service, part], current_page: 1, last_page: 1, total: 2 });
    if (path === "operations/sales" && method === "POST") {
      const body = req.postDataJSON() as Body & { lines: Body[]; payments: Body[] };
      state.sales.push(body);
      const t = state.tickets[body.repair_ticket as string];
      if (t) {
        t.status = "delivered";
        t.sale = { public_id: SALE, receipt_number: "TP-261222-0301", total: body.expected_total as string };
      }
      return fulfill(
        route,
        {
          public_id: SALE,
          receipt_number: "TP-261222-0301",
          business_name: "QA Mobile Clinic",
          branch_name: "Main branch",
          receipt_header: header,
          cashier_name: "Counter Cashier",
          currency: "PKR",
          finalized_at: "2026-12-22 07:00:00",
          subtotal: body.expected_total,
          line_discount: "0.00",
          cart_discount: "0.00",
          tax_total: "0.00",
          total: body.expected_total,
          change_due: "0.00",
          amount_tendered: body.expected_total,
          channel: "online",
          customer: { public_id: CUSTOMER, name: "Test Customer Bilal", phone: "0300-1234567" },
          lines: body.lines.map((l) => ({
            name: l.product === SVC ? "Repair service" : "Test Screen A15",
            sku: l.product === SVC ? "REPAIR-SVC" : "SCR-A15",
            quantity: l.quantity,
            unit_price: l.expected_unit_price,
            total: l.expected_unit_price,
            tax: "0.00",
            line_discount: "0.00",
            cart_discount: "0.00",
          })),
          payments: body.payments.map((p) => ({ ...p, reference: p.reference ?? null, verification: "cash_received" })),
          returns: [],
          exchange: null,
          repair_ticket: t ? { public_id: t.public_id, number: t.number } : null,
        },
        201,
      );
    }
    if (path === "operations/categories") return fulfill(route, []);
    if (path === "operations/reports/summary") return fulfill(route, { message: "nope" }, 403);
    if (path === "devices") return fulfill(route, {});
    return fulfill(route, { message: `Unmocked ${method} ${path}` }, 404);
  });
  return state;
}

test("repairs board: tabs with counts, search, nav and overview card", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const state = mockApi(page);
  await page.goto("/");
  const card = page.getByRole("link", { name: /Repairs ready/ });
  await expect(card).toContainText("1");
  await page.getByRole("navigation").getByRole("link", { name: "Repairs" }).click();
  await expect(page.getByRole("heading", { name: "Repair tickets" })).toBeVisible();
  const tabs = page.getByRole("tablist", { name: "Ticket status" });
  await expect(tabs.getByRole("tab", { name: /All open/ })).toContainText("2");
  await expect(tabs.getByRole("tab", { name: /Checking/ })).toContainText("1");
  await expect(tabs.getByRole("tab", { name: /Ready/ })).toContainText("1");
  const table = page.locator(".repairs-table");
  await expect(table).toContainText("R-000002");
  await expect(table).toContainText("Test Customer Bilal");
  await expect(table).toContainText("Samsung A15");
  await expect(table).toContainText("PKR 3500.00");
  await expect(table).toContainText("Advance 500.00");
  await expect(table).toContainText("Test Technician Ali");
  await expect(table).toContainText("Overdue");
  await tabs.getByRole("tab", { name: /Ready/ }).click();
  await expect(table).not.toContainText("R-000001");
  expect(state.listQueries.at(-1)).toContain("status=ready");
  await tabs.getByRole("tab", { name: /All open/ }).click();
  await page.getByPlaceholder("Ticket no, phone, IMEI, name or model").fill("H32");
  await expect(table).toContainText("R-000001");
  await expect(table).not.toContainText("R-000002");
  expect(state.listQueries.at(-1)).toContain("q=H32");
  expect(errors).toEqual([]);
});

test("new ticket: chips, warranty check, technician, idempotency key, job card with two copies", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const state = mockApi(page);
  await page.goto("/repairs");
  await page.getByRole("button", { name: "New ticket" }).click();
  const dialog = page.getByRole("dialog", { name: "New repair ticket" });
  await expect(dialog.getByRole("button", { name: "Walk-in" })).toBeFocused();
  await dialog.getByLabel("Customer name").fill("Walk-in Test Sana");
  await dialog.getByLabel("Phone", { exact: true }).fill("0321-7654321");
  await dialog.getByRole("group", { name: "Device type" }).getByRole("button", { name: "Mobile" }).click();
  await expect(dialog.getByLabel("Device type", { exact: true })).toHaveValue("Mobile");
  await dialog.getByLabel("Brand").fill("Samsung");
  await dialog.getByLabel("Model").fill("A15");
  await dialog.getByLabel("IMEI / serial no.").fill("111222333444555");
  await dialog.getByRole("button", { name: "Check warranty" }).click();
  await expect(dialog.getByText("Not sold by us")).toBeVisible();
  await dialog.getByLabel("IMEI / serial no.").fill(SOLD_IMEI);
  await dialog.getByLabel("IMEI / serial no.").press("Enter");
  await expect(dialog.getByRole("status").filter({ hasText: "Sold by us on 1 Nov 2026" })).toContainText(
    "under warranty till 1 Nov 2027",
  );
  const accessories = dialog.getByRole("group", { name: "Accessories received" });
  await accessories.getByRole("button", { name: "Charger" }).click();
  await accessories.getByRole("button", { name: "SIM" }).click();
  await expect(dialog.getByLabel("Accessories received", { exact: true })).toHaveValue("Charger, SIM");
  await dialog.getByLabel("Problem (customer's words)").fill("Charging port loose");
  await dialog.getByLabel("Estimate").fill("1500");
  await dialog.getByLabel("Technician").selectOption({ label: "Test Technician Ali" });
  await dialog.getByRole("button", { name: "Create ticket" }).click();
  const ticket = page.getByRole("dialog", { name: "Repair ticket R-000003" });
  await expect(ticket).toBeVisible();
  await expect(ticket.getByRole("button", { name: "Print job card" }).first()).toBeFocused();
  await expect(page).toHaveURL(new RegExp(`/repairs/${NEW_TICKET}`));
  expect(state.creates).toHaveLength(1);
  expect(state.creates[0].idempotency_key).toMatch(/^[0-9a-f-]{36}$/);
  expect(state.creates[0]).toMatchObject({
    branch: B,
    customer_name: "Walk-in Test Sana",
    customer_phone: "0321-7654321",
    device_type: "Mobile",
    brand: "Samsung",
    model: "A15",
    serial: SOLD_IMEI,
    accessories: "Charger, SIM",
    problem: "Charging port loose",
    estimate: "1500.00",
    assigned_to: TECH,
  });
  await expect(ticket).toContainText("Under warranty till 1 Nov 2027");
  // Job card: customer copy + shop copy with a cut line, big ticket number, terms, signature.
  const card = page.locator(".jobcard");
  await expect(card.locator(".jobcard-copy")).toHaveCount(2);
  await expect(card.locator(".jobcard-number")).toHaveText(["R-000003", "R-000003"]);
  await expect(card).toContainText("Customer copy");
  await expect(card).toContainText("Shop copy");
  await expect(card.locator(".jobcard-cut")).toContainText("cut here");
  await expect(card).toContainText("Device not collected within 30 days is not our responsibility.");
  await expect(card).toContainText("Accessories: Charger, SIM");
  await expect(card).toContainText("Under warranty till: 1 Nov 2027");
  await expect(card).toContainText("Customer signature");
  // Capture what goes to the printer instead of opening the print dialog.
  await page.evaluate(() => {
    const append = document.body.appendChild.bind(document.body);
    document.body.appendChild = <T extends Node>(node: T): T => {
      const added = append(node);
      if (node instanceof HTMLIFrameElement && node.contentWindow)
        node.contentWindow.print = () => {
          (window as unknown as { printed: string }).printed =
            node.contentDocument?.documentElement.outerHTML ?? "";
        };
      return added;
    };
  });
  await ticket.getByRole("button", { name: "Print job card" }).first().click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { printed?: string }).printed ?? ""))
    .toContain("jobcard-cut");
  const printed = await page.evaluate(() => (window as unknown as { printed: string }).printed);
  expect(printed).toContain("@page{size:80mm auto");
  expect(printed.match(/class="jobcard-number"/g)).toHaveLength(2);
  expect(printed).toContain("Shop copy");
  expect(errors).toEqual([]);
});

test("ticket detail: status moves, reason for cancel, note, cash advance, 409 reload, WhatsApp", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const state = mockApi(page);
  // Walk-in ticket in "Checking".
  await page.goto(`/repairs/${CHECKING}`);
  let ticket = page.getByRole("dialog", { name: "Repair ticket R-000001" });
  await expect(ticket).toContainText("Walk-in ticket: an advance needs a khata customer.");
  await ticket.getByRole("button", { name: "→ In repair" }).click();
  await expect(ticket.locator(".repairs-detail-head")).toContainText("In repair");
  expect(state.statuses.at(-1)).toEqual({ status: "in_repair" });
  await ticket.getByRole("button", { name: "Cancel ticket" }).click();
  const confirm = ticket.getByRole("button", { name: "Cancel ticket" }).last();
  await expect(confirm).toBeDisabled();
  await ticket.getByLabel("Why is the ticket cancelled?").fill("Customer took it back");
  await confirm.click();
  await expect(ticket.locator(".repairs-detail-head")).toContainText("Cancelled");
  expect(state.statuses.at(-1)).toEqual({ status: "cancelled", note: "Customer took it back" });
  await expect(ticket.getByRole("button", { name: "Edit" })).toHaveCount(0);
  // Khata customer ticket, ready: advance, note, WhatsApp, stale edit.
  await page.goto(`/repairs/${READY}`);
  ticket = page.getByRole("dialog", { name: "Repair ticket R-000002" });
  await expect(ticket).toContainText("Store credit PKR 500.00");
  await expect(ticket).toContainText("Advance paid PKR 500.00");
  await expect(ticket).toContainText("Due on estimate PKR 3000.00");
  const wa = ticket.getByRole("link", { name: "Notify customer (WhatsApp)" });
  const href = await wa.getAttribute("href");
  expect(href).toMatch(/^https:\/\/wa\.me\/923001234567\?text=/);
  const text = decodeURIComponent(href!.split("text=")[1]);
  expect(text).toContain("Your Samsung A15 (job R-000002) is ready for collection at QA Mobile Clinic.");
  expect(text).toContain("آپ کا Samsung A15");
  await ticket.getByRole("button", { name: "Take advance" }).click();
  await ticket.getByLabel("Amount", { exact: true }).fill("300");
  await ticket.getByRole("button", { name: "Save advance" }).click();
  await expect(ticket).toContainText("Advance paid PKR 800.00");
  expect(state.deposits).toHaveLength(1);
  expect(state.deposits[0]).toMatchObject({ amount: "300.00", method: "cash", shift: SHIFT, reference: null });
  expect(state.deposits[0].idempotency_key).toMatch(/^[0-9a-f-]{36}$/);
  await ticket.getByLabel("Add a note").fill("Customer will come Friday");
  await ticket.getByRole("button", { name: "Add", exact: true }).click();
  await expect(ticket.locator(".timeline")).toContainText("Customer will come Friday");
  expect(state.notes).toEqual([{ note: "Customer will come Friday" }]);
  // Someone else changed the ticket meanwhile: 409 → Reload.
  state.tickets[READY].version += 5;
  await ticket.getByRole("button", { name: "Edit" }).click();
  await ticket.getByLabel("Problem (customer's words)").fill("Screen broken, back glass cracked");
  await ticket.getByRole("button", { name: "Save changes" }).click();
  await expect(ticket.getByRole("alert")).toContainText("changed since you opened it");
  await ticket.getByRole("button", { name: "Reload ticket" }).click();
  await ticket.getByRole("button", { name: "Edit" }).click();
  await ticket.getByLabel("Problem (customer's words)").fill("Screen broken, back glass cracked");
  await ticket.getByRole("button", { name: "Save changes" }).click();
  await expect(ticket).toContainText("Screen broken, back glass cracked");
  expect(state.updates.at(-1)).toMatchObject({ version: state.tickets[READY].version - 1 });
  expect(errors).toEqual([]);
});

test("collect payment & deliver: cashier banner, ticket customer, typed service price, repair_ticket on the sale", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const state = mockApi(page);
  await page.goto(`/repairs/${READY}`);
  await page
    .getByRole("dialog", { name: "Repair ticket R-000002" })
    .getByRole("button", { name: "Collect payment & deliver" })
    .click();
  await expect(page).toHaveURL(new RegExp(`/pos\\?repair=${READY}`));
  await page.getByRole("button", { name: "Skip walkthrough" }).click();
  const cart = page.locator(".cashier-cart");
  const banner = cart.locator(".repair-link");
  await expect(banner).toContainText("Repair R-000002 · Samsung A15");
  await expect(banner).toContainText(
    "Advance PKR 500.00 is on the customer's khata as store credit: take payment by Khata to use it.",
  );
  await expect(cart.locator(".customer-selector")).toContainText("Test Customer Bilal");
  await page.getByRole("button", { name: /Repair service/ }).first().click();
  const price = cart.getByLabel("Price for Repair service");
  await price.fill("1500");
  await page.getByRole("button", { name: /Test Screen A15/ }).first().click();
  await expect(cart.locator(".cart-total")).toContainText("3500.00");
  // Exchanges are blocked while a repair is linked.
  await expect(cart.getByRole("button", { name: /Exchange \/ Return/ })).toBeDisabled();
  await cart.getByRole("button", { name: /Take payment/ }).click();
  const pay = page.getByRole("dialog", { name: "Take payment" });
  // Store credit makes Khata available even though the credit limit is 0.
  await expect(pay.getByLabel("Payment method 1").locator('option[value="credit"]')).toBeEnabled();
  await pay.getByLabel("Amount received 1").fill("3500");
  await pay.getByRole("button", { name: "Complete sale" }).click();
  const done = page.getByRole("dialog", { name: "Sale completed" });
  await expect(done).toBeVisible();
  await expect(done.locator(".receipt")).toContainText("Repair: R-000002");
  expect(state.sales).toHaveLength(1);
  expect(state.sales[0]).toMatchObject({
    branch: B,
    shift: SHIFT,
    customer: CUSTOMER,
    repair_ticket: READY,
    channel: "online",
    expected_total: "3500.00",
    lines: [
      { product: SVC, quantity: "1.000", expected_unit_price: "1500.00", price_override: "1500.00" },
      { product: PART, quantity: "1.000", expected_unit_price: "2000.00" },
    ],
  });
  expect(state.sales[0].lines[1]).not.toHaveProperty("price_override");
  await expect(page).not.toHaveURL(/repair=/);
  await done.getByRole("button", { name: "Next customer" }).click();
  await expect(cart.locator(".repair-link")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("repair delivery is online only: offline disables payment with the reason", async ({ page, context }) => {
  mockApi(page);
  await page.goto(`/pos?repair=${READY}`);
  await page.getByRole("button", { name: "Skip walkthrough" }).click();
  const cart = page.locator(".cashier-cart");
  await expect(cart.locator(".repair-link")).toContainText("Repair R-000002");
  await page.getByRole("button", { name: /Test Screen A15/ }).first().click();
  await context.setOffline(true);
  await expect(cart.locator(".repair-link")).toContainText("Repair delivery needs internet");
  await expect(cart.getByRole("button", { name: /Take payment/ })).toBeDisabled();
  await context.setOffline(false);
  await expect(cart.getByRole("button", { name: /Take payment/ })).toBeEnabled();
  // × unlinks the ticket from the sale.
  await cart.getByRole("button", { name: "Remove repair ticket from this sale" }).click();
  await expect(cart.locator(".repair-link")).toHaveCount(0);
  await expect(page).not.toHaveURL(/repair=/);
});

test.describe("phone-sized screen", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("Repairs sits in the menu; collect payment works through the cart sheet", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const state = mockApi(page);
    await page.goto("/repairs");
    await page.getByRole("button", { name: "Open navigation" }).click();
    await expect(page.getByRole("link", { name: "Repairs" }).first()).toBeVisible();
    await page.keyboard.press("Escape");
    await page.goto(`/repairs/${READY}`);
    await page
      .getByRole("dialog", { name: "Repair ticket R-000002" })
      .getByRole("button", { name: "Collect payment & deliver" })
      .click();
    await page.getByRole("button", { name: "Skip walkthrough" }).click();
    await page.getByRole("button", { name: /Repair service/ }).first().click();
    await page.getByRole("button", { name: /Test Screen A15/ }).first().click();
    await page.locator(".mobile-cart-summary").click();
    const sheet = page.getByRole("dialog", { name: /^Current sale/ });
    await expect(sheet.locator(".repair-link")).toContainText("Repair R-000002");
    await sheet.getByLabel("Price for Repair service").fill("1500");
    await expect(sheet.locator(".cart-total")).toContainText("3500.00");
    await sheet.getByRole("button", { name: /Take payment/ }).click();
    const pay = page.getByRole("dialog", { name: "Take payment" });
    await pay.getByLabel("Amount received 1").fill("3500");
    await pay.getByRole("button", { name: "Complete sale" }).click();
    const done = page.getByRole("dialog", { name: "Sale completed" });
    await expect(done.locator(".receipt")).toContainText("Repair: R-000002");
    expect(state.sales).toHaveLength(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });
});
