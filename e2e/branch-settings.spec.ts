import { test, expect } from "@playwright/test";
import type { Page, Route } from "@playwright/test";

// Settings → Branches & registers, Subscription → Invoices and the Cashier register picker
// against a fully mocked API: no backend data is read or written. All ids, names, numbers and
// the e-mail are fictional fixtures.
const T = "00000000-0000-4000-8000-0000000004a1";
const U = "00000000-0000-4000-8000-0000000004a2";
const MAIN = "00000000-0000-4000-8000-0000000004b1";
const SECOND = "00000000-0000-4000-8000-0000000004b2";
const R1 = "00000000-0000-4000-8000-0000000004c1";
const R2 = "00000000-0000-4000-8000-0000000004c2";
const R3 = "00000000-0000-4000-8000-0000000004c3";
const R4 = "00000000-0000-4000-8000-0000000004c4";
const W1 = "00000000-0000-4000-8000-0000000004d1";
const W2 = "00000000-0000-4000-8000-0000000004d2";
const SHIFT = "00000000-0000-4000-8000-0000000004e1";

type Body = Record<string, unknown>;
type Register = {
  public_id: string;
  name: string;
  active: boolean;
  branch: string;
  open_shift: null | { public_id: string; cashier: string; opened_at: string };
};

const invoice = (n: number, status: "issued" | "paid" | "void", overdue = false) => ({
  public_id: `00000000-0000-4000-8000-0000000005${String(n).padStart(2, "0")}`,
  number: `INV-QA-${String(n).padStart(4, "0")}`,
  status,
  currency: "PKR",
  amount: "2500.00",
  issued_on: "2026-12-01",
  due_on: "2026-12-08",
  paid_at: status === "paid" ? "2026-12-05 09:00:00" : null,
  period_start: "2026-12-01",
  period_end: "2026-12-31",
  voided_at: status === "void" ? "2026-12-02 09:00:00" : null,
  plan_name: "Standard",
  payment: null,
  payment_status: null,
  overdue,
});
const INVOICES = [
  invoice(3, "issued", true),
  invoice(2, "paid"),
  invoice(1, "void"),
  ...Array.from({ length: 10 }, (_, i) => invoice(20 + i, "paid")),
];

