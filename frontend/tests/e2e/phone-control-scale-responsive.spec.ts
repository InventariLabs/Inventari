import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/auth";

/**
 * What a phone draws and what it lets a finger press are two sizes
 * (UI_GUIDELINES §2.2). Both are read from the rendered boxes: jsdom has no
 * layout.
 */
const PHONES = [390, 360, 320];

/**
 * Buttons a press just past their upper or lower edge does not reach.
 * A chip half under the arrow of its row is left out.
 */
const outOfReach = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("main .hit-y")].flatMap((el) => {
      const { left, width, top, bottom, height } = el.getBoundingClientRect();
      const x = left + width / 2;
      const shown =
        height > 0 &&
        el.contains(document.elementFromPoint(x, top + height / 2));
      if (!shown || getComputedStyle(el, "::after").display === "none")
        return [];
      return [top - 2, bottom + 2].every((y) =>
        el.contains(document.elementFromPoint(x, y)),
      )
        ? []
        : [
            el.getAttribute("aria-label") ||
              el.textContent?.trim() ||
              el.tagName,
          ];
    }),
  );

test.describe("The size of a control on a phone", () => {
  for (const width of PHONES) {
    test(`is the scale's, and a finger has room around it, at ${width}px`, async ({
      page,
      authenticatedPage,
    }) => {
      void authenticatedPage;
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/inventory/items");

      const search = page.getByTestId("list-search-input");
      await expect(search).toBeVisible({ timeout: 15000 });
      const height = (box: { height: number } | null) =>
        Math.round(box?.height ?? 0);
      const create = page
        .locator("[data-page-actions] a, [data-page-actions] button")
        .last();
      await expect
        .poll(async () => height(await search.boundingBox()))
        .toBe(36);
      await expect
        .poll(async () => height(await create.boundingBox()))
        .toBe(32);
      await expect.poll(() => outOfReach(page)).toEqual([]);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
      ).toBeLessThanOrEqual(0);
    });
  }

  test("is 40px in the footer of a sheet", async ({
    page,
    authenticatedPage,
  }) => {
    void authenticatedPage;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/partners");
    await page
      .locator("[data-page-actions] a, [data-page-actions] button")
      .last()
      .click();
    const footer = page.getByRole("dialog").locator(".bar-controls button");
    await expect(footer.first()).toBeVisible({ timeout: 15000 });
    await expect
      .poll(async () =>
        (await footer.all()).length
          ? Promise.all(
              (await footer.all()).map(async (button) =>
                Math.round((await button.boundingBox())?.height ?? 0),
              ),
            )
          : [],
      )
      .toEqual([40, 40]);
  });
});
