import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";
import { expectRowsAboveFold } from "./helpers/phone-first-record";

/**
 * How many records a phone shows at once in the lists of partners, equipment,
 * production, stock and the rest: six whole rows at 390x800, five on the
 * production recipes, where each carries a line on its ingredients and a
 * button. JSDOM has no layout, so only a browser can count them.
 *
 * The first lists are searched for this run's own seven records, the others are
 * answered with seven fixed ones, so the rest of the organization does not
 * decide what is measured.
 */
const HOW_MANY = [1, 2, 3, 4, 5, 6, 7];

interface PhoneListCase {
  path: string;
  rows: number;
  tab?: string;
  /** What has to be chosen before the screen has a list. */
  open?: (page: Page, tag: string) => Promise<void>;
}

/** The supplier of the prices, named so that a search for the tag skips it. */
const supplierOf = (tag: string) => `Mill ${[...tag].reverse().join("-")}`;

/** Far enough ahead that no row is drawn as expiring. */
const EXPIRY = new Date(Date.now() + 1500 * 86_400_000)
  .toISOString()
  .slice(0, 10);

const LISTS: PhoneListCase[] = [
  { path: "/partners", rows: 6 },
  { path: "/equipment/assets", rows: 6 },
  { path: "/equipment/locations", rows: 6 },
  { path: "/equipment/categories", rows: 6 },
  { path: "/equipment/my", rows: 6 },
  { path: "/equipment/campaigns", rows: 6 },
  { path: "/equipment/templates", tab: "Equipment Models", rows: 6 },
  { path: "/equipment/templates", rows: 6 },
  { path: "/maker", rows: 5 },
  { path: "/maker/production", rows: 6 },
  { path: "/warehouse/history", rows: 6 },
  { path: "/warehouse/templates", rows: 6 },
  { path: "/warehouse/putaway-rules", rows: 6 },
  { path: "/purchase-orders", rows: 6 },
  { path: "/purchase-orders/templates", rows: 6 },
  { path: "/purchase-orders/reorder-rules", rows: 6 },
  {
    path: "/purchase-orders/pricelist",
    rows: 6,
    open: async (page, tag) => {
      await page.locator("#pricelist-supplier").click();
      await page.getByPlaceholder("Search suppliers…").fill(supplierOf(tag));
      await page.getByRole("option", { name: supplierOf(tag) }).click();
    },
  },
];

const id = (n: number, kind = 0) =>
  `0000000${n}-0000-4000-8000-00000000000${kind}`;
const day = (n: number) => `2026-12-1${n}T10:00:00Z`;
// Ahead of the clock, so that an open order is never drawn as late.
const inTwoWeeks = new Date(Date.now() + 14 * 86_400_000)
  .toISOString()
  .slice(0, 10);
const listOf = (items: unknown[]) => ({
  items,
  total: items.length,
  limit: 200,
  offset: 0,
  has_more: false,
  total_capped: false,
});

