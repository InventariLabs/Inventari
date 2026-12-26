import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";
import { expectRowsAboveFold } from "./helpers/phone-first-record";

/**
 * How many records a phone shows at once in the lists of partners, equipment,
 * production and stock: six whole rows at 390x800, five on the recipes, where each
 * carries a line on its ingredients and a button. JSDOM has no layout, so only
 * a browser can count them.
 *
 * Each list is searched for this run's own seven records, so the rest of the
 * organization does not decide what is measured.
 */
const HOW_MANY = [1, 2, 3, 4, 5, 6, 7];

/** Far enough ahead that no row is drawn as expiring. */
const EXPIRY = new Date(Date.now() + 1500 * 86_400_000)
  .toISOString()
  .slice(0, 10);

const LISTS = [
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
        deadline: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      });
      const template = await api.postJson(
        token,
        "/api/v1/equipment/templates",
        {
          name: `Protocol ${tag} ${n}`,
          module: "equipment",
          body_html: "<p>Signed</p>",
        },
      );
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
      // Run last to first: what lies in a place goes before the place.
      cleanup.push(
        () => api.deleteStorage(token, place.id),
        () => api.deleteCategory(token, category.id),
        () => api.deletePartner(token, partner.id),
        () => api.deleteItem(token, asset.id),
        () => api.checkinAsset(token, assignment.id),
        () => api.deleteModel(token, model.id),
        () => api.deleteCampaign(token, campaign.id),
        () =>
          api.deletePath(token, `/api/v1/equipment/templates/${template.id}`),
        () => api.cancelProductionOrder(token, run.id),
      );
    };
    await Promise.all(HOW_MANY.map(seedOne));
  });

  test.afterAll(async () => {
    for (const undo of cleanup.reverse()) await undo().catch(() => {});
  });

  for (const { path, tab, rows } of LISTS) {
    test(`${path}${tab ? ` (${tab})` : ""}: ${rows} whole rows`, async ({
      page,
      authenticatedPage,
    }) => {
      await page.setViewportSize({ width: 390, height: 800 });
      await page.goto(path);
      if (tab) await page.getByRole("tab", { name: tab }).click();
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
