import { test, expect } from "./fixtures/auth";

/**
 * A phone header's create button either shows its words or, where they do not
 * fit beside the title, its icon alone, and holds that size. The app cuts every
 * transition to a hundredth of a millisecond under reduced motion, which is
 * where a measurement taken mid-change flips the button on every frame.
 */
test("the create button beside a title holds one size at every phone width", async ({
  page,
  authenticatedPage,
}) => {
  void authenticatedPage;
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/warehouse/templates");
  const button = page.getByRole("button", {
    name: "Add template",
    exact: true,
  });
  await expect(button).toBeVisible({ timeout: 15000 });
  await page.evaluate(() => document.fonts.ready);

  // Widening past the width where the words start to fit. A mid-change size is
  // off by as little as 2 px, so no step is wider than that.
  for (let width = 340; width <= 420; width += 2) {
    await page.setViewportSize({ width, height: 844 });
    const widths = await button.evaluate(
      (element) =>
        new Promise<number[]>((resolve) => {
          const seen: number[] = [];
          // The first frames belong to the resize itself.
          let skipped = 0;
          const frame = () => {
            if (skipped++ >= 5) {
              seen.push(element.getBoundingClientRect().width);
            }
            if (seen.length < 10) requestAnimationFrame(frame);
            else resolve([...new Set(seen.map(Math.round))]);
          };
          requestAnimationFrame(frame);
        }),
    );
    expect(widths, `button widths seen at ${width} px`).toHaveLength(1);
  }
});
