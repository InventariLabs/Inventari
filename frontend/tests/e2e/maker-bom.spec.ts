import type { Locator, Page } from "@playwright/test";
import { test, expect, type APIRequestContext } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

/**
 * Maker — recipe catalog / formula detail (new IA) + legacy BoM editor.
 *
 * The first describe covers the new catalog flow: seeded formula renders as
 * a card, cards open /maker/recipes/<id>, the Ingredients tab lists
 * ingredient names (not UUIDs), in-place line edits persist, the "New
 * formula" sheet creates a formula and navigates to its detail, and a bare
 * /maker/bom redirects to the catalog.
 *
 * The second describe keeps the legacy line editor tests behind the
 * ?parent= deep link (the only supported entry point): add-line persistence,
 * qty<=0 validation toast, and formula deletion.
 *
 * The third describe keeps the pure API invariants, updated for the
 * qty_per_unit → qty_per_batch rename.
 */

test.describe("Maker — recipe catalog & formula detail", () => {
  let api: ApiHelper;
  let ctx: APIRequestContext;
  let token: string;
  let parent: { id: string; name: string };
  let seedChild: { id: string; name: string };
  let recipe: { id: string; name: string };

  test.beforeAll(async ({ playwright, baseURL }) => {
    ctx = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(ctx);
    const auth = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    token = auth.access_token;
    await api.enableAllModules(token);

    const stamp = `${Date.now()}-w${test.info().workerIndex}`;
    parent = await api.createProductTemplate(token, {
      name: `E2E-Maker-Parent-${stamp}`,
    });
    seedChild = await api.createProductTemplate(token, {
      name: `E2E-Maker-Child-${stamp}`,
    });
    // Seed a formula via the new recipes API, then give it one ingredient
    // line through the legacy BoM adapter.
    recipe = await api.createMakerRecipe(token, {
      output_template_id: parent.id,
      name: `E2E-Maker-Recipe-${stamp}`,
      batch_yield_qty: "2",
    });
    await api.createBomLine(token, {
      parent_template_id: parent.id,
      child_template_id: seedChild.id,
      qty_per_batch: "1",
      // The product is kept in pieces (the default unit): a line in kg is
      // refused when it is edited, because kg cannot be read as pcs.
      unit: "pcs",
    });
  });

  test.afterAll(async () => {
    await api.deleteMakerRecipe(token, recipe.id).catch(() => {});
    await api.deleteAllBomLinesForTemplate(token, parent.id).catch(() => {});
    await ctx.dispose();
  });

  test("catalog renders the seeded formula as a card", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto("/maker");
    await expect(
      page.getByRole("heading", { level: 1, name: /^recipes$/i }),
    ).toBeVisible({ timeout: 10000 });
    // Card shows the formula name, the output product name and the
    // ingredient count.
    await expect(
      page.getByText(recipe.name, { exact: true }).first(),
    ).toBeVisible({ timeout: 10000 });
    await expect(
      page.getByText(parent.name, { exact: true }).first(),
    ).toBeVisible();
    await expect(
      page.getByText("1 ingredient", { exact: true }).first(),
    ).toBeVisible();
  });

  test("clicking a card navigates to the formula detail page", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto("/maker");
    await page.getByText(recipe.name, { exact: true }).first().click();
    await expect(page).toHaveURL(new RegExp(`/maker/recipes/${recipe.id}`), {
      timeout: 10000,
    });
    // The page title carries the formula name; the summary card under it
    // does not repeat it.
    await expect(
      page.getByRole("heading", { level: 1, name: recipe.name }),
    ).toBeVisible({ timeout: 10000 });
    await expect(
      page.getByRole("heading", { name: recipe.name, exact: true }),
    ).toHaveCount(1);
  });

  test("detail Ingredients tab lists ingredient names, not raw UUIDs", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto(`/maker/recipes/${recipe.id}`);
    // Scoped to the tab: the shortage notice above it names the same
    // ingredient, and an unscoped exact match now finds both.
    const composition = page.getByRole("tabpanel", { name: "Ingredients" });
    await expect(
      composition.getByText(seedChild.name, { exact: true }),
    ).toBeVisible({ timeout: 10000 });
    await expect(
      composition.getByText(seedChild.id, { exact: true }),
    ).toHaveCount(0);
  });

  test("editing a line qty in the Ingredients tab persists (PATCH bom-line)", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto(`/maker/recipes/${recipe.id}`);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByLabel("Qty per batch").fill("3.5");
    const savePromise = page.waitForResponse(
      (r) =>
        r.url().includes(`/maker/recipes/${recipe.id}/bom-lines/`) &&
        r.request().method() === "PATCH" &&
        r.ok(),
      { timeout: 15000 },
    );
    await page.getByRole("button", { name: "Save" }).click();
    await savePromise;

    // Backend confirmation via the recipe detail API.
    const detail = await api.getMakerRecipe(token, recipe.id);
    const line = detail.lines.find((l) => l.child_template_id === seedChild.id);
    expect(line).toBeTruthy();
    expect(line!.qty_per_batch).toBe("3.5000");

    // Restore the original qty so other tests see a clean state.
    if (line) {
      await ctx.patch(
        `/api/v1/maker/recipes/${recipe.id}/bom-lines/${line.id}`,
        {
          headers: { Authorization: `Bearer ${token}` },
          data: { qty_per_batch: "1" },
        },
      );
    }
  });

  test("bare /maker/bom redirects to the recipe catalog", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto("/maker/bom");
    await expect(page).toHaveURL(/\/maker$/, { timeout: 10000 });
    await expect(
      page.getByRole("heading", { level: 1, name: /^recipes$/i }),
    ).toBeVisible({ timeout: 10000 });
  });

  test("the new recipe page creates a recipe and navigates to its detail", async ({
    page,
    authenticatedPage,
  }) => {
    const product = await api.createProductTemplate(token, {
      name: `E2E-Maker-Create-${Date.now()}`,
    });

    await page.goto("/maker");
    await page.getByRole("button", { name: /new recipe/i }).click();
    await expect(page).toHaveURL(/\/maker\/recipes\/new$/, { timeout: 5000 });

    // The search is debounced and answered over the network; wait for the
    // search call for this very name, then for the result row. Waiting only
    // on the row made this flaky when the response was slow (the 5s window
    // ran out), and any other read of the catalogue satisfies a wait on the
    // URL alone.
    const searchResponse = page.waitForResponse(
      (r) =>
        r.url().includes("/items/product-templates") &&
        new URL(r.url()).searchParams.get("search") === product.name &&
        r.request().method() === "GET" &&
        r.ok(),
      { timeout: 10000 },
    );
    await page
      .getByTestId("maker-new-recipe-product-search-input")
      .fill(product.name);
    await searchResponse;
    // Filter by name: the response can land a render before the row for
    // this product has been painted.
    const result = page
      .getByTestId("maker-new-recipe-product-search-result")
      .filter({ hasText: product.name })
      .first();
    await expect(result).toBeVisible({ timeout: 10000 });
    await result.click();

    // What is made, and how many a batch of this counted product makes, is
    // all a recipe needs to be saved; the rest can follow.
    await page.getByTestId("maker-new-recipe-pieces").fill("1");
    await page.getByTestId("maker-new-recipe-save").click();

    // Success navigates to the new formula's detail page.
    // The new recipe page is under /maker/recipes too: wait for an id.
    await expect(page).toHaveURL(/\/maker\/recipes\/[0-9a-f-]{36}$/, {
      timeout: 10000,
    });
    const idMatch = page.url().match(/\/maker\/recipes\/([0-9a-f-]{36})/);
    expect(idMatch).not.toBeNull();
    await expect(
      page.getByRole("heading", { name: product.name }).first(),
    ).toBeVisible({ timeout: 10000 });

    if (idMatch) {
      await api.deleteMakerRecipe(token, idMatch[1]).catch(() => {});
    }
  });

  test("a recipe written line by line on a phone keeps the field and saves", async ({
    page,
    authenticatedPage,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const product = await api.createProductTemplate(token, {
      name: `E2E-Maker-Lines-${Date.now()}`,
    });
    // Letters no seeded product shares, so the name is offered as new.
    const part = `Qzxwv ${Date.now().toString(36).replace(/\d/g, "q")}`;

    await page.goto("/maker/recipes/new");
    await page
      .getByTestId("maker-new-recipe-product-search-input")
      .fill(product.name);
    await page
      .getByTestId("maker-new-recipe-product-search-result")
      .filter({ hasText: product.name })
      .first()
      .click();

    const line = page.getByTestId("maker-new-recipe-line");
    await line.fill(`${part} 3 g`);
    await expect(
      page.getByTestId("maker-new-recipe-line-choice").last(),
    ).toContainText("new ingredient", { timeout: 10000 });
    await line.press("Enter");
    await expect(line).toBeFocused();
    await expect(line).toHaveValue("");
    await expect(page.getByTestId("maker-new-recipe-ingredient")).toContainText(
      part,
    );

    const step = page.getByTestId("maker-new-recipe-step-0");
    await step.fill("Mix");
    await step.press("Enter");
    await expect(page.getByTestId("maker-new-recipe-step-1")).toBeFocused();

    await page.getByTestId("maker-new-recipe-pieces").fill("1");
    await page.getByTestId("maker-new-recipe-save").click();
    await expect(page).toHaveURL(/\/maker\/recipes\/[0-9a-f-]{36}$/, {
      timeout: 10000,
    });
    await expect(page.getByText(part).first()).toBeVisible({ timeout: 10000 });

    const id = page.url().split("/").pop();
    if (id) await api.deleteMakerRecipe(token, id).catch(() => {});
  });

  for (const { label, viewport } of [
    { label: "desktop", viewport: { width: 1920, height: 1080 } },
    { label: "phone", viewport: { width: 390, height: 844 } },
  ]) {
    test(`a name never picked: Save takes the reader back to it, message in sight (${label})`, async ({
      page,
      authenticatedPage,
    }) => {
      await page.setViewportSize(viewport);
      await saveTakesBackToTheName(page, (target) => target.click());
    });
  }

  test.describe("on a touch phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    // A finger's tap, not a mouse click: the focus a click handler gives must
    // survive the touch events that follow it.
    test("a name never picked: a tap on Save takes the reader back to it", async ({
      page,
      authenticatedPage,
    }) => {
      await saveTakesBackToTheName(page, (target) => target.tap());
    });
  });
});

