import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

test.describe("Shopping Lists — flow", () => {
  let api: ApiHelper;
  let token: string;
  let seedListId: string;
  const seedListName = `E2E-List-Seed-${Date.now()}`;

  test.beforeAll(async ({ playwright, baseURL }) => {
    const requestContext = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(requestContext);
    const authData = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    token = authData.access_token;

    const list = await api.createShoppingList(token, { name: seedListName });
    seedListId = list.id;
    await api.addShoppingListItem(token, seedListId, {
      name: "E2E-Item-Seed",
      quantity: 3,
      unit: "pcs",
    });
  });

  test.afterAll(async () => {
    if (token && seedListId) {
      await api.deleteShoppingList(token, seedListId).catch(() => {});
    }
  });

  test.beforeEach(async ({ page, authenticatedPage }) => {
    await page.goto("/shopping-lists");
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});
  });

  test("displays shopping lists page", async ({ page, authenticatedPage }) => {
    await expect(page.locator("h1, h2").first()).toBeVisible({
      timeout: 10000,
    });
    await expect(page.getByRole("button", { name: /new list/i })).toBeVisible({
      timeout: 10000,
    });
  });

  test("seeded list is visible", async ({ page, authenticatedPage }) => {
    await expect(page.getByText(seedListName).first()).toBeVisible({
      timeout: 10000,
    });
  });

  test("opens list detail and shows seeded item", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto(`/shopping-lists/${seedListId}`);
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});
    const seeded = page.getByText("E2E-Item-Seed");
    await expect(seeded).toBeVisible({ timeout: 10000 });
  });

  test("creates a new shopping list via UI", async ({
    page,
    authenticatedPage,
  }) => {
    const newBtn = page.getByRole("button", { name: /new list/i });
    await expect(newBtn).toBeVisible({ timeout: 10000 });
    await newBtn.click();

    const dialog = page.locator('[role="dialog"]');
    await expect(dialog).toBeVisible({ timeout: 10000 });

    const nameInput = dialog.locator("input").first();
    const listName = `E2E-List-New-${Date.now()}`;
    await nameInput.fill(listName);

    const submitBtn = dialog.getByRole("button", {
      name: /create|save|submit/i,
    });
    await submitBtn.click();

    await expect(page.getByText(listName)).toBeVisible({ timeout: 10000 });

    const items = await api.listShoppingLists(token);
    const created = items.find(
      (l: { name?: string; title?: string }) =>
        (l.name || (l as { title?: string }).title || "") === listName,
    );
    if (created)
      await api.deleteShoppingList(token, created.id).catch(() => {});
  });

  test("marks item as purchased", async ({ page, authenticatedPage }) => {
    await page.goto(`/shopping-lists/${seedListId}`);
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});

    const purchaseToggle = page
      .locator('[data-testid="purchase-checkbox"]')
      .first();
    await expect(purchaseToggle).toBeVisible({ timeout: 5000 });
    // A bought item sorts below the others, so count the pressed toggles
    // instead of watching the first one.
    const bought = page.locator(
      '[data-testid="purchase-checkbox"][aria-pressed="true"]',
    );
    const before = await bought.count();
    await expect(purchaseToggle).toHaveAttribute("aria-pressed", "false");
    await purchaseToggle.click();
    await expect(bought).toHaveCount(before + 1, { timeout: 5000 });
  });

  for (const [width, height] of [
    [390, 844],
    [1920, 1080],
  ]) {
    test(`keeps the keyboard on a ticked line at ${width}px`, async ({
      page,
      authenticatedPage,
    }) => {
      const { id } = await api.createShoppingList(token, {
        name: `E2E-List-Tick-${width}-${Date.now()}`,
      });
      try {
        await api.addShoppingListItem(token, id, {
          name: "E2E-Item-Tick",
          quantity: 1,
          unit: "pcs",
        });
        await page.setViewportSize({ width, height });
        await page.goto(`/shopping-lists/${id}`);

        const toggle = page.getByTestId("purchase-checkbox");
        await toggle.focus();
        for (const pressed of ["true", "false"]) {
          await page.keyboard.press("Space");
          await expect(toggle).toHaveAttribute("aria-pressed", pressed);
          await expect(toggle).toBeFocused();
        }
      } finally {
        await api.deleteShoppingList(token, id);
      }
    });
  }

  test("deletes a shopping list", async ({ page, authenticatedPage }) => {
    // The full name, never its prefix: lists an interrupted run left behind
    // carry the same prefix and would keep the count above zero.
    const name = `E2E-List-Del-${Date.now()}`;
    const newList = await api.createShoppingList(token, { name });
    await page.goto("/shopping-lists");
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});

    const listCard = page
      .locator('[data-testid="shopping-list-card"]')
      .filter({ hasText: name });
    await expect(listCard).toBeVisible({ timeout: 10000 });

    // Delete lives behind the card's "⋯" action menu, not a bare icon.
    await listCard.getByRole("button", { name: /actions for/i }).click();
    await page.getByRole("button", { name: /delete list/i }).click();

    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: /confirm|delete|usuń|tak/i })
      .last()
      .click();
    await expect(page.getByText(name)).toHaveCount(0, {
      timeout: 10000,
    });
    // The UI path above deleted it; this only tidies up after a failure.
    await api.deleteShoppingList(token, newList.id).catch(() => {});
  });
});
