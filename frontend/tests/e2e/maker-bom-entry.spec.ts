import { test, expect, type APIRequestContext } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";
import { openProductCard } from "./helpers/product-card";

/**
 * BoM entry UX: from an item's edit modal, the maker module surfaces a
 * "Formula" button (item_edit_extra slot) that takes the operator to the
 * formula for that product — no UUID paste needed.
 *
 * Two destinations, because a product may not have a formula yet. The
 * button opens the catalog's create sheet on that product; it does not
 * deep-link into `/maker/bom?parent=`, a route that no longer exists.
 */
test.describe("Maker — BoM entry from item view", () => {
  let api: ApiHelper;
  let ctx: APIRequestContext;
  let token: string;

  test.beforeAll(async ({ playwright, baseURL }) => {
    ctx = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(ctx);
    const auth = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    token = auth.access_token;
    await api.enableAllModules(token);
  });

  test.afterAll(async () => {
    await ctx.dispose();
  });

  /** An item backed by its own product template, visible in the items list. */
  async function seedItem(label: string) {
    const stamp = Date.now();
    const storage = await api.createStorageIdempotent(token, {
      name: `E2E-BoMEntry-Store-${stamp}`,
    });
    const name = `E2E-BoMEntry-${label}-${stamp}`;
    const template = await api.createProductTemplate(token, { name });
    await api.createItemForTemplate(token, {
      name,
      template_id: template.id,
      location_id: storage.id,
      quantity: 3,
    });
    return { name, templateId: template.id };
  }

  /** Open the item's edit dialog and press the maker slot button. */
  async function clickEntryLink(
    page: import("@playwright/test").Page,
    itemName: string,
  ) {
    await page.goto("/inventory/items");
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});

    const itemNameCell = page
      .getByTestId("item-name")
      .filter({ hasText: itemName });
    await expect(itemNameCell).toBeVisible({ timeout: 15000 });
    const card = await openProductCard(page, itemName);
    await card.getByRole("button", { name: "Edit product" }).click();
    await page.getByRole("button", { name: /^More details/ }).click();

    const entryLink = page.getByTestId("maker-bom-entry-link");
    await expect(entryLink).toBeVisible({ timeout: 5000 });
    await entryLink.click();
  }

  test("product without a formula: lands on the new recipe page with it chosen", async ({
    page,
    authenticatedPage,
  }) => {
    const { name } = await seedItem("New");

    await clickEntryLink(page, name);

    await expect(page).toHaveURL(/\/maker\/recipes\/new$/, { timeout: 10000 });

    // The page opens on this product: what is being made is already chosen.
    await expect(page.getByTestId("maker-new-recipe-product")).toHaveText(
      name,
      { timeout: 10000 },
    );

    // And it saves a recipe for that product, ending on its page. The
    // product is counted, not weighed: how many a batch makes is asked.
    await page.getByTestId("maker-new-recipe-pieces").fill("1");
    await page.getByTestId("maker-new-recipe-save").click();
    await expect(page).toHaveURL(/\/maker\/recipes\/[0-9a-f-]{36}$/, {
      timeout: 10000,
    });
  });

  test("product with a formula: goes straight to its formula card", async ({
    page,
    authenticatedPage,
  }) => {
    const { name, templateId } = await seedItem("Existing");
    const recipe = await api.createMakerRecipe(token, {
      output_template_id: templateId,
      name: `${name}-Formula`,
    });
    // The button reads the summary endpoint, which only reports templates
    // that have at least one line.
    const child = await api.createProductTemplate(token, {
      name: `${name}-Child`,
    });
    await api.createBomLine(token, {
      recipe_id: recipe.id,
      child_template_id: child.id,
      qty_per_batch: "1",
      unit: "pcs",
    });

    await clickEntryLink(page, name);

    await expect(page).toHaveURL(new RegExp(`/maker/recipes/${recipe.id}$`), {
      timeout: 10000,
    });

    await api.deleteMakerRecipe(token, recipe.id).catch(() => {});
  });
});