/** Lists filled by the browser: the address each one reads, and its records. */
const ANSWERED: {
  path: string;
  url: string;
  json: unknown;
  /** Where a list holds more than the six. */
  rows?: number;
}[] = [
  {
    path: "/recipes",
    url: "**/api/v1/recipes?*",
    json: listOf(
      HOW_MANY.map((n) => ({
        id: id(n),
        name: `Tomato soup ${n}`,
        description: null,
        servings: 4,
        prep_time_minutes: 15,
        image_url: null,
        tags: null,
        is_favorite: false,
        created_at: day(n),
        source_url: null,
        ingredients_total: 2,
        ingredients_linked: 1,
        ingredients_available: 0,
        ingredients_incomparable: 1,
        incomparable_names: ["Flour"],
        missing_names: ["Milk"],
        match_percentage: 0,
      })),
    ),
  },
  {
    path: "/recipes/meal-planner",
    url: "**/api/v1/recipes/meal-plans*",
    json: listOf(
      HOW_MANY.map((n) => ({
        id: id(n),
        name: `Week ${n}`,
        start_date: `2026-12-0${n}`,
        end_date: `2026-12-1${n}`,
        enabled_slots: ["LUNCH"],
        default_servings: 2,
        shopping_list_id: id(n, 1),
        entry_count: n,
        created_at: day(n),
        updated_at: day(n),
      })),
    ),
  },
  {
    path: "/recipes/unlinked-ingredients",
    url: "**/api/v1/recipes/ingredients/unlinked*",
    json: {
      ...listOf(
        HOW_MANY.map((n) => ({
          id: id(n),
          recipe_id: id(n, 1),
          recipe_name: "Chicken curry with jasmine rice",
          name: `Coconut milk ${n}`,
          match_name: `coconut milk ${n}`,
          quantity: "400",
          uom_symbol: "ml",
        })),
      ),
      ingredient_total: HOW_MANY.length,
    },
  },
  {
    path: "/rentals/bookings",
    url: "**/api/v1/rentals/bookings*",
    json: listOf(
      HOW_MANY.map((n) => ({
        id: id(n),
        status: "RESERVED",
        is_late: false,
        late_minutes: 0,
        borrower_name: `Photo club ${n}`,
        borrower_kind: "partner",
        starts_at: day(n),
        ends_at: day(n + 1),
        units_count: 3,
        summary: "Projector 4K ×2, Portable screen 180 cm",
      })),
    ),
  },
  {
    path: "/rentals/kits",
    url: "**/api/v1/rentals/kits",
    json: HOW_MANY.map((n) => ({
      id: id(n),
      name: `Conference set ${n}`,
      code: `KIT-AAAA111${n}`,
      member_count: 3,
      summary: "Projector 4K ×2, Camera A7",
      note: null,
    })),
  },
  {
    path: "/rentals/blocks",
    url: "**/api/v1/rentals/blocks*",
    json: listOf(
      HOW_MANY.map((n) => ({
        id: id(n),
        item_id: id(n, 1),
        item_name: `Projector 4K #${n}`,
        item_serial_number: `PRJ-${n}`,
        reason: "Cleaning and a new lamp",
        starts_at: day(n),
        ends_at: day(n + 1),
        source: "MANUAL",
      })),
    ),
  },
  {
    path: "/sales/orders",
    url: "**/api/v1/sales/orders?*",
    json: {
      ...listOf(
        HOW_MANY.map((n) => ({
          id: id(n),
          number: `SO/2026/00${n}`,
          status: "CONFIRMED",
          urgent: false,
          shipping_state: "confirmed",
          payment_state: "unpaid",
          origin: "typed",
          partner_id: id(n, 1),
          partner_name: `Photo club ${n}`,
          promised_date: inTwoWeeks,
          fulfillment: "delivery",
          customer_reference: `PO/${n}`,
          currency: null,
          total_gross: "1180.80",
          owed_now: "0.00",
          late: false,
          created_at: day(n),
          lines: [
            { name: "Portable screen", quantity: "8.000", unit: null },
            { name: "Projector 4K", quantity: "2.000", unit: null },
          ],
        })),
      ),
      next_cursor: null,
    },
  },
  {
    path: "/settings/audit-log",
    rows: 9,
    url: "**/api/v1/audit-log?*",
    json: {
      ...listOf(
        [...HOW_MANY, 8, 9].map((n) => ({
          id: id(n),
          organization_id: id(1, 2),
          user_id: id(n, 1),
          user_email: "admin@example.com",
          action: "UPDATE",
          target_type: "document",
          target_id: id(n, 3),
          snapshot: {
            number: `IN/2026/00${n}`,
            before: { quantity: 1 },
            after: { quantity: 3 },
          },
          reason: null,
          meta_data: null,
          created_at: day(n),
        })),
      ),
      next_cursor: null,
    },
  },
  {
    path: "/settings/roles",
    url: "**/api/v1/roles?*",
    json: listOf(
      HOW_MANY.map((n) => ({
        id: id(n),
        organization_id: id(1, 2),
        name: `Storekeeper ${n}`,
        permissions: ["items:read", "warehouse:read", "sales:read"],
        is_system: false,
        created_at: day(n),
        member_count: n,
      })),
    ),
  },
];

