import { test, expect, type APIRequestContext } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

/**
 * A formula whose ingredients the records do not hold says so on arrival.
 *
 * The notice names the missing ingredient and offers the two ways out the
 * formula page owns: order it as a draft purchase order, or enter the stock
 * that is on the shelf (quantity and what was paid). Both stay inside production;
 * the record the second one writes clears the notice.
 */
test.describe("Maker — a formula the records cannot cover", () => {
  let api: ApiHelper;
  let ctx: APIRequestContext;
  let token: string;
  let parent: { id: string; name: string };
  let child: { id: string; name: string };
  let recipe: { id: string; name: string };
  let shelf: { id: string; name: string };

  test.beforeAll(async ({ playwright, baseURL }) => {
    ctx = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(ctx);
    const auth = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    token = auth.access_token;
    await api.enableAllModules(token);

    const stamp = `${Date.now()}-w${test.info().workerIndex}`;
    parent = await api.createProductTemplate(token, {
      name: `E2E-Stock-Parent-${stamp}`,
    });
    child = await api.createProductTemplate(token, {
      name: `E2E-Stock-Child-${stamp}`,
    });
    recipe = await api.createMakerRecipe(token, {
      output_template_id: parent.id,
      name: `E2E-Stock-Recipe-${stamp}`,
      batch_yield_qty: "1",
    });
    await api.createBomLine(token, {
      parent_template_id: parent.id,
      child_template_id: child.id,
      qty_per_batch: "1",
      unit: "pcs",
    });
    // The notice, with its way to order, is for a recipe that is in use;
    // before the first batch there is one quiet line.
    shelf = await api.createStorage(token, {
      name: `E2E-Stock-Shelf-${stamp}`,
    });
    await api.createProductionOrder(token, {
      output_template_id: parent.id,
      planned_qty: 1,
      output_location_id: shelf.id,
      confirm_shortage: true,
    });
  });

  test.afterAll(async () => {
    await api.deleteMakerRecipe(token, recipe.id).catch(() => {});
    await api.deleteAllBomLinesForTemplate(token, parent.id).catch(() => {});
    await ctx.dispose();
  });

  test("orders what is missing, then takes the stock the user has", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto(`/maker/recipes/${recipe.id}`);

    const notice = page.getByTestId("maker-recipe-shortage-notice");
    await expect(notice).toBeVisible({ timeout: 10000 });
    await expect(notice.getByText(child.name, { exact: true })).toBeVisible();

    // One click raises the order, and the toast names the document.
    await page.getByTestId("maker-recipe-order-shortage").click();
    await expect(
      page.getByText(/Draft purchase order \S+ created/),
    ).toBeVisible({ timeout: 10000 });

    // The stock that is actually on the shelf: what was bought and what was
    // paid for it. Both start empty — the row names the shortfall, but only
    // the person knows what they have — and the price of one unit is worked
    // out from the two: 20 for 2.50 is 0.125 each, below a grosz or cent.
    await page.getByTestId("maker-recipe-add-stock").click();
    // The place is the person's answer, not the first one in the list.
    await page
      .getByTestId("maker-add-stock-location")
      .selectOption({ label: shelf.name });
    const quantity = page.getByTestId("maker-add-stock-quantity");
    const paid = page.getByTestId("maker-add-stock-paid");
    await expect(quantity).toHaveValue("");
    await expect(paid).toHaveValue("");
    await quantity.fill("20");
    await paid.fill("2.50");
    await expect(page.getByTestId("maker-add-stock-rate")).toContainText(
      "0.125",
    );
    await page.getByTestId("maker-add-stock-save").click();

    await expect(page.getByText("Stock saved.")).toBeVisible({
      timeout: 10000,
    });
    // The batch is covered now, so the notice is gone and the badge says so.
    await expect(notice).toBeHidden({ timeout: 10000 });
    await expect(page.getByText("1 of 1 in stock")).toBeVisible({
      timeout: 10000,
    });
    // The ingredient reads the price the stock was entered with, and offers
    // no price editor.
    await expect(page.getByTestId("maker-ingredient-used-price")).toHaveText(
      /^From stock: .*0\.125/,
    );
    await expect(page.getByTestId("maker-ingredient-price-edit")).toBeHidden();
  });
});
