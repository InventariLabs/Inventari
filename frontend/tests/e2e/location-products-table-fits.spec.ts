import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

/**
 * A location's product table measured beside the location tree.
 *
 * The table scrolls sideways, so columns too wide for the card hide the row's
 * last action with nothing on screen to say so, and jsdom has no layout to
 * show it. The category and the shelf are long here on purpose: they are what
 * the table has to make room for.
 */
// The tree stands beside the table at every one of these widths, from the
// tablet where the card is narrowest to the desktop where the tree takes more.
for (const width of [768, 900, 1024, 1280, 1440]) {
  test(`${width}px: a location's products keep their actions in view`, async ({
    page,
    request,
    authenticatedPage,
  }, testInfo) => {
    void authenticatedPage;
    const suffix = `${Date.now()}-w${testInfo.workerIndex}-${width}`;
    const api = new ApiHelper(request);
    const token = (await api.login(ADMIN_EMAIL, ADMIN_PASSWORD)).access_token;
    let storageId = "";
    let categoryId = "";
    let itemId = "";
    try {
      storageId = (
        await api.createStorage(token, { name: `E2E-Table fits ${suffix}` })
      ).id;
      categoryId = (
        await api.createCategory(token, {
          name: `E2E-Frozen ready meals and desserts ${suffix}`,
        })
      ).id;
      itemId = (
        await api.createItem(token, {
          name: `E2E-Potato and Cheese Dumplings ${suffix}`,
          quantity: 3,
          location_id: storageId,
          category_id: categoryId,
          shelf_location: "Drawer 2",
          expiry_date: "2099-12-31",
        })
      ).id;

      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/inventory/locations/${storageId}`);
      await page.getByRole("tab", { name: "Products" }).click();
      const row = page.getByRole("row").filter({ hasText: suffix });
      await expect(row).toContainText("Drawer 2", { timeout: 15000 });
      await expect(page.getByRole("tree", { name: "Locations" })).toBeVisible();

      const room = await page.getByRole("table").evaluate((table) => ({
        table: table.scrollWidth,
        card: table.parentElement!.clientWidth,
      }));
      expect(room.table).toBeLessThanOrEqual(room.card);
      // Folded under the name or in columns of their own, never gone.
      await expect(row).toContainText("2099");
      // Down the page only: the table has no sideways scroll left to take.
      const remove = row.getByRole("button", { name: "Delete" });
      await remove.scrollIntoViewIfNeeded();
      await expect(remove).toBeInViewport({ ratio: 1 });
    } finally {
      if (itemId) await api.deleteItem(token, itemId);
      // A place that took stock keeps its history and may refuse to go; the
      // E2E- prefix hands it to the suite's sweep.
      if (storageId) await api.deleteStorage(token, storageId).catch(() => {});
      if (categoryId)
        await api.deleteCategory(token, categoryId).catch(() => {});
    }
  });
}