function mockApi(page: Page, opts: { permissions?: string[] } = {}) {
  const permissions = opts.permissions ?? [
    "branches.manage",
    "subscriptions.view",
    "subscriptions.manage",
  ];
  const state = {
    branches: [
      { public_id: MAIN, name: "QA Main Shop", address: "Shop 4, Test Market", phone: "042-0000000" },
      { public_id: SECOND, name: "QA Kiosk", address: null as string | null, phone: null as string | null },
    ],
    registers: [
      {
        public_id: R1,
        name: "Counter 1",
        active: true,
        branch: MAIN,
        open_shift: { public_id: SHIFT, cashier: "Test Cashier Ayesha", opened_at: "2026-12-22 04:00:00" },
      },
      { public_id: R2, name: "Counter 2", active: true, branch: MAIN, open_shift: null },
      { public_id: R3, name: "Old Till", active: false, branch: MAIN, open_shift: null },
      { public_id: R4, name: "Kiosk Till", active: true, branch: SECOND, open_shift: null },
    ] as Register[],
    warehouses: [
      { public_id: W1, name: "Main stockroom", branch: MAIN },
      { public_id: W2, name: "Kiosk stockroom", branch: SECOND },
    ],
    puts: [] as Body[],
    deletes: [] as string[],
    invoiceQueries: [] as string[],
    shiftPosts: [] as Body[],
    bootstraps: 0,
  };
  const used = () => state.registers.filter((r) => r.active).length;
  const fulfill = (route: Route, json: unknown, status = 200) => route.fulfill({ status, json });
  const fail = (route: Route, field: string, message: string) =>
    fulfill(route, { message, errors: { [field]: [message] } }, 422);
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
          name: "QA Owner",
          email: "qa-owner@example.test",
          is_superadmin: false,
          email_verified_at: "2026-01-01T00:00:00Z",
          locale: "en",
        },
        tenants: [{ public_id: T, name: "QA Electronics", status: "active", is_owner: true }],
      });
    if (path === "business")
      return fulfill(route, {
        tenant: { public_id: T, name: "QA Electronics", timezone: "Asia/Karachi", locale: "en", currency: "PKR" },
        permissions,
        plan: {
          id: 2,
          key: "standard",
          name: "Standard",
          description: "",
          limits: { branches: 3, users: 5, active_skus: 1000 },
          prices: [{ amount: "2500", currency: "PKR" }],
        },
        subscription: { ends_at: null, status: "active" },
        branches: state.branches,
        onboarding: { step: 5, completed_at: "2026-01-01T00:00:00Z" },
      });
    if (path === "operations/bootstrap") {
      state.bootstraps++;
      return fulfill(route, {
        branches: state.branches.map((b) => ({
          ...b,
          permissions: ["sales.create", "sales.view", "products.view"],
        })),
        warehouses: state.warehouses,
        // As the server: active registers only.
        registers: state.registers
          .filter((r) => r.active)
          .map(({ public_id, name, branch }) => ({ public_id, name, branch })),
        shift: null,
        currency: "PKR",
        timezone: "Asia/Karachi",
        logo: null,
        default_paper: "80",
        modules: { pos: true, inventory: false, offline_basic: true },
      });
    }
    let m = path.match(/^branches\/([0-9a-f-]+)\/registers$/);
    if (m && method === "GET")
      return fulfill(route, {
        branch: m[1],
        registers: state.registers.filter((r) => r.branch === m![1]),
        limit: 4,
        used: used(),
      });
    if (m && method === "POST") {
      const body = req.postDataJSON() as { name: string };
      if (state.registers.some((r) => r.branch === m![1] && r.name.toLowerCase() === body.name.toLowerCase()))
        return fail(route, "name", "This branch already has a register with this name.");
      const reg = { public_id: `00000000-0000-4000-8000-0000000004f${state.registers.length}`, name: body.name, active: true, branch: m[1], open_shift: null };
      state.registers.push(reg);
      return fulfill(route, reg, 201);
    }
    m = path.match(/^registers\/([0-9a-f-]+)$/);
    if (m && method === "PUT") {
      const body = req.postDataJSON() as { name?: string; active?: boolean };
      state.puts.push({ path, ...body });
      const reg = state.registers.find((r) => r.public_id === m![1])!;
      if (body.name !== undefined) reg.name = body.name;
      if (body.active !== undefined) reg.active = body.active;
      return fulfill(route, reg);
    }
    m = path.match(/^branches\/([0-9a-f-]+)\/warehouses$/);
    if (m && method === "GET")
      return fulfill(route, {
        branch: m[1],
        warehouses: state.warehouses.filter((w) => w.branch === m![1]),
        limit: null,
        used: state.warehouses.length,
      });
    if (m && method === "POST") {
      const body = req.postDataJSON() as { name: string };
      const w = { public_id: `00000000-0000-4000-8000-0000000004d${state.warehouses.length + 1}`, name: body.name, branch: m[1] };
      state.warehouses.push(w);
      return fulfill(route, w, 201);
    }
    m = path.match(/^warehouses\/([0-9a-f-]+)$/);
    if (m && method === "PUT") {
      const body = req.postDataJSON() as { name: string };
      state.puts.push({ path, ...body });
      const w = state.warehouses.find((x) => x.public_id === m![1])!;
      w.name = body.name;
      return fulfill(route, w);
    }
    m = path.match(/^branches\/([0-9a-f-]+)$/);
    if (m && method === "PUT") {
      const body = req.postDataJSON() as { name: string; address: string | null; phone: string | null };
      state.puts.push({ path, ...body });
      const b = state.branches.find((x) => x.public_id === m![1])!;
      Object.assign(b, body);
      return fulfill(route, b);
    }
    if (m && method === "DELETE") {
      state.deletes.push(m[1]);
      if (m[1] === MAIN)
        return fail(
          route,
          "branch",
          "This branch has sales, shifts or stock history and cannot be deleted. Its records must stay for your reports.",
        );
      state.branches = state.branches.filter((b) => b.public_id !== m![1]);
      return fulfill(route, { message: "Branch deleted." });
    }
    if (path === "billing/invoices") {
      state.invoiceQueries.push(url.search);
      const status = url.searchParams.get("status") ?? "";
      const pageNo = Number(url.searchParams.get("page") ?? 1);
      const per = Number(url.searchParams.get("per_page") ?? 20);
      const rows = INVOICES.filter((i) =>
        !status ? true : status === "overdue" ? i.overdue : i.status === status && status !== "void",
      );
      return fulfill(route, {
        data: rows.slice((pageNo - 1) * per, pageNo * per),
        current_page: pageNo,
        last_page: Math.max(1, Math.ceil(rows.length / per)),
        total: rows.length,
      });
    }
    m = path.match(/^billing\/invoices\/([0-9a-f-]+)\/document$/);
    if (m) {
      const inv = INVOICES.find((i) => i.public_id === m![1])!;
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html><head><title>Subscription invoice</title><style>h1{color:#126c51}</style></head><body><main><h1>${inv.number}</h1><p>Total: PKR ${inv.amount}</p></main></body></html>`,
      });
    }
    if (path === "catalog")
      return fulfill(route, {
        plans: [
          {
            id: 2,
            key: "standard",
            name: "Standard",
            description: "Test plan",
            limits: { branches: 3, users: 5, active_skus: 1000 },
            prices: [{ amount: "2500", currency: "PKR" }],
          },
        ],
        payment_methods: [],
      });
    if (path === "payments") return fulfill(route, []);
    if (path === "operations/shifts" && method === "POST") {
      const body = req.postDataJSON() as Body;
      state.shiftPosts.push(body);
      return fail(route, "register", "This register has been deactivated. Choose another register.");
    }
    if (path === "operations/products") return fulfill(route, { data: [], current_page: 1, last_page: 1, total: 0 });
    if (path === "operations/categories") return fulfill(route, []);
    if (path === "devices") return fulfill(route, {});
    return fulfill(route, { message: `Unmocked ${method} ${path}` }, 404);
  });
  return state;
}

