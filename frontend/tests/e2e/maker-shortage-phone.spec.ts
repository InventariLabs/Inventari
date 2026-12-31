import type { Locator } from "@playwright/test";
import { test, expect, type APIRequestContext } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { isoDay, pickDay } from "./helpers/date-picker";
import { textLines } from "./helpers/text-lines";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

/**
 * The missing amount stays on a phone, in every table that names a shortage.
 *
 * The shortage list of the question before a short plan and of the refused
 * completion, and the production plan's ingredient table, keep their figures
 * in table columns only on a desktop. At 390 and 360 px the last column — the
 * amount missing, the answer each of these screens exists to give — would sit
 * behind a sideways scroll, so each ingredient is a card with its figures
 * labelled underneath.
 *
 * A planned run's page lists the same beside its first step.
 *
 * JSDOM has no layout, so the component tests can only say the card branch
 * renders. Here a real browser opens all four at both widths with an
 * ingredient name long enough to wrap, reads the missing amount, and measures
 * that neither the list nor the figure leaves the viewport.
 */

const VIEWPORTS = [
  { name: "a phone", width: 390, height: 844 },
  { name: "a narrow phone", width: 360, height: 800 },
];

const LONG_INGREDIENT = (label: string, stamp: string) =>
  `Smoked pork belly with juniper berries and garlic, dry-cured (${label}) ${stamp}`;

interface ShortageFixture {
  parent: { id: string; name: string };
  ingredient: { id: string; name: string };
  shelf: { id: string; name: string };
  recipeId: string;
  ingredientItemId: string;
}

async function seedShortage(
  api: ApiHelper,
  token: string,
  label: string,
  stamp: string,
): Promise<ShortageFixture> {
  // Three of the ingredient per batch, one on the shelf: the missing amount
  // is two, in a name that has to wrap on the narrowest phone.
  const parent = await api.createProductTemplate(token, {
    name: `E2E-Shortage-Phone-${label}-${stamp}`,
  });
  const ingredient = await api.createProductTemplate(token, {
    name: LONG_INGREDIENT(label, stamp),
  });
  const recipe = await api.createMakerRecipe(token, {
    output_template_id: parent.id,
    name: `E2E-Shortage-Phone-Recipe-${label}-${stamp}`,
  });
  await api.createBomLine(token, {
    recipe_id: recipe.id,
    child_template_id: ingredient.id,
    qty_per_batch: "3",
    unit: "pcs",
  });
  const shelf = await api.createStorage(token, {
    name: `E2E-Shortage-Phone-Shelf-${label}-${stamp}`,
  });
  const stock = await api.seedStock(token, {
    product_template_id: ingredient.id,
    product_template_name: ingredient.name,
    location_id: shelf.id,
    quantity: 1,
  });
  return {
    parent,
    ingredient,
    shelf,
    recipeId: recipe.id,
    ingredientItemId: stock.item_id,
  };
}

/**
 * The entrance fades and slides, so a box measured while it runs is not where
 * the dialog settles — wait for its animations, then measure.
 */
async function settle(dialog: Locator) {
  await dialog.evaluate((el) =>
    Promise.all(
      el
        .getAnimations({ subtree: true })
        .map((animation) => animation.finished.catch(() => {})),
    ),
  );
}

/** Every figure of the card stays inside the viewport, and the list does not scroll sideways. */
async function expectReadable(list: Locator, card: Locator, width: number) {
  const overflow = await list.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  const missing = card.getByTestId("shortage-card-missing");
  const box = await missing.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
}

