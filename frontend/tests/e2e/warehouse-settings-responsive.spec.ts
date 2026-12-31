import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures/auth";

/**
 * The rows of the warehouse settings on a narrow screen: JSDOM has no layout, so
 * only the rendered boxes can say that a figure fits its field and that a row's
 * bin stands at the end of the row. The rows are stubbed; nothing is written.
 */
const RATES = ["23.00", "100.00"];
const CARRIER = "Local courier";

async function openSection(page: Page, section: string, width = 390) {
  await page.setViewportSize({ width, height: 844 });
  await page.goto(`/warehouse/settings?section=${section}`);
}

/** The stored document profile, with these fields answered instead. */
async function stubProfile(page: Page, fields: Record<string, unknown>) {
  await page.route(/\/api\/v1\/warehouse\/profile$/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), ...fields },
    });
  });
}

/** How many pixels the field is short of showing its value whole. */
function missingRoom(field: Locator) {
  return field.evaluate((input: HTMLInputElement) => {
    const style = getComputedStyle(input);
    const pen = document.createElement("canvas").getContext("2d")!;
    pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const room =
      input.offsetWidth -
      [
        style.borderLeftWidth,
        style.borderRightWidth,
        style.paddingLeft,
        style.paddingRight,
      ].reduce((sum, side) => sum + parseFloat(side), 0);
    return Math.max(0, Math.ceil(pen.measureText(input.value).width - room));
  });
}

test.beforeEach(async ({ authenticatedPage }) => {
  void authenticatedPage;
});

test("a tax rate is shown whole, up to 100.00", async ({ page }) => {
  await page.route(/\/api\/v1\/warehouse\/tax-rates(\?|$)/, (route) =>
    route.fulfill({
      json: {
        items: RATES.map((rate, i) => ({
          id: `00000000-0000-0000-0000-00000000000${i}`,
          organization_id: "00000000-0000-0000-0000-000000000000",
          name: `Rate ${i}`,
          rate,
          is_default: false,
        })),
        total: RATES.length,
        skip: 0,
        limit: 100,
      },
    }),
  );
  // One rate for the whole document puts its own "Default tax rate" field on
  // the same screen, when value tracking is on.
  await stubProfile(page, {
    value_tracking_enabled: true,
    tax_handling: "SIMPLE_RATE",
    default_tax_rate: "23.00",
  });
  await openSection(page, "numbering");
  await expect(page.getByLabel("Default tax rate (%)")).toBeVisible({
    timeout: 15000,
  });

  const fields = page.getByRole("spinbutton", { name: "Rate", exact: true });
  await expect(fields).toHaveCount(RATES.length, { timeout: 15000 });
  await page.evaluate(() => document.fonts.ready);
  for (const [i, rate] of RATES.entries()) {
    await expect(fields.nth(i)).toHaveValue(rate);
    // Polled: the field eases into the room its unit takes.
    await expect
      .poll(() => missingRoom(fields.nth(i)), { message: `${rate} is cut` })
      .toBe(0);
  }
});

// 768 px leaves the card narrower than a phone held sideways: the app's and the
// settings' own menus stand beside it.
for (const width of [390, 768]) {
  test(`a carrier's bin ends its row at ${width} px`, async ({ page }) => {
    await stubProfile(page, {
      tracking_url_templates: {
        [CARRIER]: "https://courier.example/{tracking_number}",
      },
    });
    await openSection(page, "tracking", width);

    const carrier = page.getByLabel("Carrier", { exact: true });
    await expect(carrier).toHaveValue(CARRIER, { timeout: 15000 });
    const link = page.getByRole("textbox", { name: "Tracking link" });
    const bin = page.getByRole("button", {
      name: `Remove the link for ${CARRIER}`,
    });

    // Retried whole: the page may still settle between two boxes.
    await expect(async () => {
      const [name, url, icon] = await Promise.all(
        [carrier, link, bin].map(async (part) => (await part.boundingBox())!),
      );
      // Beside the carrier's field, not on a line of its own.
      expect(icon.x).toBeGreaterThanOrEqual(name.x + name.width);
      const middle = icon.y + icon.height / 2;
      expect(middle).toBeGreaterThan(name.y);
      expect(middle).toBeLessThan(name.y + name.height);
      // On the right edge of the row, which the link's field spans.
      expect(Math.abs(icon.x + icon.width - (url.x + url.width))).toBeLessThan(
        2,
      );
    }).toPass();
  });
}