test("owner edits a branch, manages registers and stockrooms, and sees delete reasons", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const state = mockApi(page);
  await page.goto("/settings");
  const panel = page.locator("section", { has: page.getByRole("heading", { name: "Branches & registers" }) });
  await expect(panel).toBeVisible();
  const main = panel.getByRole("article", { name: "QA Main Shop" });
  const kiosk = panel.getByRole("article", { name: "QA Kiosk" });
  await expect(main.getByText("Shop 4, Test Market")).toBeVisible();
  await expect(main.getByText("042-0000000")).toBeVisible();
  await expect(kiosk.getByText("No phone recorded.")).toBeVisible();

  // Edit branch: phone change is sent with name and address.
  await main.getByRole("button", { name: "Edit branch QA Main Shop" }).click();
  const edit = page.getByRole("dialog", { name: "Edit branch" });
  await edit.getByLabel("Phone (optional)").fill("042-1111111");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden();
  expect(state.puts.at(-1)).toMatchObject({
    path: `branches/${MAIN}`,
    name: "QA Main Shop",
    address: "Shop 4, Test Market",
    phone: "042-1111111",
  });
  await expect(main.getByText("042-1111111")).toBeVisible();

  // Registers: open shift shown, its switch is locked with the reason; plan usage is shown.
  await expect(main.getByText(/Shift open by Test Cashier Ayesha since/)).toBeVisible();
  await expect(main.getByText("Close the open shift before deactivating this register.")).toBeVisible();
  await expect(main.getByRole("switch", { name: "Counter 1 active" })).toBeDisabled();
  await expect(main.getByText("3 of 4 on your plan (all branches)")).toBeVisible();
  // Stockrooms have no plan limit (null): no usage line there.
  await expect(panel.getByText(/on your plan \(all branches\)/)).toHaveCount(2);

  // Deactivate Counter 2.
  await main.getByRole("switch", { name: "Counter 2 active" }).click();
  await expect(main.getByRole("switch", { name: "Counter 2 active" })).not.toBeChecked();
  expect(state.puts.at(-1)).toEqual({ path: `registers/${R2}`, active: false });
  await expect(main.getByText("2 of 4 on your plan (all branches)")).toBeVisible();

  // Add a register: duplicate name shows the server reason, then a new name works.
  await main.getByRole("button", { name: "Add a register to QA Main Shop" }).click();
  const add = page.getByRole("dialog", { name: "Add a register" });
  await add.getByLabel("Register name").fill("counter 1");
  await add.getByRole("button", { name: "Add" }).click();
  await expect(add.getByText("This branch already has a register with this name.")).toBeVisible();
  await add.getByLabel("Register name").fill("Counter 3");
  await add.getByRole("button", { name: "Add" }).click();
  await expect(add).toBeHidden();
  await expect(main.getByText("Counter 3")).toBeVisible();

  // Rename a register.
  await main.getByRole("button", { name: "Rename Old Till" }).click();
  const rename = page.getByRole("dialog", { name: "Rename register" });
  await rename.getByLabel("Register name").fill("Back Till");
  await rename.getByRole("button", { name: "Save" }).click();
  await expect(rename).toBeHidden();
  expect(state.puts.at(-1)).toEqual({ path: `registers/${R3}`, name: "Back Till" });

  // Stockrooms: add and rename.
  await kiosk.getByRole("button", { name: "Add a stockroom to QA Kiosk" }).click();
  const addRoom = page.getByRole("dialog", { name: "Add a stockroom" });
  await addRoom.getByLabel("Stockroom name").fill("Kiosk back store");
  await addRoom.getByRole("button", { name: "Add" }).click();
  await expect(kiosk.getByText("Kiosk back store")).toBeVisible();
  await kiosk.getByRole("button", { name: "Rename Kiosk stockroom" }).click();
  const renameRoom = page.getByRole("dialog", { name: "Rename stockroom" });
  await renameRoom.getByLabel("Stockroom name").fill("Kiosk shelf");
  await renameRoom.getByRole("button", { name: "Save" }).click();
  await expect(kiosk.getByText("Kiosk shelf")).toBeVisible();

  // Delete: the branch with history explains why; the empty one goes.
  await main.getByRole("button", { name: "Delete branch QA Main Shop" }).click();
  const del = page.getByRole("dialog", { name: "Delete QA Main Shop?" });
  await del.getByRole("button", { name: "Delete branch" }).click();
  await expect(del.getByText(/has sales, shifts or stock history and cannot be deleted/)).toBeVisible();
  await del.getByRole("button", { name: "Cancel" }).click();
  await kiosk.getByRole("button", { name: "Delete branch QA Kiosk" }).click();
  await page.getByRole("dialog", { name: "Delete QA Kiosk?" }).getByRole("button", { name: "Delete branch" }).click();
  await expect(kiosk).toBeHidden();
  expect(state.deletes).toEqual([MAIN, SECOND]);
  // One branch left: deleting it is not offered.
  await expect(main.getByRole("button", { name: "Delete branch QA Main Shop" })).toBeDisabled();
  expect(errors).toEqual([]);
});

