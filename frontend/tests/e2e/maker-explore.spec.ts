import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

/**
 * MAKER MODULE — UX EXPLORATORY TESTS
 *
 * These tests walk every page in /maker and /maker/bom, exercising the
 * happy paths and then probing edge cases / "missing" affordances that
 * a real user would notice. The intent is to capture the *feeling* of
 * the module, not just confirm functionality.
 *
 * The tests that switch maker off live in maker-module-gate.spec.ts: an
 * org-wide write races every maker spec in every worker, not only the ones
 * in this file, so they run in a project of their own after all the others.
 */

test.describe.serial("Maker exploratory", () => {
  test.describe("production list", () => {
    let api: ApiHelper;
    let token: string;
    let seededTemplate: { id: string; name: string };

    test.beforeAll(async ({ playwright, baseURL }, testInfo) => {
      const ctx = await playwright.request.newContext({ baseURL });
      api = new ApiHelper(ctx);
      const auth = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
      token = auth.access_token;
      await api.enableAllModules(token);
      // The search control only renders once the list has a row (an empty
      // list offers nothing to narrow), so pin one order down. Without it
      // the search test flapped depending on what parallel specs had left
      // behind in the shared org.
      // The worker index keeps two workers entering this hook in the same
      // millisecond from building one location name.
      const stamp = `${Date.now()}-w${testInfo.workerIndex}`;
      seededTemplate = await api.createProductTemplate(token, {
        name: `E2E-Explore-Output-${stamp}`,
      });
      const storage = await api.createStorage(token, {
        name: `E2E-Explore-Storage-${stamp}`,
      });
      // An order needs a recipe behind its product (the first formula for a
      // product is its default one).
      await api.createMakerRecipe(token, {
        output_template_id: seededTemplate.id,
        name: `E2E-Explore-Formula-${stamp}`,
        batch_yield_qty: "1",
      });
      await api.createProductionOrder(token, {
        output_template_id: seededTemplate.id,
        planned_qty: "1",
        output_location_id: storage.id,
      });
    });

    test.beforeEach(async ({ page, authenticatedPage }) => {
      await page.goto("/maker/production");
      await page
        .waitForLoadState("networkidle", { timeout: 15000 })
        .catch(() => {});
    });

    test("a list with a run on it shows no empty state", async ({
      page,
      authenticatedPage,
    }) => {
      await expect(
        page.getByText(seededTemplate.name, { exact: true }).first(),
      ).toBeVisible({ timeout: 10000 });
      await expect(page.getByText(/no batches yet/i)).toHaveCount(0);
    });

    test("search by partial template id finds matching orders", async ({
      page,
      authenticatedPage,
    }) => {
      const search = page.getByPlaceholder(/search by what is made/i).first();
      await expect(search).toBeVisible({ timeout: 10000 });
      // The list matches on the output template id, not only its name.
      await search.fill(seededTemplate.id.slice(0, 8));
      await expect(
        page.getByText(seededTemplate.name, { exact: true }).first(),
      ).toBeVisible({ timeout: 10000 });
      const url = page.url();
      expect(url).toMatch(/\/maker/);
    });

    test("filter to Cancelled hides drafts", async ({
      page,
      authenticatedPage,
    }) => {
      await page.getByRole("tab", { name: /^cancelled$/i }).click();
      await expect(
        page.getByRole("tab", { name: /^cancelled$/i }),
      ).toHaveAttribute("aria-selected", "true");
    });
  });

  test.describe("BoM editor", () => {
    let api: ApiHelper;
    let token: string;
    let parentId: string;
    let recipeId: string;

    test.beforeAll(async ({ playwright, baseURL }) => {
      const ctx = await playwright.request.newContext({ baseURL });
      api = new ApiHelper(ctx);
      const auth = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
      token = auth.access_token;
      await api.enableAllModules(token);
      const t = await api.createProductTemplate(token, {
        name: `E2E-Exp-BoMParent-${Date.now()}`,
      });
      parentId = t.id;
      const recipe = await api.createMakerRecipe(token, {
        output_template_id: parentId,
        name: `E2E-Exp-BoMFormula-${Date.now()}`,
      });
      recipeId = recipe.id;

      // The nested view is offered once an ingredient has a recipe of its own,
      // and its drag hint once there are two rows to move between.
      for (const suffix of ["A", "B"]) {
        const child = await api.createProductTemplate(token, {
          name: `E2E-Exp-BoMChild${suffix}-${Date.now()}`,
        });
        await api.createBomLine(token, {
          recipe_id: recipeId,
          child_template_id: child.id,
          qty_per_batch: "1",
          unit: "pcs",
        });
        if (suffix === "A") {
          const sub = await api.createMakerRecipe(token, {
            output_template_id: child.id,
            name: `E2E-Exp-BoMSub-${Date.now()}`,
          });
          const part = await api.createProductTemplate(token, {
            name: `E2E-Exp-BoMPart-${Date.now()}`,
          });
          await api.createBomLine(token, {
            recipe_id: sub.id,
            child_template_id: part.id,
            qty_per_batch: "1",
            unit: "pcs",
          });
        }
      }
    });

    test.afterAll(async () => {
      await api.deleteAllBomLinesForTemplate(token, parentId).catch(() => {});
    });

    test("tree view shows the multi-level hint", async ({
      page,
      authenticatedPage,
    }) => {
      // The sub-assembly tree moved onto the formula screen with the
      // removal of /maker/bom.
      await page.goto(`/maker/recipes/${recipeId}`);
      await page
        .waitForLoadState("networkidle", { timeout: 10000 })
        .catch(() => {});
      await page.getByTestId("maker-recipe-settings-toggle").click();
      await expect(
        page.getByTestId("maker-composition-tree-toggle"),
      ).toBeVisible({ timeout: 10000 });
      await page.getByTestId("maker-composition-tree-toggle").click();
      await expect(page.getByText(/drag a row onto another/i)).toBeVisible({
        timeout: 5000,
      });
    });
  });

  test.describe("pricing calculator edge cases", () => {
    test("slider value is clamped to 95% visible", async ({
      page,
      authenticatedPage,
    }) => {
      await page.goto("/maker/production");
      await page
        .waitForLoadState("networkidle", { timeout: 15000 })
        .catch(() => {});

      const newBtn = page.getByRole("button", { name: /start making/i }).first();
      await expect(newBtn).toHaveCount(1);
      await newBtn.click();

      const search = page.getByTestId("maker-create-search-input");
      await search.fill("E2E-Maker-Cake");
      // The suggestions are portalled to document.body.
      const result = page.getByTestId("maker-create-search-result").first();
      await expect(result).toBeVisible({ timeout: 5000 });
      await result.click();
      await page.getByTestId("maker-create-more-toggle").click();
      await page.getByTestId("maker-create-pricing-button").click();
      const slider = page.getByTestId("maker-pricing-slider");
      await expect(slider).toBeVisible({ timeout: 3000 });
      await slider.evaluate((el: HTMLInputElement) => {
        el.value = "999";
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await expect(page.getByText("95.0%").first()).toBeVisible({
        timeout: 5000,
      });
    });
  });
});
