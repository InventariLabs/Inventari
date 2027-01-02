import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

/**
 * Records whose name is longer than the line that carries it.
 *
 * JSDOM has no layout, so a class-name test cannot say whether a row beside
 * its controls still fits a 360 px phone. Here every screen is opened with a
 * name of eighty unbroken characters and measured: the text is laid out
 * inside its box, the page does not scroll sideways, and the control that
 * acts on the record stays inside the viewport.
 */

const TAG = Date.now().toString(36);
const LONG_NAME = `E2E-${TAG}-${"N".repeat(75 - TAG.length)}`;
const LONG_EMAIL = `${"long.address.".repeat(4)}${TAG}@example.com`;
// A place the equipment-scoped checkout picker offers: it has to carry the
// module's own context tag, unlike the general shelf the product card uses.
const CHECKOUT_PLACE = `E2E-${TAG}-Checkout-${"N".repeat(50)}`;

function expectInside(
  box: { x: number; y: number; width: number; height: number },
  width: number,
) {
  expect(box.x).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
}

async function laidOut(locator: Locator) {
  return locator.evaluate((el) => ({
    scroll: el.scrollWidth,
    client: el.clientWidth,
  }));
}

async function expectNoSidewaysScroll(page: Page) {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
}

test.describe.configure({ mode: "serial" });

