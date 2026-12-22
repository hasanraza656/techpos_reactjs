import { test, expect } from "@playwright/test";
import type { Page, Route } from "@playwright/test";

// Stock count screens against a fully mocked API: no backend data is read or written.
// All ids, names and the e-mail below are fictional test fixtures.
const T = "00000000-0000-4000-8000-0000000000a1";
const U = "00000000-0000-4000-8000-0000000000a2";
const B = "00000000-0000-4000-8000-0000000000a3";
const W = "00000000-0000-4000-8000-0000000000a4";
const C = "00000000-0000-4000-8000-0000000000a5";
const TEA = "00000000-0000-4000-8000-0000000000b1";
const RICE = "00000000-0000-4000-8000-0000000000b2";
const TEA_BARCODE = "896000000001";

type Line = Record<string, unknown> & {
  product: {
    public_id: string;
    name: string;
    type: string;
    sku: string;
    barcode: string | null;
    [key: string]: unknown;
  };
  counted_quantity: string | null;
  expected_quantity: string | null;
  current_quantity: string | null;
};

function mockApi(page: Page, opts: { manager: boolean; blind: boolean }) {
  const permissions = opts.manager
    ? ["inventory.count", "inventory.adjust", "products.view", "products.view_cost"]
    : ["inventory.count"];
  const seeExpected = opts.manager || !opts.blind;
  const state = {
    started: false,
    status: "in_progress" as "in_progress" | "completed",
    puts: [] as { product: string; counted_quantity: string | null }[][],
    starts: [] as Record<string, unknown>[],
    completes: [] as Record<string, unknown>[],
    lines: [
      line(TEA, "Counter Tea", "standard", "TEA-01", TEA_BARCODE, "10.000"),
      line(RICE, "Loose Rice", "weighted", "RICE-01", null, "5.000"),
    ] as Line[],
  };
  function line(
    id: string,
    name: string,
    type: string,
    sku: string,
    barcode: string | null,
    current: string,
  ): Line {
    return {
      product: { public_id: id, name, sku, type, unit: "piece", barcode, category: null },
      expected_quantity: null,
      current_quantity: seeExpected ? current : null,
      counted_quantity: null,
      counted_by: null,
      counted_at: null,
      variance_quantity: null,
      unit_cost: null,
      variance_value: null,
      note: null,
      _current: current,
    };
  }
  const view = (l: Line) => {
    const { _current, ...rest } = l;
    void _current;
    return {
      ...rest,
      expected_quantity: seeExpected ? l.expected_quantity : null,
      current_quantity:
        seeExpected && state.status === "in_progress" ? l.current_quantity : null,
    };
  };
  const progress = () => ({
    total: state.lines.length,
    counted: state.lines.filter((l) => l.counted_quantity !== null).length,
  });
  const detail = () => ({
    public_id: C,
    number: "TP-CNT-261222-TEST",
    status: state.status,
    scope: "all",
    category: null,
    blind: opts.blind,
    warehouse: { public_id: W, name: "Main stockroom" },
    branch: { public_id: B, name: "Main branch" },
    note: null,
    created_by: "Count Manager",
    created_at: "2026-12-22T09:00:00Z",
    completed_at: state.status === "completed" ? "2026-12-22T11:00:00Z" : null,
    cancelled_at: null,
    completion_note: null,
    cancel_reason: null,
    completed_by: state.status === "completed" ? "Count Manager" : null,
    cancelled_by: null,
    progress: progress(),
    can: {
      count: state.status === "in_progress",
      manage: opts.manager && state.status === "in_progress",
      view_cost: opts.manager,
      see_expected: seeExpected || state.status === "completed",
    },
    summary: seeExpected
      ? {
          ...progress(),
          uncounted: progress().total - progress().counted,
          with_variance: 1,
          surplus_quantity: "0.000",
          shortage_quantity: "-8.000",
          surplus_value: "0.0000",
          shortage_value: "-480.0000",
          net_value: "-480.0000",
        }
      : { ...progress(), uncounted: progress().total - progress().counted },
  });
  const page1 = <X>(data: X[]) => ({
    data,
    current_page: 1,
    last_page: 1,
    total: data.length,
  });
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
          name: "Count Manager",
          email: "count-manager@example.test",
          is_superadmin: false,
          email_verified_at: "2026-01-01T00:00:00Z",
        },
        tenants: [{ public_id: T, name: "QA Store", status: "active", is_owner: true }],
      });
    if (path === "business")
      return fulfill(route, {
        tenant: { public_id: T, name: "QA Store", timezone: "Asia/Karachi", locale: "en", currency: "PKR" },
        permissions: opts.manager ? ["products.view", "products.view_cost"] : [],
        plan: { id: 1, key: "basic", name: "Basic", description: "", limits: { branches: 1 }, prices: [{ amount: "0", currency: "PKR" }] },
        subscription: { ends_at: null, status: "active" },
        branches: [{ public_id: B, name: "Main branch", address: null }],
        onboarding: { step: 5, completed_at: "2026-01-01T00:00:00Z" },
      });
    if (path === "operations/bootstrap")
      return fulfill(route, {
        branches: [{ public_id: B, name: "Main branch", permissions }],
        warehouses: [{ public_id: W, name: "Main stockroom", branch: B }],
        registers: [],
        shift: null,
        currency: "PKR",
        timezone: "Asia/Karachi",
        modules: { pos: true, inventory: true, offline_basic: true },
      });
    if (path === "operations/categories") return fulfill(route, []);
    if (path === "operations/stock-counts" && method === "GET")
      return fulfill(
        route,
        page1(
          state.started || !opts.manager
            ? [
                {
                  ...detail(),
                  can: undefined,
                  summary: undefined,
                  branch: undefined,
                },
              ]
            : [],
        ),
      );
    if (path === "operations/stock-counts" && method === "POST") {
      state.starts.push(req.postDataJSON());
      state.started = true;
      return fulfill(route, detail(), 201);
    }
    if (path === `operations/stock-counts/${C}`) return fulfill(route, detail());
    if (path === `operations/stock-counts/${C}/lines` && method === "GET") {
      const filter = url.searchParams.get("filter");
      const rows = state.lines.filter((l) =>
        filter === "counted"
          ? l.counted_quantity !== null
          : filter === "uncounted"
            ? l.counted_quantity === null
            : filter === "variance"
              ? l.counted_quantity !== null && l.counted_quantity !== l.expected_quantity
              : true,
      );
      return fulfill(route, page1(rows.map(view)));
    }
    if (path === `operations/stock-counts/${C}/lines` && method === "PUT") {
      const body = req.postDataJSON() as {
        lines: { product: string; counted_quantity: string | null }[];
      };
      state.puts.push(body.lines);
      for (const change of body.lines) {
        const l = state.lines.find((x) => x.product.public_id === change.product)!;
        if (change.counted_quantity === null) {
          l.counted_quantity = null;
          l.expected_quantity = null;
        } else {
          if (l.counted_quantity === null) l.expected_quantity = String(l._current);
          l.counted_quantity = change.counted_quantity;
        }
      }
      return fulfill(route, {
        lines: body.lines.map((c) =>
          view(state.lines.find((x) => x.product.public_id === c.product)!),
        ),
        progress: progress(),
      });
    }
    if (path === `operations/stock-counts/${C}/lookup`) {
      const code = url.searchParams.get("code");
      const l = state.lines.find((x) => x.product.barcode === code);
      return fulfill(
        route,
        l
          ? {
              line: view(l),
              product: { public_id: l.product.public_id, name: l.product.name, sku: l.product.sku, type: l.product.type, track_stock: true },
            }
          : { line: null, product: null },
      );
    }
    if (path === `operations/stock-counts/${C}/complete`) {
      state.completes.push(req.postDataJSON());
      state.status = "completed";
      return fulfill(route, detail());
    }
    if (path === "devices") return fulfill(route, {});
    return fulfill(route, { message: `Unmocked ${method} ${path}` }, 404);
  });
  return state;
}

