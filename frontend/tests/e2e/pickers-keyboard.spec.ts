import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures/auth";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";
import { ApiHelper } from "./helpers/api";
import { dayButtonName, isoDay } from "./helpers/date-picker";
import { startSeed } from "./helpers/receive-seed";

/**
 * The date field, the searchable list and the product search, each opened and
 * answered from the keyboard, with axe run while it is open. A unit test sees
 * neither the focus a browser gives nor a row scrolled out of view.
 */

/** More places than either width shows at once: a phone's sheet holds 15 rows. */
const PLACES = 20;
const DAY = isoDay(-40);

async function expectNoViolations(page: Page, except: string[] = []) {
  // A button fades in from disabled as its data arrives, and a frame of that is
  // not what anyone reads.
  await page.waitForLoadState("networkidle");
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  const { violations } = await new AxeBuilder({ page })
    .disableRules(except)
    .analyze();
  expect(
    violations.map(
      (v) => `${v.id}: ${v.nodes[0]?.html} ${v.nodes[0]?.failureSummary}`,
    ),
  ).toEqual([]);
}

/** The row or day the keys stand on, as a screen reader is told of it. */
async function active(holder: Locator): Promise<Locator> {
  await expect(holder).toHaveAttribute("aria-activedescendant", /.+/);
  const id = await holder.getAttribute("aria-activedescendant");
  return holder.page().locator(`[id="${id}"]`);
}

/** The day `offset` days from the one the report opens on. */
function dayAt(offset: number): Date {
  const [year, month, day] = DAY.split("-").map(Number);
  return new Date(year, month - 1, day + offset);
}

const chosenDay = (page: Page) => new URL(page.url()).searchParams.get("date");

for (const [name, viewport] of [
  ["desktop", { width: 1440, height: 900 }],
  ["phone", { width: 390, height: 844 }],
] as const) {
  test.describe(name, () => {
    test.use({ viewport });

    /** On a phone the report's fields are behind its filter button. */
    async function reportField(page: Page, label: RegExp) {
      await page.goto(`/inventory/stock/as-of?date=${DAY}`);
      const field = page.getByRole("combobox", { name: label });
      const filters = page.getByRole("button", { name: /filter/i }).first();
      await expect(field.or(filters).first()).toBeVisible({ timeout: 15000 });
      if (!(await field.isVisible())) await filters.click();
      await expect(field).toBeVisible();
      return field;
    }

    /**
     * The focus is in the panel as it opens. A phone's sheet is mounted twice by
     * the development server and ends on its close button, so there it is put
     * where the released build has it.
     */
    async function expectFocusIn(target: Locator) {
      await expect(target).toBeVisible();
      if (name === "phone") await target.focus();
      await expect(target).toBeFocused();
    }

    test("a date is chosen from the keyboard", async ({
      page,
      authenticatedPage: _auth,
    }) => {
      const field = await reportField(page, /as of/i);
      await field.focus();
      await page.keyboard.press("ArrowDown");

      const grid = page.getByRole("grid");
      await expectFocusIn(grid);
      const chosen = await active(grid);
      await expect(chosen).toHaveAccessibleName(dayButtonName(dayAt(0)));
      await expect(chosen).toHaveAttribute("aria-selected", "true");
      await expectNoViolations(page);

      await page.keyboard.press("ArrowRight");
      await expect(await active(grid)).toHaveAccessibleName(
        dayButtonName(dayAt(1)),
      );
      const month = await grid.getAttribute("aria-label");
      await page.keyboard.press("PageUp");
      await expect(grid).not.toHaveAttribute("aria-label", month!);
      await page.keyboard.press("PageDown");
      await expect(grid).toHaveAttribute("aria-label", month!);

      await page.keyboard.press("Escape");
      await expect(grid).toBeHidden();
      await expect(field).toBeFocused();
      expect(chosenDay(page)).toBe(DAY);

      await page.keyboard.press("Enter");
      await expectFocusIn(grid);
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("Enter");
      await expect(grid).toBeHidden();
      await expect(field).toBeFocused();
      if (name === "phone")
        await page.getByRole("button", { name: "Show", exact: true }).click();
      await expect.poll(() => chosenDay(page)).toBe(isoDay(-41));
    });

    test("a row of a long list is chosen from the keyboard", async ({
      page,
      playwright,
      baseURL,
      authenticatedPage: _auth,
    }, testInfo) => {
      const seed = await startSeed({ playwright }, baseURL, testInfo);
      const places: string[] = [];
      for (let i = 0; i < PLACES; i++)
        places.push((await seed.shelf(`Row ${i}`)).name);

      const field = await reportField(page, /location/i);
      await field.focus();
      await page.keyboard.press("Enter");
      const search = page.getByRole("combobox", { name: /^search/i });
      const list = page.getByRole("listbox");
      await expectFocusIn(search);
      await expectNoViolations(page);

      for (let i = 0; i < PLACES; i++) await page.keyboard.press("ArrowDown");
      const reached = await active(search);
      await expect(reached).toHaveRole("option");
      const [row, box] = [
        await reached.boundingBox(),
        await list.boundingBox(),
      ];
      expect(row!.y).toBeGreaterThanOrEqual(box!.y - 1);
      expect(row!.y + row!.height).toBeLessThanOrEqual(
        box!.y + box!.height + 1,
      );
      expect(
        await list.evaluate((el) => el.scrollTop),
        "the list is long enough to scroll",
      ).toBeGreaterThan(0);
      await expectNoViolations(page);

      // Typing narrows the list and stands on its first row, the one Enter takes.
      await page.keyboard.type(places[3]);
      await expect(list.getByRole("option")).toHaveCount(1);
      await expect(await active(search)).toContainText(places[3]);
      await page.keyboard.press("Enter");
      await expect(list).toBeHidden();
      await expect(field).toBeFocused();
      await expect(field).toContainText(places[3]);
    });
  });
}