test("a view-only member sees branches, registers and stockrooms without controls", async ({ page }) => {
  mockApi(page, { permissions: ["branches.view"] });
  await page.goto("/settings");
  const panel = page.locator("section", { has: page.getByRole("heading", { name: "Branches & registers" }) });
  await expect(panel.getByText("Counter 2")).toBeVisible();
  await expect(panel.getByText("Main stockroom")).toBeVisible();
  await expect(panel.getByRole("button", { name: /Edit branch|Delete branch|Add a register|Add a stockroom|Rename/ })).toHaveCount(0);
  await expect(panel.getByRole("switch")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Add branch" })).toHaveCount(0);
});

test("a member without branch permissions does not see the panel", async ({ page }) => {
  mockApi(page, { permissions: [] });
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Tax defaults" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Branches & registers" })).toHaveCount(0);
});

test("subscription invoices: pills, filter, paging, view/print and download", async ({ page }) => {
  const state = mockApi(page);
  await page.goto("/subscription");
  const panel = page.locator("section", { has: page.getByRole("heading", { name: "Invoices", exact: true }) });
  const table = panel.getByRole("table");
  await expect(table.getByRole("row", { name: /INV-QA-0003/ }).getByText("Overdue")).toBeVisible();
  await expect(table.getByRole("row", { name: /INV-QA-0002/ }).getByText("Paid", { exact: true })).toBeVisible();
  await expect(table.getByRole("row", { name: /INV-QA-0001/ }).getByText("Void")).toBeVisible();
  await expect(table.getByRole("row", { name: /INV-QA-0003/ })).toContainText("2026-12-01 – 2026-12-31");
  await expect(table.getByRole("row", { name: /INV-QA-0003/ })).toContainText("PKR 2,500.00");

  // Paging (10 per page).
  await expect(panel.getByText("Page 1 of 2")).toBeVisible();
  await panel.getByRole("button", { name: "Next" }).click();
  await expect(panel.getByText("Page 2 of 2")).toBeVisible();
  expect(state.invoiceQueries.at(-1)).toContain("page=2");

  // Filter resets to page 1 and sends the status.
  await panel.getByLabel("Status").selectOption("overdue");
  await expect(table.getByRole("row")).toHaveCount(2);
  expect(state.invoiceQueries.at(-1)).toContain("status=overdue");
  expect(state.invoiceQueries.at(-1)).toContain("page=1");

  // View / print in a sandboxed frame.
  await panel.getByRole("button", { name: "View or print invoice INV-QA-0003" }).click();
  const viewer = page.getByRole("dialog", { name: "Invoice INV-QA-0003" });
  await expect(viewer.frameLocator("iframe").getByRole("heading", { name: "INV-QA-0003" })).toBeVisible();
  await expect(viewer.locator("iframe")).toHaveAttribute("sandbox", "allow-same-origin allow-modals");
  const fromViewer = page.waitForEvent("download");
  await viewer.getByRole("button", { name: "Download" }).click();
  expect((await fromViewer).suggestedFilename()).toBe("invoice-INV-QA-0003.html");
  await page.keyboard.press("Escape");

  // Download straight from the row.
  const fromRow = page.waitForEvent("download");
  await panel.getByRole("button", { name: "Download invoice INV-QA-0003" }).click();
  const file = await fromRow;
  expect(file.suggestedFilename()).toBe("invoice-INV-QA-0003.html");

  // Empty state.
  await panel.getByLabel("Status").selectOption("void");
  await expect(panel.getByText("No invoices with this status.")).toBeVisible();
});

test("cashier register picker lists active registers only and refreshes on a register error", async ({ page }) => {
  const state = mockApi(page);
  await page.goto("/pos");
  await page.getByRole("button", { name: "Skip walkthrough" }).click();
  await page.getByRole("button", { name: "Open register shift" }).click();
  const dialog = page.getByRole("dialog", { name: "Open your register" });
  const picker = dialog.getByLabel("Register");
  await expect(picker.locator("option")).toHaveText(["Counter 1", "Counter 2"]);
  const before = state.bootstraps;
  await picker.selectOption({ label: "Counter 2" });
  await dialog.getByRole("button", { name: "Open shift" }).click();
  await expect(dialog.getByText("This register has been deactivated. Choose another register.")).toBeVisible();
  expect(state.shiftPosts.at(-1)).toMatchObject({ branch: MAIN, register: R2 });
  await expect.poll(() => state.bootstraps).toBeGreaterThan(before);
});
