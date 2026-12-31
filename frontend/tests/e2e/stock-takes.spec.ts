import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

test.describe("Stock Takes — inventory counting flow", () => {
  let api: ApiHelper;
  let token: string;
  let seedStockTakeId: string;
  let ownedSeedStockTake = false;
  let seedStorageId: string | undefined;

  test.beforeAll(async ({ playwright, baseURL }, testInfo) => {
    const requestContext = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(requestContext);
    const authData = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    token = authData.access_token;
    await api.enableAllModules(token);

    // The seed count opens on a place of its own: a count on a place that
    // another spec created and is about to click would turn that click into
    // "resume the open count".
    try {
      seedStorageId = (
        await api.createStorage(token, {
          name: `E2E-StockTake-Loc-${Date.now()}-w${testInfo.workerIndex}`,
        })
      ).id;
      const stockTake = await api.createStockTake(token, {
        name: `E2E-StockTake-${Date.now()}`,
        location_id: seedStorageId,
      });
      seedStockTakeId = stockTake.id;
      ownedSeedStockTake = true;
    } catch {
      const existing = await api.listStockTakes(token);
      const active = existing.find(
        (st) => st.status === "in_progress" || st.status === "draft",
      );
      if (active) {
        seedStockTakeId = active.id;
        ownedSeedStockTake = false;
      }
    }
  });

  test.afterAll(async () => {
    if (token && seedStockTakeId && ownedSeedStockTake) {
      await api.deleteStockTake(token, seedStockTakeId).catch(() => {});
    }
    if (token && seedStorageId) {
      await api.deleteStorage(token, seedStorageId).catch(() => {});
    }
  });

  // The count this describe seeded, opened by id: the list links every take
  // that is not completed to its counting screen, cancelled ones included,
  // and a parallel test may have just cancelled the first one in it.
  function countingPath(): string {
    expect(seedStockTakeId, "a stock take was seeded to count").toBeTruthy();
    return `/inventory/stock-takes/${seedStockTakeId}/counting`;
  }

  test.beforeEach(async ({ page, authenticatedPage }) => {
    await page.goto("/inventory/stock-takes");
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});
  });

  test("starts a new stock take via create button", async ({
    page,
    authenticatedPage,
  }) => {
    const uid = `${Date.now()}-w${test.info().workerIndex}`;
    const storageName = `E2E-StockTake-New-${uid}`;
    const storage = await api.createStorage(token, { name: storageName });
    const productName = `E2E-StockTake-Counted-${uid}`;
    const item = await api.createItem(token, {
      name: productName,
      quantity: 4,
      location_id: storage.id,
    });

    await page.getByRole("button", { name: "New stock take" }).first().click();
    const form = page.getByRole("dialog", { name: "New stock take" });
    await form.getByRole("combobox", { name: "Location" }).click();
    const places = page.getByRole("dialog").last();
    await places.getByRole("textbox").first().fill(storageName);
    await places.getByRole("button", { name: storageName }).first().click();
    await form
      .getByRole("textbox", { name: "Stock take name" })
      .fill(`E2E-StockTake-New-${uid}`);
    await form.getByRole("button", { name: "Create", exact: true }).click();

    // The count is open, with what stands on that location to be counted.
    await expect(page).toHaveURL(/\/stock-takes\/[0-9a-f-]{36}\/counting$/);
    await expect(page.getByText(productName).first()).toBeVisible();

    const takeId = page.url().split("/").at(-2)!;
    await api.deleteStockTake(token, takeId);
    // The place stays: a location with stock movements cannot be deleted.
    await api.deleteItem(token, item.id);
  });

  test("counting page loads with search UI", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto(countingPath());
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});

    const countingInput = page.locator(
      '[data-testid="stock-take-counting-input"]',
    );
    await expect(countingInput).toBeVisible({ timeout: 15000 });
  });

  test("complete button is enabled on active stock take", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto(countingPath());
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});

    const completeBtn = page.locator('[data-testid="stock-take-complete-btn"]');
    await expect(completeBtn).toBeVisible({ timeout: 10000 });
    await expect(completeBtn).toBeEnabled();
  });

  test("cancel button is enabled on active stock take", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto(countingPath());
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});

    const cancelBtn = page.locator('[data-testid="stock-take-cancel-btn"]');
    await expect(cancelBtn).toBeVisible({ timeout: 10000 });
    await expect(cancelBtn).toBeEnabled();
  });

  test("shows status tabs on list page", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto("/inventory/stock-takes");
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});
    for (const name of ["All", "In progress", "Completed", "Cancelled"]) {
      await expect(page.getByRole("tab", { name })).toBeVisible({
        timeout: 10000,
      });
    }
  });
});