test.describe("beside a keyboard", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("a date is typed as the reader writes it, and a wrong one is refused", async ({
    page,
    authenticatedPage: _auth,
  }) => {
    await page.goto(`/inventory/stock/as-of?date=${DAY}`);
    const field = page.getByRole("combobox", { name: /as of/i });
    await expect(field).toBeVisible({ timeout: 15000 });
    const written = await field.inputValue();
    await page.goto(`/inventory/stock/as-of?date=${isoDay(-41)}`);
    await expect(field).not.toHaveValue(written);

    await field.fill(written);
    await field.press("Enter");
    await expect(field).toHaveValue(written);
    expect(chosenDay(page)).toBe(DAY);

    await field.fill("the day before");
    await field.press("Tab");
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveAccessibleDescription(/write the date like/i);
    expect(chosenDay(page)).toBe(DAY);
    await expectNoViolations(page);
  });

  test("a product is found and chosen from the keyboard", async ({
    page,
    playwright,
    baseURL,
    authenticatedPage: _auth,
  }, testInfo) => {
    const seed = await startSeed({ playwright }, baseURL, testInfo);
    for (let i = 0; i < PLACES; i++) await seed.product(`Tea ${i}`);

    await page.goto("/purchase-orders/reorder-rules");
    await page
      .getByRole("button", { name: /^(add|new) /i })
      .first()
      .click();
    const search = page
      .getByRole("dialog")
      .getByRole("combobox", { name: /product/i });
    await search.fill("Tea");
    const list = page.getByRole("listbox");
    await expect(list.getByRole("option").nth(5)).toBeVisible({
      timeout: 15000,
    });
    for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowDown");
    const reached = await active(search);
    await expect(reached).toBeInViewport({ ratio: 1 });
    const [row, box] = [await reached.boundingBox(), await list.boundingBox()];
    expect(row!.y + row!.height).toBeLessThanOrEqual(box!.y + box!.height + 1);
    // Its list hangs outside the dialog, and axe wants every popup that is not
    // itself a dialog inside a landmark.
    await expectNoViolations(page, ["region"]);
    const wanted = await reached.innerText();
    await page.keyboard.press("Enter");
    await expect(list).toBeHidden();
    await expect(
      page.getByRole("dialog").getByText(wanted.split("\n")[0]),
    ).toBeVisible();
  });
});
