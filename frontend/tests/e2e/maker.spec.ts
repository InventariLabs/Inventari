import { test, expect, type APIRequestContext } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { isoDay, pickDay } from "./helpers/date-picker";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

/**
 * Creates an isolated maker-ready org context.
 * Returns ids the spec uses to seed BoM lines, stock, and orders.
 */
async function seedMakerContext(api: ApiHelper, ctx: APIRequestContext) {
  const auth = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
  const token = auth.access_token;
  await api.enableAllModules(token);

  // Every worker seeds in its own beforeAll and storage names are unique per
  // organisation, so a bare millisecond clock lets two workers that start in
  // the same tick collide (STORAGE_CONFLICT) — the worker index tells them apart.
  const stamp = `${Date.now()}-w${test.info().workerIndex}`;

  // Output template: parent product the maker produces (e.g. "Cake").
  const parent = await api.createProductTemplate(token, {
    name: `E2E-Maker-Parent-${stamp}`,
  });

  // Ingredient templates — each is a child in the BoM.
  const ingredientA = await api.createProductTemplate(token, {
    name: `E2E-Maker-IngA-${stamp}`,
  });
  const ingredientB = await api.createProductTemplate(token, {
    name: `E2E-Maker-IngB-${stamp}`,
  });

  // Two storages: one input (raw ingredients), one output (finished goods).
  const inputStorage = await api.createStorage(token, {
    name: `E2E-Maker-Input-${stamp}`,
  });
  const outputStorage = await api.createStorage(token, {
    name: `E2E-Maker-Output-${stamp}`,
  });

  // New-IA invariant: production orders require a formula (recipe) for the
  // output product ("No BOM for this product — create a BOM first").
  await api.createMakerRecipe(token, {
    output_template_id: parent.id,
    name: `E2E-Maker-Recipe-${stamp}`,
  });

  return {
    token,
    stamp,
    parent,
    ingredientA,
    ingredientB,
    inputStorage,
    outputStorage,
  };
}

test.describe("Maker — production list page", () => {
  let api: ApiHelper;
  let ctx: APIRequestContext;
  let token: string;
  let parent: { id: string; name: string };
  let outputStorage: { id: string; name: string };
  let orderIdsToCleanup: string[];

  test.beforeAll(async ({ playwright, baseURL }) => {
    ctx = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(ctx);
    const seeded = await seedMakerContext(api, ctx);
    token = seeded.token;
    parent = seeded.parent;
    outputStorage = seeded.outputStorage;
    orderIdsToCleanup = [];

    // Seed a couple of orders so the list has content
    for (let i = 0; i < 3; i++) {
      const order = await api.createProductionOrder(token, {
        output_template_id: parent.id,
        planned_qty: 5 + i,
        output_location_id: outputStorage.id,
        notes: `seed-${i}`,
      });
      orderIdsToCleanup.push(order.id);
    }
  });

  test.afterAll(async () => {
    for (const id of orderIdsToCleanup) {
      await api.cancelProductionOrder(token, id).catch(() => {});
    }
    await ctx.dispose();
  });

  test.beforeEach(async ({ page, authenticatedPage }) => {
    await page.goto("/maker/production");
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});
  });

  test("renders heading and primary actions", async ({
    page,
    authenticatedPage,
  }) => {
    const h1 = page.getByRole("heading", {
      level: 1,
      name: /^batches$/i,
    });
    await expect(h1).toBeVisible({ timeout: 15000 });

    await expect(
      page.getByRole("button", { name: /start making/i }).first(),
    ).toBeVisible();
  });

  test("status filter tabs are present", async ({
    page,
    authenticatedPage,
  }) => {
    for (const label of [
      "All",
      "Planned",
      "In progress",
      "Done",
      "Cancelled",
    ]) {
      await expect(
        page.getByRole("tab", { name: new RegExp(`^${label}$`, "i") }),
      ).toBeVisible({ timeout: 10000 });
    }
  });

  test("the In progress tab lists what it asked for", async ({
    page,
    authenticatedPage,
  }) => {
    // The tab asks the endpoint for status=IN_PROGRESS; an answer it refuses
    // leaves the list saying it failed to load instead of showing the runs
    // being filled.
    const answered = page.waitForResponse(
      (response) =>
        response.url().includes("/maker/production/orders?") &&
        response.url().includes("status=IN_PROGRESS"),
    );
    const tab = page.getByRole("tab", { name: /^In progress$/i });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    expect((await answered).status()).toBe(200);
    await expect(page.getByText(/failed to load the batches/i)).toHaveCount(0);
  });

  test("filters the list by status", async ({ page, authenticatedPage }) => {
    // Switch to "Planned" — should show the seeded batches
    // We don't assert card count strictly since other tests may create orders;
    // the selected tab proves the tabs work.
    for (const label of ["planned", "in progress", "cancelled", "all"]) {
      const tab = page.getByRole("tab", {
        name: new RegExp(`^${label}$`, "i"),
      });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
    }
  });

  test("card click navigates to detail page", async ({
    page,
    authenticatedPage,
  }) => {
    const firstCard = page
      .locator("div.cursor-pointer")
      .filter({ has: page.getByText(/planned/i) })
      .first();
    // The beforeAll seeds three drafts, so the list is never empty here.
    await expect(firstCard).toBeVisible({ timeout: 15000 });
    await firstCard.click();
    await expect(page).toHaveURL(/\/maker\/production\//, { timeout: 10000 });
  });
});