test.describe("Stock Takes — a finished count and the phone's counting card", () => {
  // Both tests open a stock take on the same location, which holds one count
  // in progress at a time: they run in the order written, and the first
  // completes its count before the second starts one.
  test.describe.configure({ mode: "serial" });

  let api: ApiHelper;
  let token: string;
  let testStorageId: string;
  let testItemId: string;

  test.beforeAll(async ({ playwright, baseURL }) => {
    const requestContext = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(requestContext);
    const authData = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    token = authData.access_token;
    await api.enableAllModules(token);

    const storage = await api.createStorage(token, {
      name: `Z_Lifecycle Storage ${Date.now()}`,
    });
    testStorageId = storage.id;

    const item = await api.createItem(token, {
      name: `E2E-ST-Item-${Date.now()}`,
      quantity: 10,
      location_id: testStorageId,
    });
    testItemId = item.id;
  });

  test.afterAll(async () => {
    if (token) {
      if (testItemId) await api.deleteItem(token, testItemId).catch(() => {});
      if (testStorageId)
        await api.deleteStorage(token, testStorageId).catch(() => {});
    }
  });

  // the redirect after completing a stock take targets
  // /inventory/stock-takes/{id}/report — that route must be registered: an
  // unregistered one shows "Page Not Found" after the most labor-intensive
  // operation in the system.
  test("report route renders after completion", async ({
    page,
    authenticatedPage,
  }) => {
    const st = await api.createStockTake(token, {
      name: `E2E-Report-${Date.now()}`,
      location_id: testStorageId,
    });
    const items = await api.getStockTakeItems(token, st.id);
    // The beforeAll put an item on this location, so the count has a line.
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      await api.countStockTakeItem(
        token,
        st.id,
        String(item.id),
        Number(item.system_quantity),
      );
    }
    await api.completeStockTake(token, st.id);

    await page.goto(`/inventory/stock-takes/${st.id}/report`);
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});

    // Not "Page Not Found": the summary must render instead.
    await expect(page.getByText(/perfect matches/i).first()).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByText(/not counted/i).first()).toBeVisible();

    await api.deleteStockTake(token, st.id).catch(() => {});
  });

  // at 390 px the counting controls (minus / quantity / plus /
  // save) must sit inside the viewport — the "+" at 404 px and the
  // save button at 446 px must not fall past the right edge of a 384 px card,
  // with no horizontal scrolling.
  test.describe("mobile counting card at 390px", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    let mobileStockTakeId: string;

    test.afterAll(async () => {
      if (mobileStockTakeId) {
        await api.deleteStockTake(token, mobileStockTakeId).catch(() => {});
      }
    });

    test("quantity controls and save fit within the viewport", async ({
      page,
      authenticatedPage,
    }) => {
      const st = await api.createStockTake(token, {
        name: `E2E-Mobile-${Date.now()}`,
        location_id: testStorageId,
      });
      mobileStockTakeId = st.id;
      const detail = await api.getStockTake(token, mobileStockTakeId);
      expect(detail.items_count as number).toBeGreaterThan(0);

      await page.goto(`/inventory/stock-takes/${mobileStockTakeId}/counting`);
      await page
        .waitForLoadState("networkidle", { timeout: 15000 })
        .catch(() => {});

      const card = page.getByTestId("stock-take-item-card").first();
      await expect(card).toBeVisible({ timeout: 15000 });

      const saveBtn = card.getByRole("button", { name: /save/i });
      await saveBtn.scrollIntoViewIfNeeded();

      const viewportWidth = (await page.viewportSize())?.width ?? 390;
      const box = await saveBtn.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewportWidth);

      // The quantity input stretches across the row instead of the old
      // fixed 64 px (w-16) — the primary touch target during counting.
      // It is a text input now (a number field rewrites itself over the
      // "." mid-edit), so role is textbox, not spinbutton.
      const countInput = card.getByRole("textbox", {
        name: /counted quantity/i,
      });
      const inputBox = await countInput.boundingBox();
      expect(inputBox).not.toBeNull();
      expect(inputBox!.width).toBeGreaterThan(64);
    });
  });
});
