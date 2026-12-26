import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";
import { expectRowsAboveFold } from "./helpers/phone-first-record";

/**
 * How many records a phone shows at once in the lists of partners, equipment,
 * production, the warehouse and purchasing: six whole rows at 390x800, five on
 * the recipes, where each carries a line on its ingredients and a button. JSDOM
 * has no layout, so only a browser can count them.
 *
 * Each list is searched for this run's own seven records, so the rest of the
 * organization does not decide what is measured.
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
      await page.getByRole("button", { name: supplierOf(tag) }).click();
    },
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
});