test.describe("Phone lists: six ordinary records on one screen", () => {
  test.describe.configure({ mode: "default" });

  let api: ApiHelper;
  let token: string;
  let tag: string;
  const cleanup: (() => Promise<unknown>)[] = [];

  test.beforeAll(async ({ playwright, baseURL }) => {
    cleanup.length = 0;
    const requestContext = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(requestContext);
    token = (await api.login(ADMIN_EMAIL, ADMIN_PASSWORD)).access_token;
    await api.enableAllModules(token);
    tag = Math.random().toString(36).slice(2, 7);

    const flour = await api.createProductTemplate(token, {
      name: `Flour ${tag}`,
    });
    const depot = await api.createStorage(token, { name: `Depot ${tag}` });
    const mill = await api.createPartner(token, {
      name: supplierOf(tag),
      type: "SUPPLIER",
      email: `${[...tag].reverse().join("-")}@mill.example.com`,
    });
    cleanup.push(
      () => api.deleteStorage(token, depot.id),
      () => api.deletePartner(token, mill.id),
    );
    const seedOne = async (n: number) => {
      const place = await api.createStorage(token, {
        name: `Shelf ${tag} ${n}`,
        context_tag: "equipment",
      });
      const category = await api.createCategory(token, {
        name: `Tools ${tag} ${n}`,
        context_tag: "equipment",
      });
      const partner = await api.createPartner(token, {
        name: `Shop ${tag} ${n}`,
        type: "SUPPLIER",
        email: `shop${n}@${tag}.example.com`,
      });
      const asset = await api.createEquipmentItem(token, {
        name: `Drill ${tag} ${n}`,
        quantity: 1,
        location_id: place.id,
        category_id: category.id,
        serial_number: `SN-${tag}-${n}`,
      });
      const assignment = await api.checkoutAsset(token, {
        item_id: asset.id,
        assigned_to_name: "Admin",
        assigned_to_email: ADMIN_EMAIL,
      });
      const model = await api.createModel(token, { name: `Saw ${tag} ${n}` });
      const campaign = await api.createCampaign(token, {
        name: `Check ${tag} ${n}`,
        deadline: new Date(Date.now() + 7 * 86_400_000)
          .toISOString()
          .slice(0, 10),
      });
      const cake = await api.createProductTemplate(token, {
        name: `Cake ${tag} ${n}`,
      });
      const recipe = await api.createMakerRecipe(token, {
        output_template_id: cake.id,
        name: `Cake ${tag} ${n}`,
      });
      await api.createBomLine(token, {
        recipe_id: recipe.id,
        child_template_id: flour.id,
        qty_per_batch: "1",
        unit: "pcs",
      });
      const run = await api.createProductionOrder(token, {
        output_template_id: cake.id,
        planned_qty: 3,
        output_location_id: place.id,
        confirm_shortage: true,
      });
      // What the warehouse and purchasing lists hold: a receipt that is done,
      // an order, a rule of each kind, a price and a template of each module.
      const receipt = await api.createDocument(token, {
        type: "IN",
        partner_id: partner.id,
        target_location_id: depot.id,
        lines: [{ product_template_id: cake.id, expected_quantity: 4 }],
      });
      await api.confirmDocument(token, receipt.id);
      await api.completeDocument(token, receipt.id);
      const order = await api.createPurchaseOrder(token, {
        partner_id: partner.id,
        scheduled_date: new Date(Date.now() + 7 * 86_400_000)
          .toISOString()
          .slice(0, 10),
        notes: `For ${tag} ${n}`,
        lines: [
          {
            product_template_id: cake.id,
            name: `Cake ${tag} ${n}`,
            quantity_ordered: 12,
            unit_price: 850,
          },
        ],
      });
      const extras: [url: string, data: Record<string, unknown>][] = [
        [
          "/api/v1/warehouse/putaway-rules",
          { product_template_id: cake.id, target_location_id: depot.id },
        ],
        [
          // Less than the receipt brought, so no alert stands above the rules.
          "/api/v1/purchase-orders/reorder-rules",
          {
            product_template_id: cake.id,
            location_id: depot.id,
            min_quantity: 1,
            max_quantity: 10,
          },
        ],
        [
          "/api/v1/purchase-orders/pricelist",
          {
            partner_id: mill.id,
            product_template_id: cake.id,
            unit_price: "2.50",
            currency: "USD",
            valid_from: new Date().toISOString().slice(0, 10),
          },
        ],
        ...["equipment", "warehouse", "purchase_orders"].map(
          (module): [string, Record<string, unknown>] => [
            `/api/v1/${module.replace("_", "-")}/templates`,
            {
              name: `Protocol ${tag} ${n}`,
              module,
              body_html: "<p>Signed</p>",
            },
          ],
        ),
      ];
      const made = await Promise.all(
        extras.map(async ([url, data]) => {
          const { id } = await api.postJson(token, url, data);
          return () => api.deletePath(token, `${url}/${id}`);
        }),
      );
      // Run last to first: what lies in a place goes before the place.
      cleanup.push(
        () => api.deleteStorage(token, place.id),
        () => api.deleteCategory(token, category.id),
        () => api.deletePartner(token, partner.id),
        () => api.deleteItem(token, asset.id),
        () => api.checkinAsset(token, assignment.id),
        () => api.deleteModel(token, model.id),
        () => api.deleteCampaign(token, campaign.id),
        () => api.cancelProductionOrder(token, run.id),
        () => api.cancelPurchaseOrder(token, order.id),
        ...made,
      );
    };
    await Promise.all(HOW_MANY.map(seedOne));
  });

  test.afterAll(async () => {
    for (const undo of cleanup.reverse()) await undo().catch(() => {});
  });

  for (const { path, tab, open, rows } of LISTS) {
    test(`${path}${tab ? ` (${tab})` : ""}: ${rows} whole rows`, async ({
      page,
      authenticatedPage,
    }) => {
      await page.setViewportSize({ width: 390, height: 800 });
      await page.goto(path);
      if (tab) await page.getByRole("tab", { name: tab }).click();
      await open?.(page, tag);
      const main = page.getByRole("main");
      await main.getByRole("textbox").first().fill(tag);
      const listed = main
        .getByRole("listitem")
        .filter({ has: page.getByRole("heading", { level: 3 }) });
      await expect(listed.filter({ hasText: tag })).toHaveCount(
        HOW_MANY.length,
        { timeout: 15000 },
      );
      await expect(listed).toHaveCount(HOW_MANY.length);
      await expectRowsAboveFold(page, path, listed, rows);
    });
  }

  for (const { path, url, json, rows = 6 } of ANSWERED) {
    test(`${path}: ${rows} whole rows`, async ({ page, authenticatedPage }) => {
      await page.route(url, (route) => route.fulfill({ json }));
      await page.setViewportSize({ width: 390, height: 800 });
      await page.goto(path);
      const listed = page
        .getByRole("main")
        .getByRole("listitem")
        .filter({ has: page.getByRole("heading", { level: 3 }) });
      await expect(listed).toHaveCount(Math.max(HOW_MANY.length, rows), {
        timeout: 15000,
      });
      await expectRowsAboveFold(page, path, listed, rows);
    });
  }

  test("/recipes/ingredient-data: 6 whole rows in every tab", async ({
    page,
    authenticatedPage,
  }) => {
    await page.route("**/api/v1/recipes/meal-plans/exclusions*", (route) =>
      route.fulfill({
        json: listOf(
          HOW_MANY.map((n) => ({
            id: id(n),
            name: `Salt ${n}`,
            template_barcode: `590000000001${n}`,
          })),
        ),
      }),
    );
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/recipes/ingredient-data");
    const listed = page
      .getByRole("tabpanel")
      .getByRole("listitem")
      .filter({ has: page.getByRole("heading", { level: 3 }) });
    // The first two tabs hold the dictionary the system comes with.
    for (const tab of [
      "Ingredient Defaults",
      "Unit Conversions",
      "Always at Home",
    ]) {
      await page.getByRole("tab", { name: tab }).click();
      await expect(listed.nth(6)).toBeVisible({ timeout: 15000 });
      await expectRowsAboveFold(page, tab, listed, 6);
    }
  });

  test("/apps: 6 whole rows", async ({ page, authenticatedPage }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/apps");
    const listed = page
      .getByRole("main")
      .getByRole("listitem")
      .filter({ has: page.getByRole("heading", { level: 3 }) });
    await expect(listed.nth(6)).toBeVisible({ timeout: 15000 });
    await expectRowsAboveFold(page, "/apps", listed, 6);
  });
});