test("manager starts a count, scans, enters a weighed quantity and completes", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const state = mockApi(page, { manager: true, blind: false });
  await page.goto("/stock-counts");
  await expect(page.getByRole("link", { name: "Stock count", exact: true })).toBeVisible();
  await expect(page.getByText("No stock counts yet.")).toBeVisible();

  await page.getByRole("button", { name: "Start count" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Blind count — hide system quantities from counters", { exact: false }).check();
  await dialog.getByRole("button", { name: "Start count" }).click();
  await expect(page.getByRole("heading", { name: "TP-CNT-261222-TEST" })).toBeVisible();
  expect(state.starts).toHaveLength(1);
  expect(state.starts[0]).toMatchObject({ branch: B, warehouse: W, scope: "all", blind: true, note: null });
  expect(String(state.starts[0].idempotency_key)).toMatch(/^[0-9a-f-]{36}$/);

  // Scan the barcode twice: a standard item goes 1 → 2, saved with set semantics.
  const scan = page.getByLabel("Scan barcode or search products");
  await expect(scan).toBeFocused();
  const firstPut = page.waitForResponse((r) => r.request().method() === "PUT" && r.url().includes("/lines"));
  await scan.fill(TEA_BARCODE);
  await scan.press("Enter");
  await firstPut;
  await expect(page.getByText("All changes saved")).toBeVisible();
  expect(state.puts.at(-1)).toEqual([{ product: TEA, counted_quantity: "1.000" }]);
  await expect(scan).toBeFocused();
  const secondPut = page.waitForResponse((r) => r.request().method() === "PUT" && r.url().includes("/lines"));
  await scan.fill(TEA_BARCODE);
  await scan.press("Enter");
  await secondPut;
  await expect(page.getByText("Counter Tea: 2 counted")).toBeVisible();
  expect(state.puts.at(-1)).toEqual([{ product: TEA, counted_quantity: "2.000" }]);

  // Unknown code: inline error, nothing saved.
  await scan.fill("NOPE-404");
  await scan.press("Enter");
  await expect(page.getByText("No product with barcode or SKU “NOPE-404”.")).toBeVisible();

  // Standard products reject decimals locally; weighted accept 3 dp.
  const putsBefore = state.puts.length;
  await page.getByRole("textbox", { name: "Counted quantity of Counter Tea" }).first().fill("1.5");
  await expect(page.getByText("This product is counted in whole units.").first()).toBeVisible();
  const ricePut = page.waitForResponse((r) => r.request().method() === "PUT" && r.url().includes("/lines"));
  await page.getByRole("textbox", { name: "Counted quantity of Loose Rice" }).fill("2.5");
  await ricePut;
  expect(state.puts.length).toBe(putsBefore + 1);
  expect(state.puts.at(-1)).toEqual([{ product: RICE, counted_quantity: "2.500" }]);
  // Fix the invalid entry so review is allowed (back to the saved value).
  const teaInput = page.getByRole("textbox", { name: "Counted quantity of Counter Tea" }).first();
  await teaInput.fill("2");
  await teaInput.blur();
  await expect(page.getByText("This product is counted in whole units.")).toHaveCount(0);

  await page.getByRole("button", { name: "Review & complete" }).click();
  const review = page.getByRole("dialog");
  await expect(review.getByText("With a difference")).toBeVisible();
  await review.getByRole("button", { name: "Complete count & update stock" }).click();
  await expect(page.getByText(/Completed .* by Count Manager/)).toBeVisible();
  expect(state.completes).toHaveLength(1);
  expect(state.completes[0]).toMatchObject({ note: null });
  expect(String(state.completes[0].idempotency_key)).toMatch(/^[0-9a-f-]{36}$/);
  await expect(page.getByRole("button", { name: "Print variance report" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("blind count hides system quantities from a counter without adjust rights", async ({
  page,
}) => {
  mockApi(page, { manager: false, blind: true });
  await page.goto("/stock-counts");
  await expect(page.getByRole("button", { name: "Start count" })).toHaveCount(0);
  await page.getByRole("link", { name: "Open count TP-CNT-261222-TEST" }).click();
  await expect(page.getByText("Blind count", { exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Counted" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "System" })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Difference" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Differences" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Review & complete" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cancel count" })).toHaveCount(0);
});
