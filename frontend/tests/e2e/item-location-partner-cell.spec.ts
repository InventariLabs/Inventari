import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

/**
 * A partner's place in the product list, measured at a real viewport.
 *
 * The place's label appends the partner's whole name ("Stoisko · u partnera
 * …"), and QA saw a record at a long-named partner wrap its place to four
 * lines plus the road at 1920 px, seven at 1440 px. The cell limits the leaf
 * and the road to two lines each and keeps the whole path in the link's
 * tooltip.
 */
const PARTNER =
  "E2E-Hurtownia Zdrowej Żywności i Napojów Naturalnych Sp. z o.o. Oddział Białystok";

for (const width of [1920, 1440]) {
  test(`${width}px: a long partner name cannot stack the place cell`, async ({
    page,
    request,
    authenticatedPage,
  }, testInfo) => {
    void authenticatedPage;
    const suffix = `${Date.now()}-w${testInfo.workerIndex}-${width}`;
    const api = new ApiHelper(request);
    const token = (await api.login(ADMIN_EMAIL, ADMIN_PASSWORD)).access_token;
    const locationIds: string[] = [];
    let partnerId = "";
    let itemId = "";
    try {
      const partner = await api.createPartner(token, {
        name: `${PARTNER} ${suffix}`,
        type: "supplier",
      });
      partnerId = partner.id;
      const site = await api.createStorage(token, {
        name: `E2E-Partner-Cell-Site-${suffix}`,
      });
      locationIds.push(site.id);
      const stall = await api.createStorage(token, {
        name: "E2E-Partner-Cell-Stall",
        parent_id: site.id,
        partner_id: partner.id,
      });
      locationIds.push(stall.id);
      const itemName = `E2E-Partner-Cell-Product-${suffix}`;
      itemId = (
        await api.createItem(token, {
          name: itemName,
          quantity: 3,
          location_id: stall.id,
        })
      ).id;

      await page.setViewportSize({ width, height: 900 });
      await page.goto("/inventory/items");
      const row = page.getByTestId("item-row").filter({ hasText: itemName });
      await expect(row).toBeVisible({ timeout: 15000 });

      const link = row.getByRole("link", { name: /E2E-Partner-Cell-Stall/ });
      await expect(link).toHaveAttribute("title", /E2E-Hurtownia/);
      const leaf = link.getByText(/E2E-Partner-Cell-Stall/);

      // The clamp is doing work here: the partner's name is longer than the
      // two lines the leaf is allowed.
      const leafMetrics = await leaf.evaluate((el) => {
        const style = getComputedStyle(el);
        return {
          clamp: style.webkitLineClamp,
          overflow: style.overflow,
          lines:
            el.getBoundingClientRect().height /
            parseFloat(style.lineHeight || "20"),
          clipped: el.scrollHeight > el.clientHeight + 1,
        };
      });
      expect(leafMetrics.clamp).toBe("2");
      expect(leafMetrics.overflow).toBe("hidden");
      expect(leafMetrics.lines).toBeLessThanOrEqual(2.1);
      expect(leafMetrics.clipped).toBe(true);

      // Leaf plus the road to it, and no more: the leaf keeps two lines and
      // the road two, so the row holds at most four of the link's lines.
      const cellMetrics = await link.evaluate((el) => {
        const cell = el.closest("td")!;
        const style = getComputedStyle(cell);
        return {
          height: cell.getBoundingClientRect().height,
          padding:
            parseFloat(style.paddingTop) + parseFloat(style.paddingBottom),
          lineHeight: parseFloat(getComputedStyle(el).lineHeight || "20"),
        };
      });
      expect(
        (cellMetrics.height - cellMetrics.padding) / cellMetrics.lineHeight,
      ).toBeLessThanOrEqual(4.1);
    } finally {
      if (itemId) await api.deleteItem(token, itemId);
      for (const id of locationIds.reverse())
        await api.deleteStorage(token, id).catch(() => {});
      if (partnerId) await api.deletePartner(token, partnerId).catch(() => {});
    }
  });
}
