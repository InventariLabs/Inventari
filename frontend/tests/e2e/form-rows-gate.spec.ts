import { test, expect } from "./fixtures/base";
import {
  compareFormRows,
  formRowsOf,
  measureScreen,
  watchDialogs,
} from "./helpers/form-rows";

/**
 * The form row check itself, on pages written by hand: it must see a crooked
 * row at both widths, pass a level one, measure a dialog nobody asked it to,
 * and tell a new offender from a frozen one.
 *
 * Every page here is a second one, which the shared fixture neither watches
 * nor judges, so a deliberately crooked row never reaches the baseline.
 */

/**
 * A quantity beside a price that has a note taller than a field under it. By
 * their bottoms, the two boxes do not even overlap.
 */
const row = (align: "end" | "start") => `
  <div style="display: flex; gap: 8px; align-items: flex-${align}">
    <div style="width: 112px">
      <label for="quantity" style="display: block">Quantity</label>
      <input id="quantity" style="width: 112px; height: 40px" />
    </div>
    <div style="width: 112px">
      <label for="price" style="display: block">Price</label>
      <input id="price" aria-describedby="note" style="width: 112px; height: 40px" />
      <p id="note" style="height: 60px; margin: 0">Optional</p>
    </div>
  </div>`;

const BOTH_WIDTHS = [
  "1440 as-is: input quantity | input price",
  "390 as-is: input quantity | input price",
];

test.describe("the form row check", () => {
  test("sees a crooked row at both widths and passes a level one", async ({
    context,
  }) => {
    const crooked = await context.newPage();
    await crooked.setContent(row("end"));
    await measureScreen(crooked, "crooked");
    expect(formRowsOf(crooked)).toEqual({ "screen crooked": BOTH_WIDTHS });

    const level = await context.newPage();
    await level.setContent(row("start"));
    await measureScreen(level, "level");
    expect(formRowsOf(level)).toEqual({ "screen level": [] });
  });

  test("measures a dialog a test merely looks at, and puts the page back", async ({
    context,
  }, testInfo) => {
    const page = await context.newPage();
    await page.setViewportSize({ width: 800, height: 600 });
    await watchDialogs(page, testInfo);
    await page.setContent(
      `<div role="dialog" aria-label="Add the gate's stock">${row("end")}</div>`,
    );
    await expect(page.getByRole("dialog")).toBeVisible();

    expect(formRowsOf(page)).toEqual({
      "dialog Add the gate's stock": BOTH_WIDTHS,
    });
    expect(page.viewportSize()).toEqual({ width: 800, height: 600 });
  });

  test("measures a dialog that opens while the assertion waits, without its clock", async ({
    context,
  }, testInfo) => {
    const page = await context.newPage();
    await page.setContent(`
      <style>
        @keyframes slow { from { opacity: 0.99 } to { opacity: 1 } }
        [role="dialog"] { animation: slow 5s linear; }
      </style>
      <div id="root"><p>Loading…</p></div>
    `);
    await page.evaluate(() => {
      const i18n = {
        language: "en",
        async changeLanguage(next: string) {
          await new Promise((resolve) => setTimeout(resolve, 250));
          this.language = next;
        },
        async loadLanguages() {},
      };
      (window as { inventariI18n?: typeof i18n }).inventariI18n = i18n;
    });
    await watchDialogs(page, testInfo);
    // The dialog arrives only after the assertion has started, as the item
    // edit dialog does once its record has been fetched.
    const markup =
      '<div role="dialog" aria-label="Slow dialog" style="display:flex;gap:8px">' +
      '<input name="first" style="width:112px;height:40px" />' +
      '<input name="second" style="width:112px;height:40px" />' +
      "</div>";
    await page.evaluate((next: string) => {
      setTimeout(() => {
        const root = document.getElementById("root");
        if (root) root.innerHTML = next;
      }, 200);
    }, markup);

    // Measuring takes over two seconds; an assertion whose timer included it
    // would expire, while measuring after the assertion has seen the dialog
    // leaves the check its whole budget.
    await expect(page.getByRole("dialog")).toBeVisible({ timeout: 1500 });
    expect(Object.keys(formRowsOf(page))).toContain("dialog Slow dialog");
  });

  test("fails a new pair, keeps a frozen one and reports a paid one", async ({
    context,
  }) => {
    const page = await context.newPage();
    await page.setContent(row("end"));
    await measureScreen(page, "form");
    const [wide, narrow] = BOTH_WIDTHS;

    expect(
      compareFormRows(formRowsOf(page), {
        "screen form": [wide, "390 as-is: input a | input b"],
        // Not measured here, so nothing is known about it.
        "screen other": [wide],
      }),
    ).toEqual({
      fresh: [`screen form → ${narrow}`],
      paid: ["screen form → 390 as-is: input a | input b"],
    });
  });
});
