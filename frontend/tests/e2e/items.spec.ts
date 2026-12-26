import { test, expect } from "./fixtures/auth";
import type { Locator, Page, Request } from "@playwright/test";
import { ApiHelper } from "./helpers/api";
import { countApiReads } from "./helpers/request-budget";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";
import { openProductCard } from "./helpers/product-card";

/** Measured at 21 reads on a fresh install, with headroom for a couple more: raise it with a reason. */
const ITEM_LIST_READ_BUDGET = 25;

test.describe("Items — CRUD flow", () => {
  let api: ApiHelper;
  let testStorageId: string;
  let testCategoryId: string;
  const addedItemIds: string[] = [];

  const uniqueId = () => Math.random().toString(36).substring(2, 9);
  let expiringName = `Expiring Product ${uniqueId()}`;
  const expiredName = `Expired Product ${uniqueId()}`;
  const lowStockName = `Low Stock Product ${uniqueId()}`;

  test.beforeAll(async ({ playwright, baseURL }) => {
    const requestContext = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(requestContext);
    const authData = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    const token = authData.access_token;

    // The expiring/expired chips show when the organization tracks expiry,
    // which the page reads from two places: a location of an expiry kind, or
    // the statistics overview. The second goes away while another spec
    // switches the workspace profile, so this one brings the first.
    const expiryTypeId = await api.ensureExpiryStorageType(token);

    const storage = await api.createStorage(token, {
      name: `Z_Test Storage ${uniqueId()}`,
      location_type_id: expiryTypeId,
    });
    testStorageId = storage.id;

    const category = await api.createCategory(token, {
      name: `Z_Test Category ${uniqueId()}`,
    });
    testCategoryId = category.id;

    const today = new Date();
    const in5Days = new Date(today);
    in5Days.setDate(today.getDate() + 5);

    const past5Days = new Date(today);
    past5Days.setDate(today.getDate() - 5);

    const expiring = await api.createItem(token, {
      name: expiringName,
      quantity: 10,
      location_id: testStorageId,
      category_id: testCategoryId,
      expiry_date: in5Days.toISOString().split("T")[0],
    });

    const expired = await api.createItem(token, {
      name: expiredName,
      quantity: 10,
      location_id: testStorageId,
      category_id: testCategoryId,
      expiry_date: past5Days.toISOString().split("T")[0],
    });

    const lowStock = await api.createItem(token, {
      name: lowStockName,
      quantity: 1,
      location_id: testStorageId,
      category_id: testCategoryId,
    });

    addedItemIds.push(expiring.id, expired.id, lowStock.id);
  });

  test.afterAll(async () => {
    const authData = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    const token = authData.access_token;
    for (const id of addedItemIds) {
      await api.deleteItem(token, id).catch(() => {});
    }
    if (testStorageId)
      await api.deleteStorage(token, testStorageId).catch(() => {});
    if (testCategoryId)
      await api.deleteCategory(token, testCategoryId).catch(() => {});
  });

  test.beforeEach(async ({ page, authenticatedPage }) => {
    // The low-stock chip belongs to a list that loaded: while its request fails
    // the page shows an error panel and no such chip (an empty account has none
    // either). A test that goes straight for a chip then reports a missing
    // selector, and says nothing of the request that failed — so the screen
    // is first held to showing a row, and a miss names the failed answers,
    // the requests that died with no answer at all, and the page it ended on.
    const failedLists: string[] = [];
    const isListGet = (request: Request) =>
      request.method() === "GET" &&
      new URL(request.url()).pathname === "/api/v1/items";
    page.on("response", (response) => {
      if (isListGet(response.request()) && !response.ok()) {
        failedLists.push(`${response.status()} ${response.url()}`);
      }
    });
    page.on("requestfailed", (request) => {
      if (isListGet(request)) {
        failedLists.push(
          `${request.failure()?.errorText ?? "failed"} ${request.url()}`,
        );
      }
    });
    await page.goto("/inventory/items");
    await page.waitForLoadState("networkidle").catch(() => {});
    try {
      await expect(page.getByTestId("item-row").first()).toBeVisible({
        timeout: 15000,
      });
    } catch (error) {
      throw new Error(
        `The item list showed no row on ${page.url()}. Failed list requests: ${
          failedLists.join(", ") || "none"
        }`,
        { cause: error },
      );
    }
  });

  test("displays item list", async ({ page, authenticatedPage }) => {
    await expect(page.locator("h1").first()).toBeVisible({ timeout: 15000 });
    await expect(
      page.getByTestId("item-name").filter({ hasText: expiringName }),
    ).toBeVisible({
      timeout: 15000,
    });
  });

  test("opening the item list asks each endpoint once, within a budget", async ({
    page,
    authenticatedPage,
  }) => {
    // The beforeEach already opened the list; open it again with the count on.
    const tally = countApiReads(page);
    await page.goto("/inventory/items");
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});
    await expect(
      page.getByTestId("item-name").filter({ hasText: expiringName }),
    ).toBeVisible({ timeout: 15000 });

    expect(tally.repeated(), tally.reads.join("\n")).toEqual({});
    expect(tally.reads.length, tally.reads.join("\n")).toBeLessThanOrEqual(
      ITEM_LIST_READ_BUDGET,
    );
  });

  test("searches item by name", async ({ page, authenticatedPage }) => {
    const searchInput = page.locator('[data-testid="list-search-input"]');
    await expect(searchInput).toBeVisible({ timeout: 10000 });
    await searchInput.fill(expiringName);
    await expect(
      page.getByTestId("item-name").filter({ hasText: expiringName }),
    ).toBeVisible({
      timeout: 10000,
    });
    await expect(
      page.getByTestId("item-name").filter({ hasText: lowStockName }),
    ).not.toBeVisible();
  });

  test("filters expiring items", async ({ page, authenticatedPage }) => {
    const expiringBtn = page.locator('[data-testid="filter-expiring"]').first();
    await expect(expiringBtn).toBeVisible({ timeout: 10000 });
    await expiringBtn.click();
    await page.waitForLoadState("networkidle").catch(() => {});
    await expect(
      page.getByTestId("item-name").filter({ hasText: expiringName }),
    ).toBeVisible({
      timeout: 10000,
    });
  });

  test("filters expired items", async ({ page, authenticatedPage }) => {
    const expiredBtn = page.locator('[data-testid="filter-expired"]').first();
    await expect(expiredBtn).toBeVisible({ timeout: 10000 });
    await expiredBtn.click();
    await page.waitForLoadState("networkidle").catch(() => {});
    await expect(
      page.getByTestId("item-name").filter({ hasText: expiredName }),
    ).toBeVisible({
      timeout: 10000,
    });
  });

  test("filters low stock items", async ({ page, authenticatedPage }) => {
    const lowStockBtn = page
      .locator('[data-testid="filter-low_stock"]')
      .first();
    await expect(lowStockBtn).toBeVisible({ timeout: 10000 });
    await lowStockBtn.click();
    await page.waitForLoadState("networkidle").catch(() => {});
    await expect(page.locator("body")).not.toContainText(/error|błąd/i);
  });

  test("opens the product's card from its name, and from there its page with the actions in the header", async ({
    page,
    authenticatedPage,
  }) => {
    const card = await openProductCard(page, lowStockName);
    await expect(page).toHaveURL(/\/inventory\/items$/);
    await card.getByRole("link", { name: "Details and history" }).click();

    await expect(page).toHaveURL(/\/inventory\/items\/[0-9a-f-]{36}$/);
    await expect(
      page.getByRole("heading", { name: lowStockName, level: 1 }),
    ).toBeVisible({ timeout: 10000 });
    await expect(
      page.getByRole("heading", { name: "Edit product" }),
    ).toHaveCount(0);
    // The add and remove buttons name the record's unit after the figure.
    for (const action of [
      /^Remove 1 \S+$/,
      /^Add 1 \S+$/,
      /^Move$/,
      /^Delete$/,
    ]) {
      await expect(page.getByRole("button", { name: action })).toBeVisible();
    }

    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(
      page.locator('[role="dialog"]').filter({
        has: page.getByRole("heading", { name: "Edit product" }),
      }),
    ).toBeVisible({ timeout: 10000 });
  });

  // The suite's desktop window is 1280 px wide, where the card is docked
  // beside the list.
  test("the docked card leaves the list usable, swaps with a row and closes by keyboard", async ({
    page,
    authenticatedPage,
  }) => {
    const first = await openProductCard(page, lowStockName);

    // Away from the name too: the whole row opens the card.
    const other = page.getByTestId("item-row").filter({ hasText: expiredName });
    await other.getByRole("cell").last().click();
    const second = page.getByRole("dialog", { name: expiredName, exact: true });
    await expect(second).toBeVisible();
    await expect(first).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(second).toHaveCount(0);
    const link = other.getByRole("link", { name: expiredName, exact: true });
    await expect(link).toBeFocused();

    await page.keyboard.press("Enter");
    await expect(second).toBeFocused();
    await page.keyboard.press("Escape");

    const [tab] = await Promise.all([
      page.context().waitForEvent("page"),
      link.click({ modifiers: ["ControlOrMeta"] }),
    ]);
    await expect(tab).toHaveURL(/\/inventory\/items\/[0-9a-f-]{36}$/);
    await tab.close();
    await expect(second).toHaveCount(0);
  });

  // A wide window gives the place's column more than its name takes, which
  // only a real layout can show.
  test("a click beside a place's name opens the card, not the place", async ({
    page,
    authenticatedPage,
  }) => {
    await page.setViewportSize({ width: 1694, height: 900 });
    const row = page.getByTestId("item-row").filter({ hasText: lowStockName });
    const toPlace = 'a[href^="/inventory/locations/"]';
    const place = row.locator(toPlace);
    const cell = row.getByRole("cell").filter({ has: page.locator(toPlace) });
    await expect(place).toBeVisible();

    const link = (await place.boundingBox())!;
    const box = (await cell.boundingBox())!;
    const blank = box.x + box.width - (link.x + link.width);
    expect(blank).toBeGreaterThan(20);
    // Through the cell, which scrolls to it: a row may stand below the fold.
    await cell.click({
      position: {
        x: link.x - box.x + link.width + blank / 2,
        y: link.y - box.y + 5,
      },
    });

    await expect(
      page.getByRole("dialog", { name: lowStockName, exact: true }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/inventory\/items$/);
  });

  // Between a phone and a desktop the list is cards. The name's link is
  // stretched over the whole card, which only a real layout can show.
  test("on a tablet a tap anywhere on a product's row opens its card", async ({
    page,
    authenticatedPage,
  }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    const row = page.getByTestId("item-row").filter({ hasText: lowStockName });
    await expect(row.getByRole("link", { name: lowStockName })).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
    const card = page.getByRole("dialog", { name: lowStockName, exact: true });

    // The quantity on the left, the middle, and the empty right end.
    for (const at of [0.05, 0.5, 0.97]) {
      const box = (await row.boundingBox())!;
      await row.click({
        position: { x: box.width * at, y: box.height / 2 },
      });
      await expect(card).toBeVisible();
      await expect(page).toHaveURL(/\/inventory\/items$/);
      await page.keyboard.press("Escape");
      await expect(card).toHaveCount(0);
    }
  });

  test("edits an item name and quantity", async ({
    page,
    authenticatedPage,
  }) => {
    await expect(
      page.getByTestId("item-name").filter({ hasText: expiringName }),
    ).toBeVisible({
      timeout: 15000,
    });
    const card = await openProductCard(page, expiringName);
    await card.getByRole("button", { name: "Edit product" }).click();

    const dialog = page.locator('[role="dialog"]').filter({
      has: page.getByRole("heading", { name: "Edit product" }),
    });
    await expect(dialog).toBeVisible({ timeout: 5000 });

    // The "?" beside a rare field has to draw at this window's width, not
    // only answer to its name: its button is smaller from the tablet up.
    await expect(
      dialog.getByRole("button", { name: /Counted in/ }).locator("svg"),
    ).toBeVisible();

    const newName = `${expiringName} Edited`;
    const nameInput = dialog.locator("#name");
    await expect(nameInput).toBeVisible({ timeout: 5000 });
    await nameInput.clear();
    await nameInput.fill(newName);

    // The sheet footer sits outside the <form> (FormSheetFooter, §4.3), so
    // Save is a type="button" that calls the submit handler — match it by
    // role and name, not by the form-control type.
    const saveBtn = dialog
      .getByRole("button", { name: /^(save|zapisz)\b/i })
      .first();
    await saveBtn.click();

    await expect(
      page.getByTestId("item-name").filter({ hasText: newName }),
    ).toBeVisible({
      timeout: 10000,
    });
    expiringName = newName;
  });

  test("consumes an item from its card", async ({
    page,
    authenticatedPage,
  }) => {
    // The card's "Use" button asks how much and why before it takes stock
    // off the shelf.
    const card = await openProductCard(page, lowStockName);
    await card.getByRole("button", { name: "Use", exact: true }).click();
    const dialog = page.getByRole("alertdialog", {
      name: "Remove from stock",
    });
    await expect(dialog).toBeVisible({ timeout: 5000 });
    await dialog.getByLabel("Quantity to remove").fill("1");

    const consumeResponse = page.waitForResponse(
      (resp) => resp.url().includes("/consume") && resp.status() === 200,
      { timeout: 10000 },
    );
    await dialog.getByRole("button", { name: /^Remove 1/ }).click();
    await consumeResponse;

    await page.goto("/inventory/items");
    await page.waitForLoadState("networkidle").catch(() => {});
    await expect(
      page.getByTestId("item-name").filter({ hasText: lowStockName }),
    ).not.toBeVisible({
      timeout: 10000,
    });
  });

  test("discards an item", async ({ page, authenticatedPage }) => {
    await expect(
      page.getByTestId("item-name").filter({ hasText: expiredName }),
    ).toBeVisible({
      timeout: 15000,
    });
    const card = await openProductCard(page, expiredName);
    await card.getByRole("button", { name: "Delete product" }).click();

    // Deleting a record asks for its reason first (DeleteReasonDialog): the
    // confirm button stays disabled until one is picked, so the deletion
    // waits for the answer. The endpoint answers 204, not 200.
    const reasonSelect = page.getByTestId("deletion-reason");
    await expect(reasonSelect).toBeVisible({ timeout: 5000 });
    await reasonSelect.selectOption({ value: "EXPIRED" });

    const discardResponse = page.waitForResponse(
      (resp) => resp.request().method() === "DELETE" && resp.status() === 204,
      { timeout: 10000 },
    );
    const confirmBtn = page
      .locator('[role="alertdialog"]')
      .getByRole("button", { name: /^delete$/i });
    await confirmBtn.click();
    await discardResponse;

    await page.goto("/inventory/items");
    await page.waitForLoadState("networkidle").catch(() => {});
    await expect(
      page.getByTestId("item-name").filter({ hasText: expiredName }),
    ).not.toBeVisible({
      timeout: 10000,
    });
  });
});