/**
 * The lists of stock. Not all of them can be searched, so each is asked for
 * this run's records in its own way: by the search, by the place in the
 * address, or, where the newest come first, by their names alone.
 */
const STOCK_LISTS: {
  name: string;
  path: (seeded: Seeded) => string;
  /** What this run's records are called, where the list can be searched. */
  search?: string;
  testId: string;
  /** Measured in these besides English: longer words wrap a row taller. */
  languages?: string[];
}[] = [
  {
    name: "stock movements",
    path: ({ depot }) => `/inventory/moves?location=${depot}`,
    testId: "move-phone-list",
  },
  {
    name: "batches",
    path: () => "/inventory/lots",
    testId: "lot-cards",
  },
  {
    name: "categories",
    path: () => "/inventory/categories",
    search: "Grain",
    testId: "category-phone-list",
  },
  {
    name: "labels",
    path: () => "/inventory/labels",
    testId: "label-phone-list",
  },
  {
    name: "archived products",
    path: () => "/inventory/items/archived",
    search: "Oats",
    testId: "archived-phone-list",
  },
  {
    name: "stock takes",
    path: () => "/inventory/stock-takes",
    testId: "stock-take-phone-list",
  },
  {
    name: "stock take report",
    path: ({ finished }) => `/inventory/stock-takes/${finished}/report`,
    testId: "report-phone-list",
    languages: ["de", "pl"],
  },
  {
    name: "report of a count over shelves",
    path: ({ overShelves }) => `/inventory/stock-takes/${overShelves}/report`,
    testId: "report-phone-list",
    languages: ["de", "pl"],
  },
  {
    name: "stock on a date",
    path: () => "/inventory/stock/as-of",
    search: "Barley",
    testId: "stock-as-of-phone-list",
  },
];

