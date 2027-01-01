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

  test("the product card shows the initial quantity", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto(listUrl);
    await page.waitForLoadState("networkidle").catch(() => {});
    const card = await openProductCard(page, itemName);
    await expect(card.getByTestId("product-total")).toHaveText(/^10\s*pcs/);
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

// A place's row carries less than the products list's, and the card has to
// count the same from either: the unit, its kind included, comes off the wire.
test.describe("A product opened from its place", () => {
  let api: ApiHelper;
  let token: string;
  const made: { items: string[]; storages: string[] } = {
    items: [],
    storages: [],
  };

  test.beforeAll(async ({ playwright, baseURL }) => {
    const ctx = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(ctx);
    token = (await api.login(ADMIN_EMAIL, ADMIN_PASSWORD)).access_token;
  });

  test.afterAll(async () => {
    for (const id of made.items) await api.deleteItem(token, id).catch(() => {});
    for (const id of made.storages)
      await api.deleteStorage(token, id).catch(() => {});
  });

  for (const [width, height, shape] of [
    [390, 844, "on a phone"],
    [1920, 1080, "docked on a wide screen"],
  ] as const) {
    test(`counts its packs and gives some out, ${shape}`, async ({
      page,
      authenticatedPage,
    }) => {
      void authenticatedPage;
      const uid = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
      const name = `E2E-Place-Butter-${uid}`;
      const storage = await api.createStorage(token, {
        name: `E2E-Place-Shelf-${uid}`,
      });
      made.storages.push(storage.id);
      const item = await api.createItem(token, {
        name,
        quantity: 12,
        location_id: storage.id,
      });
      made.items.push(item.id);

      await page.setViewportSize({ width, height });
      await page.goto(`/inventory/locations/${storage.id}`);
      await page.getByRole("link", { name, exact: true }).click();
      const card = page.getByRole("dialog", { name, exact: true }).or(
        page.getByRole("complementary", { name, exact: true }),
      );
      await expect(card.getByTestId("product-total")).toHaveText(/^12\s*pcs/);
      await expect(card.getByTestId("pack-row")).toHaveCount(1);

      await card.getByRole("button", { name: "Use", exact: true }).click();
      const dialog = page.getByRole("alertdialog", {
        name: "Remove from stock",
      });
      await dialog.getByLabel("Quantity to remove").fill("2");
      await dialog.getByRole("button", { name: /^Remove 2/ }).click();
      await expect(dialog).toBeHidden({ timeout: 10000 });

      // A sheet closes once stock has left; the docked card stays.
      if (width >= 1536) {
        await expect(card.getByTestId("product-total")).toHaveText(/^10\s*pcs/);
      } else {
        await page.getByRole("link", { name, exact: true }).click();
        await expect(card.getByTestId("product-total")).toHaveText(/^10\s*pcs/);
      }
    });
  }
});