test.describe("Items — modal backdrop guard", () => {
  let api: ApiHelper;
  let testStorageId: string;
  let testCategoryId: string;
  let itemId: string;
  const itemName = `MQA8 Backdrop Item ${Math.random().toString(36).substring(2, 9)}`;

  test.beforeAll(async ({ playwright, baseURL }, testInfo) => {
    const requestContext = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(requestContext);
    const authData = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    const token = authData.access_token;

    // The worker index keeps two workers entering this hook in the same
    // millisecond from building one location name.
    const storage = await api.createStorage(token, {
      name: `Z_Test MQA8 Storage ${Date.now()}-w${testInfo.workerIndex}`,
    });
    testStorageId = storage.id;

    const category = await api.createCategory(token, {
      name: `Z_Test MQA8 Category ${Date.now()}`,
    });
    testCategoryId = category.id;

    const item = await api.createItem(token, {
      name: itemName,
      quantity: 5,
      location_id: testStorageId,
      category_id: testCategoryId,
    });
    itemId = item.id;
  });

  test.afterAll(async () => {
    const authData = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    const token = authData.access_token;
    if (itemId) await api.deleteItem(token, itemId).catch(() => {});
    if (testStorageId)
      await api.deleteStorage(token, testStorageId).catch(() => {});
    if (testCategoryId)
      await api.deleteCategory(token, testCategoryId).catch(() => {});
  });

  async function openEditModal(page: Page): Promise<Locator> {
    await page.goto("/inventory/items");
    await page.waitForLoadState("networkidle").catch(() => {});
    await expect(
      page.getByTestId("item-name").filter({ hasText: itemName }),
    ).toBeVisible({
      timeout: 15000,
    });
    const card = await openProductCard(page, itemName);
    await card.getByRole("button", { name: "Edit product" }).click();

    // The card's Edit opens the dialog headed "Edit product".
    const dialog = page.locator('[role="dialog"]').filter({
      has: page.getByRole("heading", { name: "Edit product" }),
    });
    await expect(dialog).toBeVisible({ timeout: 10000 });
    return dialog;
  }

  function backdropPointOutside(
    box: { x: number; y: number; width: number; height: number },
    viewport: { width: number; height: number } | null,
  ): { x: number; y: number } {
    const h = viewport?.height ?? 720;
    // The app shell's fixed top bar (`--z-app-bar`) still sits above the modal
    // backdrop, so the top ~56px is not clickable backdrop. Pick a point just
    // left of the dialog panel, at its vertical middle — reliably on the
    // backdrop, below the top bar and outside the panel on desktop.
    const x = Math.max(5, Math.floor(box.x - 20));
    const y = Math.min(h - 5, Math.max(70, Math.floor(box.y + box.height / 2)));
    return { x, y };
  }

  test("a press that starts inside the edit modal and ends on the backdrop keeps it open; a full backdrop press closes it", async ({
    page,
    authenticatedPage,
  }) => {
    const dialog = await openEditModal(page);

    // mousedown on a field inside the panel (selecting text in an input and
    // letting go outside the panel is the everyday way to hit this).
    const nameInput = dialog.getByRole("textbox", { name: /^name/i });
    await expect(nameInput).toBeVisible({ timeout: 5000 });
    const inputBox = await nameInput.boundingBox();
    expect(inputBox).not.toBeNull();
    await page.mouse.move(
      inputBox!.x + inputBox!.width / 2,
      inputBox!.y + inputBox!.height / 2,
    );
    await page.mouse.down();

    // Release over the backdrop (outside the dialog panel).
    const dialogBox = await dialog.boundingBox();
    expect(dialogBox).not.toBeNull();
    const backdrop = backdropPointOutside(dialogBox!, page.viewportSize());
    await page.mouse.move(backdrop.x, backdrop.y);
    await page.mouse.up();

    // The split press must not close the modal.
    await expect(dialog).toBeVisible({ timeout: 5000 });

    // Sanity: a press that both starts and ends on the backdrop still closes.
    await page.mouse.move(backdrop.x, backdrop.y);
    await page.mouse.down();
    await page.mouse.up();
    await expect(dialog).toBeHidden({ timeout: 5000 });
  });
});
