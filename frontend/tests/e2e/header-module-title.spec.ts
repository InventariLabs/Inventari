import { test, expect } from "./fixtures/auth";

/**
 * The module switcher sits in the phone header beside the search, the
 * notification and the account buttons, and takes the room they leave.
 *
 * German is the tight case: "Geräteverfolgung" is one word, so it has no
 * space to wrap at. The name breaks inside the word and stops at two lines,
 * which keeps the trigger inside the 56 px bar and clear of the search
 * button.
 */
test.describe("the header's module name stays in its own box", () => {
  for (const width of [360, 320]) {
    test(`${width}px: the German equipment title clears the search button`, async ({
      page,
      authenticatedPage,
    }) => {
      void authenticatedPage;
      // The account reads English; the German catalogs give the longest
      // module names, and the route override leaves the account's own
      // preference untouched.
      await page.route("**/api/v1/auth/me", async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          response,
          json: { ...(await response.json()), preferred_language: "de" },
        });
      });

      await page.setViewportSize({ width, height: 800 });
      await page.goto("/equipment/assets");
      await expect(page).toHaveTitle(/Geräte/);

      const header = page.locator("header").first();
      const switcher = header.locator("[data-module-switcher] button");
      await expect(switcher).toBeVisible({ timeout: 15000 });
      const search = header.locator("button[aria-keyshortcuts]:visible");

      const switchBox = (await switcher.boundingBox())!;
      const searchBox = (await search.boundingBox())!;
      expect(switchBox.x + switchBox.width).toBeLessThanOrEqual(
        searchBox.x + 0.5,
      );

      const name = switcher.locator("span").first();
      const nameBox = (await name.boundingBox())!;
      const headerBox = (await header.boundingBox())!;
      expect(nameBox.y).toBeGreaterThanOrEqual(headerBox.y - 0.5);
      expect(nameBox.y + nameBox.height).toBeLessThanOrEqual(
        headerBox.y + headerBox.height + 0.5,
      );
      // It wraps instead of staying on one line that reaches into the actions.
      expect(nameBox.height).toBeGreaterThan(20);
      if (width === 360) {
        // Two lines hold the whole German title at this width; only a
        // narrower phone clamps it.
        expect(
          await name.evaluate((el) => el.scrollHeight <= el.clientHeight),
        ).toBe(true);
      }

      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      ).toBe(true);
    });
  }
});