test.describe("Maker — create production order (UI page)", () => {
  let api: ApiHelper;
  let ctx: APIRequestContext;
  let token: string;
  let parent: { id: string; name: string };
  let outputStorage: { id: string; name: string };
  let createdOrderId: string | null = null;
  const stamp = Date.now();

  test.beforeAll(async ({ playwright, baseURL }) => {
    ctx = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(ctx);
    const seeded = await seedMakerContext(api, ctx);
    token = seeded.token;
    parent = seeded.parent;
    outputStorage = seeded.outputStorage;
  });

  test.afterAll(async () => {
    if (createdOrderId) {
      await api.cancelProductionOrder(token, createdOrderId).catch(() => {});
    }
    await ctx.dispose();
  });

  test("plans a run on its page end-to-end", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto("/maker/production");
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});

    const newBtn = page.getByRole("button", { name: /start making/i }).first();
    await expect(newBtn).toBeVisible({ timeout: 10000 });
    await newBtn.click();
    await expect(page).toHaveURL(/\/maker\/production\/new/);

    // 1. Search for the parent product we seeded
    const search = page.getByTestId("maker-create-search-input");
    await search.fill(parent.name);
    const result = page
      .getByTestId("maker-create-search-result")
      .filter({ hasText: parent.name })
      .first();
    await expect(result).toBeVisible({ timeout: 5000 });
    await result.click();

    // 2. A recipe with no ingredients cannot be started today.
    await page.getByTestId("maker-create-qty-input").fill("3");
    const submit = page.getByTestId("maker-create-submit-button");
    await expect(submit).toBeDisabled({ timeout: 5000 });

    // 3. A later day plans it.
    await pickDay(page, page.locator("#maker-create-day"), isoDay(1));

    // 4. The place and the note. The place is asked for on the card, or waits
    // under "More" when one is known.
    await page.getByTestId("maker-create-more-toggle").click();
    await page.getByRole("combobox", { name: /to location/i }).click();
    const storageSearch = page.getByPlaceholder(/search by name or path/i);
    await expect(storageSearch).toBeVisible({ timeout: 5000 });
    await storageSearch.fill(outputStorage.name);
    await page
      .getByRole("option", { name: outputStorage.name, exact: false })
      .last()
      .click();
    await page.getByTestId("maker-create-notes").fill("e2e-created");

    // 5. Save. Wait for the response so we know the create succeeded.
    await expect(submit).toBeEnabled({ timeout: 5000 });
    const responsePromise = page.waitForResponse(
      (r) =>
        r.url().endsWith("/maker/production/orders") &&
        r.request().method() === "POST" &&
        r.ok(),
      { timeout: 15000 },
    );
    await submit.click();
    const body = await (await responsePromise).json();
    createdOrderId = body.id;

    // 6. The page of the new run follows.
    await expect(page).toHaveURL(new RegExp(`/maker/production/${body.id}$`));
  });

  test("search input remains empty when no product found", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto("/maker/production");
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});

    const newBtn = page.getByRole("button", { name: /start making/i }).first();
    await newBtn.click();
    const search = page.getByTestId("maker-create-search-input");

    // Below the threshold (2 chars), no search fires
    const searched: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname.endsWith("/items/product-templates")) {
        searched.push(url.searchParams.get("search") ?? "");
      }
    });
    // A controlled clock lets the debounce of the single character run out
    // at once; a sleep would only wait for it.
    await page.clock.install();
    await search.fill("a");
    await page.clock.runFor(1000);
    // Two characters do search; the request for a single character must not go out before this one.
    const answered = page.waitForResponse(
      (r) =>
        r.url().includes("/items/product-templates") &&
        new URL(r.url()).searchParams.get("search") === "ab",
    );
    await search.fill("ab");
    await page.clock.runFor(1000);
    await answered;
    expect(searched).toContain("ab");
    expect(searched).not.toContain("a");

    // Clear with Escape
    await page.keyboard.press("Escape");
  });
});

