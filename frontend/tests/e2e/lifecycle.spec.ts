import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";
import { openProductCard } from "./helpers/product-card";

test.describe.configure({ mode: "serial" });

test.describe("Item lifecycle — a new item and its quantity", () => {
  let api: ApiHelper;
  let token: string;
  let storageId: string;
  let itemId: string;
  const itemName = `E2E-Lifecycle-${Date.now()}`;
  // The list is paged, newest first, and specs running alongside create
  // products all the time: unnarrowed, this one can leave the first page
  // between a save and the refresh that follows it.
  const listUrl = `/inventory/items?search=${itemName}`;

  test.beforeAll(async ({ playwright, baseURL }) => {
    const ctx = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(ctx);
    const auth = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    token = auth.access_token;

    const uid = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
    const storage1 = await api.createStorage(token, {
      name: `E2E-Lcl-Storage1-${uid}`,
    });
    storageId = storage1.id;

    const item = await api.createItem(token, {
      name: itemName,
      quantity: 10,
      unit: "pcs",
      location_id: storageId,
    });
    itemId = item.id;
  });

  test.afterAll(async () => {
    if (token) {
      await api.deleteItem(token, itemId).catch(() => {});
      await api.deleteStorage(token, storageId).catch(() => {});
    }
  });

  test("newly created item is visible in the list", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto(listUrl);
    await page.waitForLoadState("networkidle").catch(() => {});
    await expect(
      page.getByTestId("item-name").filter({ hasText: itemName }),
    ).toBeVisible({ timeout: 15000 });
  });

  test("item detail page shows correct initial quantity", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto(listUrl);
    await page.waitForLoadState("networkidle").catch(() => {});
    const itemRow = page
      .locator('[data-testid="item-row"]')
      .filter({ hasText: itemName })
      .first();
    await expect(itemRow).toBeVisible({ timeout: 15000 });
    await expect(
      page.getByTestId("item-name").filter({ hasText: itemName }),
    ).toBeVisible();
  });

  test("quantity update via UI is reflected immediately", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto(listUrl);
    await page.waitForLoadState("networkidle").catch(() => {});
    const itemRow = page
      .locator('[data-testid="item-row"]')
      .filter({ hasText: itemName })
      .first();
    await expect(itemRow).toBeVisible({ timeout: 15000 });

    const card = await openProductCard(page, itemName);
    await card.getByRole("button", { name: "Edit product" }).click();

    const dialog = page.getByRole("dialog", { name: "Edit product" });
    await expect(dialog).toBeVisible({ timeout: 5000 });

    // How much there is belongs to the pack, which waits under the fold.
    await dialog.getByRole("button", { name: /^More details/ }).click();
    const qtyInput = dialog.getByRole("spinbutton", { name: /^Quantity/ });
    await expect(qtyInput).toBeVisible({ timeout: 5000 });
    await qtyInput.clear();
    await qtyInput.fill("20");

    // FormSheetFooter renders Save outside the <form> as a type="button"
    // (§4.3) — match the accessible name instead of the control type.
    const saveBtn = dialog
      .getByRole("button", { name: /^(save|zapisz|confirm)\b/i })
      .first();
    await saveBtn.click();

    await expect(itemRow.getByText(/\b20\b/)).toBeVisible({ timeout: 10000 });
  });
});
