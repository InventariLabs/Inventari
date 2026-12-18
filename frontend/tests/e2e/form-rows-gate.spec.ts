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