test.describe("Maker — composing a formula (Ingredients tab)", () => {
  // What the screen that replaces /maker/bom covers: add an ingredient, refuse a non-positive qty, delete the
  // formula. These address the formula on screen, not a *product* and its
  // default formula.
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

  /** A product plus an empty formula for it, and one product to add as a line. */
  async function seedFormula(label: string) {
    const stamp = Date.now();
    const parent = await api.createProductTemplate(token, {
      name: `E2E-Maker-${label}-${stamp}`,
    });
    const child = await api.createProductTemplate(token, {
      name: `E2E-Maker-${label}Child-${stamp}`,
    });
    const recipe = await api.createMakerRecipe(token, {
      output_template_id: parent.id,
      name: `E2E-Maker-${label}Formula-${stamp}`,
    });
    return { parent, child, recipe };
  }

  /** Names the line's unit: the form presets none. */
  async function choosePieces(page: Page) {
    await page.getByRole("button", { name: /^Unit/ }).click();
    await page
      .getByRole("dialog", { name: "Unit" })
      .getByRole("button", { name: /^pcs\.?\s*Piece$/ })
      .click();
  }

  test("adds an ingredient via the composition form; persists via API", async ({
    page,
    authenticatedPage,
  }) => {
    const { parent, child, recipe } = await seedFormula("Add");

    await page.goto(`/maker/recipes/${recipe.id}`);
    const search = page.getByTestId("maker-composition-child-search-input");
    await expect(search).toBeVisible({ timeout: 10000 });
    await search.fill(child.name);
    await expect(
      page.getByTestId("maker-composition-child-search-result").first(),
    ).toBeVisible({ timeout: 5000 });
    await page
      .getByTestId("maker-composition-child-search-result")
      .first()
      .click();
    await expect(
      page.getByTestId("maker-composition-child-selected"),
    ).toBeVisible({ timeout: 5000 });

    await page.getByTestId("maker-composition-qty-input").fill("2.5");
    await expect(page.getByTestId("maker-composition-add-line")).toBeDisabled();
    await choosePieces(page);
    const posted = page.waitForResponse(
      (r) =>
        r.url().endsWith(`/maker/recipes/${recipe.id}/bom-lines`) &&
        r.request().method() === "POST" &&
        r.ok(),
      { timeout: 15000 },
    );
    await page.getByTestId("maker-composition-add-line").click();
    await posted;

    // Backend confirmation: the line landed on *this* formula.
    const detail = await api.getMakerRecipe(token, recipe.id);
    const created = detail.lines.find((l) => l.child_template_id === child.id);
    expect(created).toBeTruthy();
    expect(created!.qty_per_batch).toBe("2.5000");

    const lines = await api.listBomLines(token, parent.id);
    expect(lines.items.some((l) => l.child_template_id === child.id)).toBe(
      true,
    );

    await api.deleteMakerRecipe(token, recipe.id).catch(() => {});
  });

  test("qty <= 0 keeps the add button disabled", async ({
    page,
    authenticatedPage,
  }) => {
    const { child, recipe } = await seedFormula("Qty");

    await page.goto(`/maker/recipes/${recipe.id}`);
    const search = page.getByTestId("maker-composition-child-search-input");
    await expect(search).toBeVisible({ timeout: 10000 });
    await search.fill(child.name);
    await expect(
      page.getByTestId("maker-composition-child-search-result").first(),
    ).toBeVisible({ timeout: 5000 });
    await page
      .getByTestId("maker-composition-child-search-result")
      .first()
      .click();
    await expect(
      page.getByTestId("maker-composition-child-selected"),
    ).toBeVisible({ timeout: 5000 });

    await choosePieces(page);
    // The legacy form accepted the click and answered with a toast; this one
    // refuses to arm the button, so the bad request is never sent.
    await page.getByTestId("maker-composition-qty-input").fill("0");
    await expect(page.getByTestId("maker-composition-add-line")).toBeDisabled();

    await page.getByTestId("maker-composition-qty-input").fill("1");
    await expect(page.getByTestId("maker-composition-add-line")).toBeEnabled();

    await api.deleteMakerRecipe(token, recipe.id).catch(() => {});
  });

  test("deleting a formula removes it and returns to the catalog", async ({
    page,
    authenticatedPage,
  }) => {
    const { parent, child, recipe } = await seedFormula("Del");
    await api.createBomLine(token, {
      recipe_id: recipe.id,
      child_template_id: child.id,
      qty_per_batch: "1",
      // The product is kept in pieces (the default unit): a line in kg is
      // refused when it is edited, because kg cannot be read as pcs.
      unit: "pcs",
    });

    await page.goto(`/maker/recipes/${recipe.id}`);
    await expect(page.getByTestId("maker-recipe-delete")).toBeVisible({
      timeout: 10000,
    });
    await page.getByTestId("maker-recipe-delete").click();
    const dlg = page.locator('[role="alertdialog"]').last();
    await expect(dlg).toBeVisible({ timeout: 5000 });
    await dlg.getByRole("button", { name: /delete recipe/i }).click();

    await expect(page).toHaveURL(/\/maker$/, { timeout: 10000 });

    // Unlike the legacy delete, which only cleared the lines and left the
    // formula row behind, this removes the formula itself.
    const lines = await api.listBomLines(token, parent.id);
    expect(lines.items).toHaveLength(0);
    const gone = await ctx.get(`/api/v1/maker/recipes/${recipe.id}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(gone.status()).toBe(404);
  });
});

/**
 * A typed name left unpicked, then Save: the reader is back in the field,
 * whose list offers the name again, and the message saying why stays in
 * sight with nothing over it.
 */
async function saveTakesBackToTheName(
  page: Page,
  press: (target: Locator) => Promise<void>,
): Promise<void> {
  await page.goto("/maker/recipes/new");
  const field = page.getByTestId("maker-new-recipe-product-search-input");
  // Letters no seeded product shares: the search is fuzzy, and a match would
  // stand where the offer to add the name does.
  const typed = `Qzxwv ${Date.now().toString(36).replace(/\d/g, "q")}`;
  const addAsNew = page.getByRole("button", {
    name: `Add "${typed}" as a new product`,
  });
  await field.fill(typed);
  // The list offers to add the name; the reader walks away from it.
  await expect(addAsNew).toBeVisible({ timeout: 10000 });
  await page.keyboard.press("Escape");
  await press(page.getByRole("heading", { name: "What goes in" }));
  await expect(field).not.toBeFocused();

  await press(page.getByTestId("maker-new-recipe-save"));

  // Back in the field, whose list offers the name again...
  await expect(field).toBeFocused();
  await expect(addAsNew).toBeVisible();
  // ...while the message saying why stays readable: nothing covers it.
  const message = page
    .getByRole("alert")
    .filter({ hasText: "Type what you are making" });
  await expect(message).toBeInViewport();
  const onTop = await message.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const hit = document.elementFromPoint(
      box.left + 4,
      box.top + box.height / 2,
    );
    return !!hit && el.contains(hit);
  });
  expect(onTop).toBe(true);
}