test.describe("long names stay inside their row", () => {
  let ctx: APIRequestContext;
  let api: ApiHelper;
  let token: string;
  let categoryId = "";
  let assetId = "";
  let checkoutAssetId = "";
  let assignmentId = "";
  let recipeId = "";
  let countLocationId = "";
  let checkoutLocationId = "";
  let productItemId = "";
  let shoppingListId = "";
  let widgetsWereEnabled = false;
  let widgetId = "";

  test.beforeAll(async ({ playwright, baseURL }) => {
    ctx = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(ctx);
    token = (await api.login(ADMIN_EMAIL, ADMIN_PASSWORD)).access_token;
    await api.enableAllModules(token);

    categoryId = (
      await api.createCategoryIdempotent(token, {
        name: `E2E-Long-Names-${TAG}`,
        context_tag: "equipment",
      })
    ).id;

    const storage = await api.createStorage(token, {
      name: LONG_NAME,
      location_type: "SHELF",
    });
    countLocationId = storage.id;
    checkoutLocationId = (
      await api.createStorage(token, {
        name: CHECKOUT_PLACE,
        location_type: "SHELF",
        context_tag: "equipment",
      })
    ).id;
    productItemId = (
      await api.createItem(token, {
        name: LONG_NAME,
        quantity: 7,
        location_id: storage.id,
      })
    ).id;
    shoppingListId = (
      await api.createShoppingList(token, {
        name: `E2E-Long-Names-List-${TAG}`,
      })
    ).id;
    await api.addShoppingListItem(token, shoppingListId, {
      name: LONG_NAME,
      quantity: 2,
      unit: "pcs",
    });
    // The equipment picker offers a place that already holds an equipment
    // record, so this shelf has to hold one before the combobox test opens.
    const asset = await api.createEquipmentItem(token, {
      name: LONG_NAME,
      quantity: 1,
      location_id: storage.id,
      category_id: categoryId,
      serial_number: `SN-${LONG_NAME}`,
      metadata: { equipment: { equipment_status: "AVAILABLE" } },
    });
    assetId = asset.id;
    assignmentId = (
      await api.checkoutAsset(token, {
        item_id: asset.id,
        assigned_to_name: "E2E Holder",
        assigned_to_email: ADMIN_EMAIL,
      })
    ).id;
    // A second asset stays free for the checkout dialog's own place picker;
    // the checked-out one above is what My equipment shows.
    checkoutAssetId = (
      await api.createEquipmentItem(token, {
        name: `E2E-Available-${TAG}`,
        quantity: 1,
        location_id: checkoutLocationId,
        category_id: categoryId,
        metadata: { equipment: { equipment_status: "AVAILABLE" } },
      })
    ).id;

    const recipe = await api.createRecipe(token, {
      name: `E2E-Long-Names-Recipe-${TAG}`,
      servings: 2,
      ingredients: [{ name: LONG_NAME, quantity: 123 }],
    });
    recipeId = recipe.id;

    widgetsWereEnabled = (await api.getMyModules(token)).includes(
      "example_widgets",
    );
    if (!widgetsWereEnabled) {
      await api.toggleModule(token, "example_widgets", true);
    }
    widgetId = (
      await api.postJson(token, "/api/v1/example-widgets", {
        name: LONG_NAME,
        color: "blue",
        quantity: 1,
      })
    ).id;
  });

  test.afterAll(async () => {
    if (assignmentId)
      await api.checkinAsset(token, assignmentId).catch(() => {});
    if (assetId) await api.deleteItem(token, assetId).catch(() => {});
    if (checkoutAssetId)
      await api.deleteItem(token, checkoutAssetId).catch(() => {});
    if (recipeId) await api.deleteRecipe(token, recipeId).catch(() => {});
    if (shoppingListId)
      await api.deleteShoppingList(token, shoppingListId).catch(() => {});
    if (productItemId)
      await api.deleteItem(token, productItemId).catch(() => {});
    if (countLocationId)
      await api.deleteStorage(token, countLocationId).catch(() => {});
    if (checkoutLocationId)
      await api.deleteStorage(token, checkoutLocationId).catch(() => {});
    if (categoryId) await api.deleteCategory(token, categoryId).catch(() => {});
    if (widgetId)
      await api
        .deletePath(token, `/api/v1/example-widgets/${widgetId}`)
        .catch(() => {});
    if (api && !widgetsWereEnabled) {
      await api.toggleModule(token, "example_widgets", false).catch(() => {});
    }
    await ctx?.dispose();
  });

  test("1440px: a long API key name leaves the expiry and Revoke in view", async ({
    page,
    authenticatedPage,
  }) => {
    void authenticatedPage;
    const keyName = `E2E_${TAG}_${"label_printer_".repeat(5)}`.slice(0, 80);
    const key = await api.createApiKey(token, { name: keyName });
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/settings/api-keys");

      const row = page.getByRole("row").filter({ hasText: keyName });
      await expect(row).toBeVisible({ timeout: 15000 });
      const table = page.locator("div.overflow-x-auto").filter({ has: row });
      const clip = await laidOut(table);
      expect(clip.scroll).toBeLessThanOrEqual(clip.client);

      const revoke = row.getByRole("button", { name: `Revoke ${keyName}` });
      expectInside((await revoke.boundingBox())!, 1440);
    } finally {
      await api.deleteApiKey(token, key.id).catch(() => {});
    }
  });

  // The table stands beside the settings list, which takes more room from 1280 px.
  for (const { width, layout } of [
    { width: 700, layout: "cards" },
    { width: 1024, layout: "cards" },
    { width: 1279, layout: "cards" },
    { width: 1280, layout: "table" },
    { width: 1366, layout: "table" },
  ]) {
    test(`${width}px: every API key keeps Revoke in view in German`, async ({
      page,
      authenticatedPage,
    }) => {
      void authenticatedPage;
      // The profile decides the language, and German has the widest columns.
      await page.route("**/api/v1/auth/me", async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          response,
          json: { ...(await response.json()), preferred_language: "de" },
        });
      });
      const key = {
        id: "holder",
        name: "Home Assistant",
        key_prefix: "inv_live_abcdef",
        is_active: true,
        revoked_at: null,
        last_used_at: null,
        expires_at: null,
        created_at: "2026-08-01T10:00:00Z",
        created_by_email: LONG_EMAIL,
        permissions: ["items:read", "locations:read"],
        scopes: [],
      };
      const items = [
        key,
        { ...key, id: "scoped", name: "Etiketten", scopes: ["printing"] },
        { ...key, id: "revoked", name: "Alt", is_active: false },
      ];
      await page.route(
        (url) => url.pathname === "/api/v1/api-keys",
        (route) =>
          route.fulfill({
            json: {
              items,
              total: items.length,
              limit: 200,
              offset: 0,
              has_more: false,
              total_capped: false,
            },
          }),
      );
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/settings/api-keys");

      const row = page
        .getByTestId("api-key-row")
        .filter({ hasText: "Home Assistant" });
      const revoke = row.getByRole("button", {
        name: "Home Assistant widerrufen",
      });
      await expect(revoke).toBeVisible({ timeout: 15000 });
      await expect(page.getByRole("table")).toHaveCount(
        layout === "table" ? 1 : 0,
      );
      if (layout === "table") {
        const clip = await laidOut(
          page.locator("div.overflow-x-auto").filter({ has: row }),
        );
        expect(clip.scroll).toBeLessThanOrEqual(clip.client);
      }
      await expectNoSidewaysScroll(page);
      await revoke.scrollIntoViewIfNeeded();
      expectInside((await revoke.boundingBox())!, width);
    });
  }

  for (const width of [390, 360]) {
    test(`${width}px: an access request keeps its address and its decisions`, async ({
      page,
      authenticatedPage,
    }) => {
      void authenticatedPage;
      await page.route("**/auth/registration-requests**", (route) =>
        route.fulfill({
          json: {
            items: [
              {
                id: "long-name-request",
                email: LONG_EMAIL,
                full_name: LONG_NAME,
                preferred_language: "en",
                created_at: new Date().toISOString(),
                accepted_at: null,
                rejected_at: null,
              },
            ],
            total: 1,
            limit: 20,
            offset: 0,
            has_more: false,
            total_capped: false,
          },
        }),
      );
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/settings");

      const email = page.getByText(LONG_EMAIL, { exact: true });
      await email.scrollIntoViewIfNeeded();
      await expect(email).toBeVisible({ timeout: 15000 });

      const address = await laidOut(email);
      expect(address.scroll).toBeLessThanOrEqual(address.client);

      const row = email.locator("xpath=ancestor::li[1]");
      const rowBox = (await row.boundingBox())!;
      expectInside(rowBox, width);

      for (const name of [/Approve/i, /Reject/i]) {
        const button = row.getByRole("button", { name });
        await expect(button).toBeVisible();
        expectInside((await button.boundingBox())!, width);
      }
      await expectNoSidewaysScroll(page);
    });

    test(`${width}px: my equipment keeps the name readable and the serial whole`, async ({
      page,
      authenticatedPage,
    }) => {
      void authenticatedPage;
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/equipment/my");

      const name = page.getByRole("heading", { name: LONG_NAME });
      await expect(name).toBeVisible({ timeout: 15000 });
      const nameBox = await name.boundingBox();
      expect(nameBox!.height).toBeGreaterThan(20);

      // The serial may share its line with the category, so the match is on
      // part of the text; the whole line has to fit its box.
      const serial = page.getByText(`SN: SN-${LONG_NAME}`);
      await expect(serial).toBeVisible();
      const serialClip = await laidOut(serial);
      expect(serialClip.scroll).toBeLessThanOrEqual(serialClip.client);

      const row = name.locator(
        "xpath=ancestor::*[self::li or contains(@class,'group')][1]",
      );
      expectInside((await row.boundingBox())!, width);
      const ret = page.getByRole("button", {
        name: new RegExp(`Return.*${LONG_NAME}`),
      });
      expectInside((await ret.boundingBox())!, width);
      await expectNoSidewaysScroll(page);
    });

    test(`${width}px: a location's product row keeps its name and opens its actions`, async ({
      page,
      authenticatedPage,
    }) => {
      void authenticatedPage;
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/inventory/locations/${countLocationId}`);
      await page.getByRole("tab", { name: "Products" }).click();

      const panel = page.getByRole("tabpanel", { name: "Products" });
      const name = panel.getByRole("heading", { name: LONG_NAME }).first();
      await expect(name).toBeVisible({ timeout: 15000 });
      const nameClip = await laidOut(name);
      expect(nameClip.scroll).toBeLessThanOrEqual(nameClip.client);

      const card = name.locator(
        "xpath=ancestor::div[contains(@class,'rounded-2xl')][1]",
      );
      expectInside((await card.boundingBox())!, width);
      await expectNoSidewaysScroll(page);

      // A tap on the row opens the product's own card, which holds the action.
      await name.getByRole("link", { name: LONG_NAME }).click();
      const sheet = page.getByRole("dialog", { name: LONG_NAME, exact: true });
      await expect(sheet).toBeVisible();
      const heading = sheet.getByRole("heading", { name: LONG_NAME });
      const headingClip = await laidOut(heading);
      expect(headingClip.scroll).toBeLessThanOrEqual(headingClip.client);
      // "Delete product" on a home's card of packs, "Delete" on a business's.
      const remove = sheet.getByRole("button", {
        name: /^Delete( product)?$/,
      });
      await remove.scrollIntoViewIfNeeded();
      await expect(remove).toBeVisible();
      expectInside((await remove.boundingBox())!, width);
      await expectNoSidewaysScroll(page);
    });

    test(`${width}px: a shopping list line keeps its name beside the tick`, async ({
      page,
      authenticatedPage,
    }) => {
      void authenticatedPage;
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/shopping-lists/${shoppingListId}`);

      const name = page.getByText(LONG_NAME, { exact: true });
      await expect(name).toBeVisible({ timeout: 15000 });
      const nameClip = await laidOut(name);
      expect(nameClip.scroll).toBeLessThanOrEqual(nameClip.client);

      const tick = page.locator('[data-testid="purchase-checkbox"]').first();
      await expect(tick).toBeVisible();
      expectInside((await tick.boundingBox())!, width);
      await expectNoSidewaysScroll(page);
    });

    test(`${width}px: the shelf settings header names the place it edits`, async ({
      page,
      authenticatedPage,
    }) => {
      void authenticatedPage;
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/inventory/locations/${countLocationId}`);
      await page.getByRole("tab", { name: "Settings" }).click();

      const setup = page.getByRole("button", { name: "Set up location" });
      await expect(setup).toBeVisible({ timeout: 15000 });
      await setup.click();

      const dialog = page.getByRole("dialog", { name: new RegExp(LONG_NAME) });
      await expect(dialog).toBeVisible({ timeout: 15000 });
      const heading = dialog.getByRole("heading", {
        name: new RegExp(LONG_NAME),
      });
      const headingClip = await laidOut(heading);
      expect(headingClip.scroll).toBeLessThanOrEqual(headingClip.client);
      expectInside((await dialog.boundingBox())!, width);
      expectInside(
        (await dialog.getByRole("button", { name: /close/i }).boundingBox())!,
        width,
      );
      await expectNoSidewaysScroll(page);
    });

    test(`${width}px: a selected place and its picker rows show the whole name`, async ({
      page,
      authenticatedPage,
    }) => {
      void authenticatedPage;
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/equipment/add");

      const picker = page.getByRole("combobox", { name: /Location/i }).first();
      await expect(picker).toBeVisible({ timeout: 15000 });
      await picker.click();
      const search = page.getByRole("combobox", { name: /search/i }).last();
      await search.fill(LONG_NAME.slice(0, 40));

      // The row that offers the place: a phone has no hover, so the row's
      // title is not how its name is read. It has to fit inside the row.
      const option = page
        .getByRole("option", { name: new RegExp(LONG_NAME) })
        .last();
      await expect(option).toBeVisible();
      const optionName = option.getByText(LONG_NAME, { exact: true });
      const optionClip = await laidOut(optionName);
      expect(optionClip.scroll).toBeLessThanOrEqual(optionClip.client);
      expectInside((await option.boundingBox())!, width);
      await option.click();

      // The chosen place names the record the form will act on: the whole
      // name, not the first twenty characters with the rest in a title.
      const chosen = picker.getByText(LONG_NAME, { exact: true });
      await expect(chosen).toBeVisible();
      const chosenClip = await laidOut(chosen);
      expect(chosenClip.scroll).toBeLessThanOrEqual(chosenClip.client);

      await expect(picker).toHaveAttribute("title", LONG_NAME);
      const add = page.getByRole("button", { name: /Add Location/i }).first();
      expectInside((await picker.boundingBox())!, width);
      expectInside((await add.boundingBox())!, width);
      await expectNoSidewaysScroll(page);
    });

    test(`${width}px: an edited asset shows its whole location`, async ({
      page,
      authenticatedPage,
    }) => {
      void authenticatedPage;
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/equipment/${assetId}/edit`);

      const picker = page.getByRole("combobox", { name: /Location/i }).first();
      await expect(picker).toBeVisible({ timeout: 15000 });
      const chosen = picker.getByText(LONG_NAME, { exact: true });
      await expect(chosen).toBeVisible({ timeout: 15000 });
      const chosenClip = await laidOut(chosen);
      expect(chosenClip.scroll).toBeLessThanOrEqual(chosenClip.client);

      const add = page.getByRole("button", { name: /Add Location/i }).first();
      expectInside((await picker.boundingBox())!, width);
      expectInside((await add.boundingBox())!, width);
      await expectNoSidewaysScroll(page);
    });

    test(`${width}px: a checkout place shows the whole name beside Add`, async ({
      page,
      authenticatedPage,
    }) => {
      void authenticatedPage;
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/equipment/${checkoutAssetId}`);

      const checkout = page.getByRole("button", { name: /^Check Out$/ });
      await expect(checkout).toBeVisible({ timeout: 15000 });
      await checkout.click();

      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: /To Location/i }).click();
      const picker = dialog
        .getByRole("combobox", { name: /Location/i })
        .first();
      await expect(picker).toBeVisible();
      await picker.click();
      const search = page.getByRole("combobox", { name: /search/i }).last();
      await search.fill(CHECKOUT_PLACE.slice(0, 40));
      await page
        .getByRole("option", { name: new RegExp(CHECKOUT_PLACE) })
        .last()
        .click();

      const chosen = picker.getByText(CHECKOUT_PLACE, { exact: true });
      await expect(chosen).toBeVisible();
      const chosenClip = await laidOut(chosen);
      expect(chosenClip.scroll).toBeLessThanOrEqual(chosenClip.client);

      const add = dialog.getByRole("button", { name: /^Add$/ });
      expectInside((await picker.boundingBox())!, width);
      expectInside((await add.boundingBox())!, width);
      await expectNoSidewaysScroll(page);
    });

    test(`${width}px: a recipe row shows its whole amount beside the name`, async ({
      page,
      authenticatedPage,
    }) => {
      void authenticatedPage;
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/recipes/${recipeId}`);

      const row = page.getByTestId("ingredient-line").first();
      await expect(row).toBeVisible({ timeout: 15000 });
      const amount = row.getByText("123 g", { exact: true });
      await expect(amount).toBeVisible();
      const rowClip = await laidOut(row);
      expect(rowClip.scroll).toBeLessThanOrEqual(rowClip.client);
      expectInside((await amount.boundingBox())!, width);
      await expectNoSidewaysScroll(page);
    });

    test(`${width}px: the count button fits while the place stays readable`, async ({
      page,
      authenticatedPage,
    }) => {
      void authenticatedPage;
      await page.setViewportSize({ width, height: 900 });
      await page.goto(
        `/inventory/stock-takes/count?location=${countLocationId}`,
      );

      const place = page.getByTestId("chosen-place");
      await place.scrollIntoViewIfNeeded();
      await expect(place).toBeVisible({ timeout: 15000 });
      expect(await place.textContent()).toContain(LONG_NAME);
      const placeClip = await laidOut(place);
      expect(placeClip.scroll).toBeLessThanOrEqual(placeClip.client);

      const start = page.getByRole("button", { name: "Start counting" });
      await expect(start).toBeEnabled();
      expectInside((await start.boundingBox())!, width);
      await expectNoSidewaysScroll(page);
    });

    test(`${width}px: recent moves keep their time and Journal link on the page`, async ({
      page,
      authenticatedPage,
    }) => {
      void authenticatedPage;
      // A fresh unbroken product name makes the newest ledger row the one
      // whose text can widen the card.
      const moveName = `MOVE-${TAG}-${width}-${"N".repeat(60)}`;
      const probe = await api.createItem(token, {
        name: moveName,
        quantity: 3,
        location_id: countLocationId,
      });
      try {
        await page.setViewportSize({ width, height: 900 });
        // A phone in a home shows the moves under their tile; wider, the
        // address's tab means nothing and they stand on the overview.
        await page.goto("/inventory?tab=moves");

        await expect(
          page.getByRole("heading", { name: "Recent moves" }),
        ).toBeVisible({ timeout: 15000 });
        const moved = page.getByText(moveName, { exact: true }).first();
        await expect(moved).toBeVisible({ timeout: 15000 });
        const row = moved.locator("xpath=ancestor::li[1]");
        expectInside((await row.boundingBox())!, width);
        expectInside((await row.locator("time").boundingBox())!, width);
        const card = row.locator(
          "xpath=ancestor::div[contains(@class,'rounded-xl')][1]",
        );
        expectInside((await card.boundingBox())!, width);

        const journal = page.getByRole("link", { name: "Journal" });
        await expect(journal).toBeVisible();
        expectInside((await journal.boundingBox())!, width);
        await expectNoSidewaysScroll(page);
      } finally {
        await api.deleteItem(token, probe.id).catch(() => {});
      }
    });

    test(`${width}px: an unbroken widget name stays in its card and dialog`, async ({
      page,
      authenticatedPage,
    }) => {
      void authenticatedPage;
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/widgets");

      const title = page.getByRole("heading", { name: LONG_NAME });
      await expect(title).toBeVisible({ timeout: 15000 });
      const titleClip = await laidOut(title);
      expect(titleClip.scroll).toBeLessThanOrEqual(titleClip.client);

      const card = title.locator(
        "xpath=ancestor::div[contains(@class,'rounded-xl')][1]",
      );
      expectInside((await card.boundingBox())!, width);
      const remove = card.getByRole("button", { name: /delete/i });
      expectInside((await remove.boundingBox())!, width);

      await remove.click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toBeVisible();
      // The entrance animation owns `transform` while it runs: wait until
      // the panel has taken its centred place before measuring it.
      await expect
        .poll(async () => (await dialog.boundingBox())!.x)
        .toBeLessThan(20);
      const dialogClip = await laidOut(dialog);
      expect(dialogClip.scroll).toBeLessThanOrEqual(dialogClip.client);
      expectInside((await dialog.boundingBox())!, width);
      expectInside(
        (await dialog
          .getByRole("button", { name: /delete/i })
          .last()
          .boundingBox())!,
        width,
      );
      await expectNoSidewaysScroll(page);
    });
  }
});