for (const viewport of VIEWPORTS) {
  test.describe(`Shortage tables on ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    let ctx: APIRequestContext;
    let api: ApiHelper;
    let token: string;
    let confirm: ShortageFixture;
    let complete: ShortageFixture;
    let plan: ShortageFixture;
    const draftIds: string[] = [];

    test.beforeAll(async ({ playwright, baseURL }, testInfo) => {
      ctx = await playwright.request.newContext({ baseURL });
      api = new ApiHelper(ctx);
      token = (await api.login(ADMIN_EMAIL, ADMIN_PASSWORD)).access_token;
      await api.enableAllModules(token);

      const stamp = `${Date.now().toString(36)}-w${testInfo.workerIndex}-${viewport.width}`;
      confirm = await seedShortage(api, token, "confirm", stamp);
      complete = await seedShortage(api, token, "complete", stamp);
      plan = await seedShortage(api, token, "plan", stamp);

      // A draft born short of stock: the completion is refused with the same
      // list the plan shows, and the plan counts it as a run needing more. The
      // plan has a day to draw it on; a draft without one is not in any week.
      for (const fixture of [complete, plan]) {
        const draft = await api.createProductionOrder(token, {
          output_template_id: fixture.parent.id,
          planned_qty: 1,
          output_location_id: fixture.shelf.id,
          production_date: isoDay(0),
          confirm_shortage: true,
        });
        draftIds.push(draft.id);
      }
    });

    test.afterAll(async () => {
      for (const id of draftIds) {
        await api.cancelProductionOrder(token, id).catch(() => {});
      }
      for (const fixture of [confirm, complete, plan]) {
        await api
          .deleteItem(token, fixture.ingredientItemId, "e2e cleanup")
          .catch(() => {});
      }
      await ctx.dispose();
    });

    test("the question before a short plan names what is missing", async ({
      page,
      authenticatedPage,
    }) => {
      // The list only asks before a draft is created under WARN; make the
      // question independent of the setting another spec may have left. The
      // setting is shared with the whole tenant, so it stays on WARN only
      // around the one request that reads it.
      const before = await ctx.get("/api/v1/maker/settings", {
        headers: { Authorization: `Bearer ${token}` },
      });
      const previous = (
        (await before.json()) as {
          create_on_shortage_strategy: string;
        }
      ).create_on_shortage_strategy;

      try {
        await page.goto("/maker/production");
        await page
          // Beside a phone's title the button may say "Start" alone.
          .getByRole("button", { name: /^start( making)?$/i })
          .first()
          .click();

        await page
          .getByTestId("maker-create-search-input")
          .fill(confirm.parent.name);
        await page
          .getByTestId("maker-create-search-result")
          .filter({ hasText: confirm.parent.name })
          .first()
          .click();
        await page.getByTestId("maker-create-qty-input").fill("1");
        // A later day plans it rather than starting it.
        await pickDay(page, page.locator("#maker-create-day"), isoDay(1));
        await page.getByTestId("maker-create-more-toggle").click();
        await page.getByRole("combobox", { name: /to location/i }).click();
        await page
          .getByPlaceholder(/search by name or path/i)
          .fill(confirm.shelf.name);
        await page
          .getByRole("button", { name: confirm.shelf.name, exact: false })
          .last()
          .click();
        await api.patchMakerSettings(token, {
          create_on_shortage_strategy: "WARN",
        });
        const answered = page.waitForResponse(
          (response) =>
            response.request().method() === "POST" &&
            response.url().endsWith("/maker/production/orders"),
        );
        await page.getByTestId("maker-create-submit-button").click();
        await answered;
      } finally {
        await api.patchMakerSettings(token, {
          create_on_shortage_strategy: previous,
        });
      }

      const warning = page.getByRole("alertdialog", {
        name: "Some ingredients are short",
      });
      await expect(warning).toBeVisible({ timeout: 15000 });
      const card = warning
        .getByTestId("shortage-card")
        .filter({ hasText: confirm.ingredient.name });
      await expect(card).toBeVisible();
      await expect(card.getByText("Needed")).toBeVisible();
      await expect(card.getByText("Available")).toBeVisible();
      await expect(card.getByText("Short")).toBeVisible();
      await expect(card.getByTestId("shortage-card-missing")).toHaveText(
        "2 pcs.",
      );
      // The phone reads cards; a table is what put the amount out of reach.
      await expect(warning.getByRole("table")).toHaveCount(0);
      await settle(warning);
      await expectReadable(
        warning.getByTestId("shortage-list"),
        card,
        viewport.width,
      );

      await warning.getByRole("button", { name: "Cancel" }).click();
      await expect(warning).toBeHidden();
    });

    test("the refused completion names what is missing", async ({
      page,
      authenticatedPage,
    }) => {
      await page.goto(`/maker/production/${draftIds[0]}`);
      await page.getByTestId("maker-detail-complete-button").click();

      const finish = page.getByRole("alertdialog", {
        name: "Finish this batch?",
      });
      await expect(finish).toBeVisible({ timeout: 15000 });
      await finish.getByTestId("maker-complete-actual-qty-input").fill("1");
      await finish.getByRole("button", { name: "Finish batch" }).click();

      const refusal = page.getByRole("alertdialog", {
        name: "Cannot finish the batch — not enough stock",
      });
      await expect(refusal).toBeVisible({ timeout: 15000 });
      const card = refusal
        .getByTestId("shortage-card")
        .filter({ hasText: complete.ingredient.name });
      await expect(card).toBeVisible();
      await expect(card.getByText("Needed")).toBeVisible();
      await expect(card.getByText("Available")).toBeVisible();
      await expect(card.getByText("Short")).toBeVisible();
      await expect(card.getByTestId("shortage-card-missing")).toHaveText(
        "2 pcs.",
      );
      await expect(refusal.getByRole("table")).toHaveCount(0);
      await settle(refusal);
      await expectReadable(
        refusal.getByTestId("shortage-list"),
        card,
        viewport.width,
      );
    });

    test("a planned run's page names what is missing", async ({
      page,
      authenticatedPage,
    }) => {
      await page.goto(`/maker/production/${draftIds[1]}`);
      const card = page.getByTestId("maker-start-shortage");
      const line = card
        .getByRole("listitem")
        .filter({ hasText: plan.ingredient.name });
      const missing = line.getByText("2 pcs.", { exact: true });
      await expect(missing).toBeVisible({ timeout: 15000 });

      expect(await textLines(missing)).toBe(1);
      const box = await missing.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(-1);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
      const overflow = await card.evaluate(
        (el) => el.scrollWidth - el.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(1);
    });

    test("the plan's ingredient table names what is missing", async ({
      page,
      authenticatedPage,
    }) => {
      await page.goto("/maker/production/plan");
      await expect(
        page.getByRole("heading", { level: 1, name: "Production plan" }),
      ).toBeVisible({ timeout: 15000 });

      const needs = page.getByTestId("maker-needs-table");
      const card = needs
        .getByTestId("needs-card")
        .filter({ hasText: plan.ingredient.name });
      await expect(card).toBeVisible({ timeout: 15000 });
      await expect(card.getByText("Needed")).toBeVisible();
      await expect(card.getByText("In stock")).toBeVisible();
      await expect(card.getByText("Missing")).toBeVisible();
      await expect(card.getByTestId("needs-card-missing")).toHaveText("2 pcs.");
      await expect(needs.getByRole("table")).toHaveCount(0);

      const overflow = await needs.evaluate(
        (el) => el.scrollWidth - el.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(1);
      const box = await card.getByTestId("needs-card-missing").boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(-1);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
    });
  });
}