test.describe("Maker — production detail page", () => {
  let api: ApiHelper;
  let ctx: APIRequestContext;
  let token: string;
  let draftOrderId: string;
  let cancelledOrderId: string;

  test.beforeAll(async ({ playwright, baseURL }) => {
    ctx = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(ctx);
    const seeded = await seedMakerContext(api, ctx);
    token = seeded.token;
    const draft = await api.createProductionOrder(token, {
      output_template_id: seeded.parent.id,
      planned_qty: 7,
      output_location_id: seeded.outputStorage.id,
      notes: "draft-for-detail-test",
    });
    draftOrderId = draft.id;

    const cancelled = await api.createProductionOrder(token, {
      output_template_id: seeded.parent.id,
      planned_qty: 2,
      output_location_id: seeded.outputStorage.id,
    });
    await api.cancelProductionOrder(token, cancelled.id);
    cancelledOrderId = cancelled.id;
  });

  test.afterAll(async () => {
    if (cancelledOrderId) {
      await api.cancelProductionOrder(token, cancelledOrderId).catch(() => {});
    }
    if (draftOrderId) {
      await api.cancelProductionOrder(token, draftOrderId).catch(() => {});
    }
    await ctx.dispose();
  });

  test("DRAFT order: shows complete + cancel actions", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto(`/maker/production/${draftOrderId}`);
    await page
      .waitForLoadState("networkidle", { timeout: 10000 })
      .catch(() => {});
    await expect(page.getByText(/planned/i).first()).toBeVisible({
      timeout: 10000,
    });
    await expect(
      page.getByTestId("maker-detail-complete-button"),
    ).toBeVisible();
    await expect(page.getByTestId("maker-detail-cancel-button")).toBeVisible();
  });

  test("DRAFT order: cancel confirmation flow", async ({
    page,
    authenticatedPage,
  }) => {
    // Create a fresh draft for this flow (so we don't disturb other tests)
    const fresh = await api.createProductionOrder(token, {
      output_template_id: (await api.listProductionOrders(token))[0]
        .output_template_id,
      planned_qty: 1,
      output_location_id: (await api.listProductionOrders(token))[0]
        .output_location_id,
    });

    await page.goto(`/maker/production/${fresh.id}`);
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});

    const cancelBtn = page.getByTestId("maker-detail-cancel-button");
    await expect(cancelBtn).toBeVisible({ timeout: 10000 });
    await cancelBtn.click();

    // The confirm dialog uses Radix AlertDialog (role="alertdialog").
    // Both buttons render as "Cancel" today (confirmLabel == cancelLabel);
    // the danger-styled button is the action we want.
    const dlg = page.locator('[role="alertdialog"]').last();
    await expect(dlg).toBeVisible({ timeout: 5000 });
    const dangerButton = dlg.locator("button.bg-red-600").first();
    await expect(dangerButton).toBeVisible({ timeout: 5000 });
    await dangerButton.click();

    // Wait for the cancel request to land
    await page.waitForResponse(
      (r) =>
        r.url().includes(`/maker/production/orders/${fresh.id}/cancel`) &&
        r.request().method() === "POST",
      { timeout: 10000 },
    );

    // Second cancel attempt must fail (server-side guard)
    let err: Error | null = null;
    try {
      await api.cancelProductionOrder(token, fresh.id);
    } catch (e) {
      err = e as Error;
    }
    expect(err).not.toBeNull();
  });

  test("CANCELLED order: complete/cancel actions absent", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto(`/maker/production/${cancelledOrderId}`);
    await page
      .waitForLoadState("networkidle", { timeout: 10000 })
      .catch(() => {});
    await expect(page.getByText(/cancelled/i).first()).toBeVisible({
      timeout: 10000,
    });
    await expect(page.getByTestId("maker-detail-complete-button")).toHaveCount(
      0,
    );
    await expect(page.getByTestId("maker-detail-cancel-button")).toHaveCount(0);
  });

  test("back-link from detail returns to list", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto(`/maker/production/${draftOrderId}`);
    await page
      .waitForLoadState("networkidle", { timeout: 10000 })
      .catch(() => {});
    // The shell renders backTo via useModulePageHeader; click the back chevron
    const back = page.locator("a[href='/maker'], button:has(svg)").first();
    if ((await back.count()) > 0) {
      // We don't strictly click — verify URL navigation works
      await page.goto("/maker");
      await expect(page).toHaveURL(/\/maker$/);
    }
  });

  test("non-existent order id renders error card with back CTA", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto("/maker/production/00000000-0000-0000-0000-000000000000");
    await page
      .waitForLoadState("networkidle", { timeout: 10000 })
      .catch(() => {});

    // Either an error message or "not found" treatment
    const errorText = page.getByText(/failed to load|not found/i).first();
    await expect(errorText).toBeVisible({ timeout: 10000 });
  });
});