interface Seeded {
  tag: string;
  /** The place all of the run's stock is in. */
  depot: string;
  /** The stock take whose lines were all counted. */
  finished: string;
  /** The same, of a place whose stock lies two levels of shelves below it. */
  overShelves: string;
}

test.describe("Phone lists of stock: six ordinary records on one screen", () => {
  test.describe.configure({ mode: "default" });

  let seeded: Seeded;
  const cleanup: (() => Promise<unknown>)[] = [];

  test.beforeAll(async ({ playwright, baseURL }) => {
    cleanup.length = 0;
    const requestContext = await playwright.request.newContext({ baseURL });
    const api = new ApiHelper(requestContext);
    const { access_token: token } = await api.login(
      ADMIN_EMAIL,
      ADMIN_PASSWORD,
    );
    await api.enableAllModules(token);
    const tag = Math.random().toString(36).slice(2, 7).toUpperCase();
    // As long as a storage's name gets: the report's lines carry words too.
    const depot = await api.createStorage(token, {
      name: `Dry goods depot ${tag}`,
    });
    cleanup.push(() => api.deleteStorage(token, depot.id));

    const seedOne = async (n: number) => {
      const shelf = await api.createStorage(token, {
        name: `Shelf ${tag} ${n}`,
      });
      const category = await api.createCategory(token, {
        name: `Grain ${tag} ${n}`,
      });
      const stocked = await api.createItem(token, {
        name: `Barley ${tag} ${n}`,
        quantity: 10,
        location_id: depot.id,
        category_id: category.id,
        expiry_date: EXPIRY,
      });
      const archived = await api.createItem(token, {
        name: `Oats ${tag} ${n}`,
        quantity: 2,
        location_id: shelf.id,
        category_id: category.id,
      });
      await api.deleteItem(token, archived.id, "DAMAGED");
      // Run last to first: what a category holds goes before the category.
      cleanup.push(
        () => api.deleteStorage(token, shelf.id),
        () => api.deleteCategory(token, category.id),
        () => api.purgeItem(token, archived.id),
        () => api.removeItemForGood(token, stocked.id),
      );
      return shelf.id;
    };
    const shelves = await Promise.all(HOW_MANY.map(seedOne));

    // A report's line names the shelf it lay on where that is not the place
    // the count was of.
    const store = await api.createStorage(token, {
      name: `Dry goods store ${tag}`,
    });
    cleanup.push(() => api.deleteStorage(token, store.id));
    const rack = await api.createStorage(token, {
      name: `Dry goods rack by the door ${tag}`,
      parent_id: store.id,
    });
    cleanup.push(() => api.deleteStorage(token, rack.id));
    await Promise.all(
      HOW_MANY.map(async (n) => {
        const bin = await api.createStorage(token, {
          name: `Upper shelf ${tag} B${n}`,
          parent_id: rack.id,
        });
        const rye = await api.createItem(token, {
          name: `Rye ${tag} ${n}`,
          quantity: 10,
          location_id: bin.id,
          expiry_date: EXPIRY,
        });
        cleanup.push(
          () => api.deleteStorage(token, bin.id),
          () => api.removeItemForGood(token, rye.id),
        );
      }),
    );

    const labels = await api.generateLabels(token, HOW_MANY.length, tag);
    cleanup.push(
      ...labels.map((label) => () => api.deleteLabel(token, label.id)),
    );

    // A batch is a record of its own only once goods are received under it.
    const supplier = await api.createPartner(token, {
      name: `Mill ${tag}`,
      type: "SUPPLIER",
    });
    const malt = await api.createProductTemplate(token, {
      name: `Malt ${tag}`,
    });
    const receipt = await api.createDocument(token, {
      type: "IN",
      partner_id: supplier.id,
      target_location_id: shelves[0],
      lines: HOW_MANY.map((n) => ({
        product_template_id: malt.id,
        expected_quantity: 5,
        batch_number: `LOT-${tag}-${n}`,
        expiry_date: EXPIRY,
      })),
    });
    await api.confirmDocument(token, receipt.id);
    await api.completeDocument(token, receipt.id);

    // A place is counted once at a time: the depot, the store, five shelves.
    const takes = await Promise.all(
      [depot.id, store.id, ...shelves.slice(2)].map((place, n) =>
        api.createStockTake(token, {
          name: `Count ${tag} ${n}`,
          location_id: place,
        }),
      ),
    );
    cleanup.push(
      ...takes.map((take) => () => api.deleteStockTake(token, take.id)),
    );
    const [finished, overShelves] = takes;
    for (const take of [finished, overShelves]) {
      const lines = await api.getStockTakeItems(token, take.id);
      await api.bulkCountStockTakeItems(
        token,
        take.id,
        lines.map((line) => ({
          item_id: String(line.id),
          counted_quantity: 9,
          // The longest reason in Polish.
          discrepancy_reason_code: "MISCOUNT",
        })),
      );
      await api.completeStockTake(token, take.id, false);
    }
    seeded = {
      tag,
      depot: depot.id,
      finished: finished.id,
      overShelves: overShelves.id,
    };
  });

  test.afterAll(async () => {
    for (const undo of cleanup.reverse()) await undo().catch(() => {});
  });

  const MEASURED = STOCK_LISTS.flatMap((list) =>
    [undefined, ...(list.languages ?? [])].map((language) => ({
      ...list,
      language,
    })),
  );

  for (const { name, path, search, testId, language } of MEASURED) {
    const shown = language ? `${name} in ${language}` : name;
    test(`${shown}: 6 whole rows`, async ({ page, authenticatedPage }) => {
      await page.setViewportSize({ width: 390, height: 800 });
      // The account's own language wins over the browser's, and the account is
      // shared with the other specs: only this page's answer is changed.
      if (language)
        await page.route("**/api/v1/auth/me", async (route) => {
          const response = await route.fetch();
          await route.fulfill({
            response,
            json: { ...(await response.json()), preferred_language: language },
          });
        });
      await page.goto(path(seeded));
      if (search)
        await page
          .getByRole("main")
          .getByRole("textbox")
          .first()
          .fill(`${search} ${seeded.tag}`);
      const listed = page.getByTestId(testId).getByRole("listitem");
      const ours = listed.filter({ hasText: seeded.tag });
      await expect(ours).toHaveCount(HOW_MANY.length, { timeout: 15000 });
      if (language)
        await expect(page.locator("html")).toHaveAttribute("lang", language);
      await expectRowsAboveFold(page, shown, ours, 6, listed.first());
    });
  }
});
