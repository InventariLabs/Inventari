import { test, expect } from "./fixtures/auth";

/**
 * Touch targets on the settings and app-store screens, measured at 390 px.
 *
 * WCAG 2.2 SC 2.5.8 asks every pointer target for 24x24 CSS px. JSDOM has no
 * layout, so a class assertion passes on a link that is still 15px tall; this
 * reads the rendered boxes. The shell (header, bottom bar) is out of scope --
 * it has its own measurements -- but everything inside `main` is measured,
 * the app store's filters among it. The page's primary actions are held
 * to the 44px the rest of the phone UI keeps.
 *
 * The file name keeps the word "responsive": the `mobile` project selects its
 * specs by that pattern (see playwright.config.ts).
 */
const FLOOR = 24;
const PRIMARY = 44;

/**
 * What must be on screen before the boxes are read: both screens fill in
 * after their queries answer, and a read taken on the skeleton measures
 * nothing. Each entry of `ready` is waited for on its own, so a screen whose
 * links arrive before its switches (or the reverse) is not read half-drawn.
 * `primary` names the controls that carry the 44px floor, in both dimensions.
 */
const SCREENS = [
  {
    name: "Settings",
    path: "/settings",
    ready: [
      "main a[href^='/settings/']",
      "main input[type=checkbox], main [role=switch]",
    ],
    primary: "",
  },
  {
    name: "App store",
    path: "/apps",
    ready: ["main [data-testid='list-filters']", "main li h3 button"],
    primary: "main button",
  },
] as const;

for (const screen of SCREENS) {
  test.describe(`${screen.name} — touch targets`, () => {
    test.beforeEach(async ({ authenticatedPage }) => {
      void authenticatedPage;
    });

    test(`every control on ${screen.path} is at least ${FLOOR}x${FLOOR} at 390px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(screen.path);
      await expect(page.locator("main h1, main h2").first()).toBeVisible({
        timeout: 15000,
      });
      for (const selector of screen.ready) {
        await expect(
          page.locator(selector).filter({ visible: true }).first(),
        ).toBeVisible({ timeout: 15000 });
      }

      // A module's switch is in its opened row.
      if (screen.path === "/apps")
        await page.locator("main li h3 button").first().click();

      // Measure at rest. A box read while an animation or a transition is
      // still running is caught mid-way: the settings checkbox is 24px by CSS
      // and carries `transition-all`, and a frame of its size change reads
      // 23.88px, which Math.round prints as "24x24" and the floor rejects.
      // Finite animations must end first; the infinite ones (spinners,
      // skeleton pulses) never do and are skipped.
      await page.waitForFunction(
        () =>
          document
            .getAnimations()
            .every(
              (a) =>
                a.playState !== "running" ||
                a.effect?.getComputedTiming().endTime === Infinity,
            ),
        undefined,
        { timeout: 5000 },
      );

      const small = await page.evaluate(
        ({ floor, primarySelector, primary }) => {
          const selector =
            "a[href], button, input, select, textarea, [role=tab], [role=switch], [role=checkbox], [role=button]";
          const found: string[] = [];
          for (const el of Array.from(document.querySelectorAll(selector))) {
            const style = getComputedStyle(el);
            if (style.visibility === "hidden" || style.display === "none")
              continue;
            // The skip link is 1x1 until it takes focus, by design.
            if (el.closest(".sr-only") || el.classList.contains("sr-only"))
              continue;
            // The shell has its own measurements; the page's own navigation, a
            // filter's tabs among it, lives inside `main` and is measured here.
            if (!el.closest("main")) continue;
            // The name of a list's row takes a press anywhere on the row.
            const target = el.closest("li h3") ? el.closest("li")! : el;
            const box = target.getBoundingClientRect();
            if (!box.width || !box.height) continue;
            // A primary action keeps its floor in both dimensions: held to 44
            // tall and only 24 wide, a 30 px wide button passed.
            const needs =
              primarySelector && el.matches(primarySelector) ? primary : floor;
            // Rounded as the report prints it: a layout box of 23.88 px is a
            // 24 px control by its CSS, and "24x24" must never be the reason
            // a check fails.
            if (
              Math.round(box.width) < needs ||
              Math.round(box.height) < needs
            ) {
              const name = (
                el.getAttribute("aria-label") ||
                el.textContent ||
                el.tagName
              )
                .trim()
                .slice(0, 40);
              found.push(
                `${el.tagName.toLowerCase()} "${name}" ${Math.round(box.width)}x${Math.round(box.height)}`,
              );
            }
          }
          return found;
        },
        { floor: FLOOR, primarySelector: screen.primary, primary: PRIMARY },
      );

      expect(small).toEqual([]);
    });
  });
}
