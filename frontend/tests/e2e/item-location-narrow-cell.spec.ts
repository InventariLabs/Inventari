import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

/**
 * The product list's location cell measured at a real viewport.
 *
 * jsdom has no layout, so the unit test can only pin the classes that keep
 * the leaf of a path uncut. Here the path is longer than the cell on purpose:
 * the road to the leaf must be the part that gives, from its middle, inside
 * the two lines the cell allows. The leaf, the site and the place that holds
 * the leaf stay, because records of one product on different shelves differ
 * in them.
 */
// The E2E- prefix on every row the spec makes: a place that took stock refuses
// deletion, and the prefix is what the suite's own sweep finds them by.
const LEAF = "E2E-Shelf A - Bottom Row Seven";
const HOLDER = "E2E-Bay 7";

// The table shows from `lg` (1024 px); below it the list is a stack of cards.
for (const width of [1024, 1280, 1440]) {
  test(`${width}px: a long location path loses its middle, not its ends`, async ({
    page,
    request,
    authenticatedPage,
  }, testInfo) => {
    void authenticatedPage;
    const suffix = `${Date.now()}-w${testInfo.workerIndex}-${width}`;
    const api = new ApiHelper(request);
    const token = (await api.login(ADMIN_EMAIL, ADMIN_PASSWORD)).access_token;
    const ids: string[] = [];
    let itemId = "";
    try {
      // Short, so that the road can shorten to its two ends even at 1024 px.
      const siteName = `E2E-${Date.now().toString(36)}${testInfo.workerIndex}`;
      let parentId: string | null = null;
      for (const name of [
        siteName,
        "E2E-Ambient Dry Goods Overflow Zone",
        "E2E-Seasonal Stock Aisle Behind The Cold Room",
        HOLDER,
        LEAF,
      ]) {
        const place: { id: string } = await api.createStorage(token, {
          name,
          parent_id: parentId,
        });
        ids.push(place.id);
        parentId = place.id;
      }
      const itemName = `E2E-Narrow cell product ${suffix}`;
      itemId = (
        await api.createItem(token, {
          name: itemName,
          quantity: 3,
          location_id: parentId,
        })
      ).id;

      await page.setViewportSize({ width, height: 900 });
      await page.goto("/inventory/items");
      const row = page.getByTestId("item-row").filter({ hasText: itemName });
      await expect(row).toBeVisible({ timeout: 15000 });

      const leaf = row.getByText(LEAF);
      const parents = row.getByTestId("item-location-parents");
      await expect(leaf).toBeVisible();
      // Asserted, not waited out: a cell without its road line fails here at
      // once instead of as the test timeout `evaluate` waits for.
      await expect(parents).toBeVisible();

      // Not a vacuous cell: the road is longer than the room it was given,
      // so levels leave its middle and what is left fits the two lines.
      await expect(parents).toContainText(`${siteName} › … ›`);
      await expect(parents).toContainText(`› ${HOLDER}`);
      const road = await parents.evaluate((el) => ({
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        height: el.getBoundingClientRect().height,
        lineHeight: parseFloat(getComputedStyle(el).lineHeight || "16"),
      }));
      expect(road.scrollHeight).toBeLessThanOrEqual(road.clientHeight + 1);
      expect(road.height).toBeLessThanOrEqual(road.lineHeight * 2.1);

      // The leaf is laid out in full: no clipped text, and it stays inside
      // the link that carries it.
      const clip = await leaf.evaluate((el) => ({
        scroll: el.scrollWidth,
        client: el.clientWidth,
      }));
      expect(clip.scroll).toBeLessThanOrEqual(clip.client);
      const link = row.getByRole("link", { name: new RegExp(LEAF) });
      const linkBox = (await link.boundingBox())!;
      const leafBox = (await leaf.boundingBox())!;
      expect(leafBox.x).toBeGreaterThanOrEqual(linkBox.x - 1);
      expect(leafBox.x + leafBox.width).toBeLessThanOrEqual(
        linkBox.x + linkBox.width + 1,
      );
    } finally {
      if (itemId) await api.deleteItem(token, itemId);
      // A place that took stock keeps its movement history and refuses to go,
      // so every green run leaves these places; the E2E- prefix hands them to
      // the suite's sweep, and the per-run suffix keeps them from colliding.
      for (const id of ids.reverse())
        await api.deleteStorage(token, id).catch(() => {});
    }
  });
}
