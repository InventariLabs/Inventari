import { test, expect } from "./fixtures/base";
import type { Page } from "@playwright/test";
import {
  measureLayout,
  NAME_ATTRIBUTE,
  nameElements,
} from "../../scripts/screen-layout.mjs";

/**
 * The screen layout check itself, on pages written by hand: it must go red on
 * a field shifted out of its row, a label on a second line and a control cut
 * at the edge of its box, and stay quiet on a layout that is meant to differ.
 */

interface Fault {
  kind: string;
  elements: string[];
}

const faultsOf = async (page: Page, body: string): Promise<Fault[]> => {
  await page.setContent(`<body style="margin: 0">${body}</body>`);
  await page.evaluate(nameElements, NAME_ATTRIBUTE);
  return page.evaluate(measureLayout, NAME_ATTRIBUTE);
};

const FRAME =
  "border: 1px solid #888; background: #fff; box-sizing: border-box;";
const field = (name: string, extra = "") =>
  `<input name="${name}" style="${FRAME} width: 120px; height: 40px; ${extra}" />`;
const row = (...items: string[]) =>
  `<div style="display: flex; gap: 8px; align-items: flex-start">${items.join("")}</div>`;

test.describe("the screen layout check", () => {
  test("fails a field shifted out of its row, and passes a level one", async ({
    page,
  }) => {
    const shifted = await faultsOf(
      page,
      row(field("quantity"), field("price", "margin-top: 12px")),
    );
    expect(shifted).toEqual([
      expect.objectContaining({
        kind: "row",
        elements: ['input "quantity"', 'input "price"'],
      }),
    ]);

    expect(
      await faultsOf(page, row(field("quantity"), field("price"))),
    ).toEqual([]);
  });

  test("fails a button of another height in the row of a field", async ({
    page,
  }) => {
    const button = `<button style="${FRAME} height: 32px">Save</button>`;
    const faults = await faultsOf(page, row(field("search"), button));
    expect(faults.map((fault) => fault.kind)).toEqual(["row"]);
  });

  test("fails a label on a second line", async ({ page }) => {
    const button = (label: string) =>
      `<button style="${FRAME} width: 90px; padding: 4px">${label}</button>`;
    const wrapped = await faultsOf(page, button("Save the whole order"));
    expect(wrapped).toEqual([
      expect.objectContaining({
        kind: "wrapped",
        elements: ['button "Save the whole order"'],
      }),
    ]);
    expect(await faultsOf(page, button("Save"))).toEqual([]);
  });

  test("fails a text-style button label on a second line", async ({ page }) => {
    const ghost = (label: string) =>
      `<button style="width: 90px; padding: 4px; border: 0; background: transparent">${label}</button>`;
    const wrapped = await faultsOf(page, ghost("Add a position"));
    expect(wrapped).toEqual([
      expect.objectContaining({
        kind: "wrapped",
        elements: ['button "Add a position"'],
      }),
    ]);
    expect(await faultsOf(page, ghost("Clear"))).toEqual([]);
  });

  test("fails a badge label on a second line", async ({ page }) => {
    const badge = `<span data-slot="badge" style="display: inline-block; width: 60px">Waiting for approval</span>`;
    const faults = await faultsOf(page, badge);
    expect(faults).toEqual([expect.objectContaining({ kind: "wrapped" })]);
  });

  test("fails a control cut at the edge of its container", async ({ page }) => {
    const box = (overflow: string) =>
      `<div class="${overflow}" style="width: 100px; ${overflow.includes("auto") ? "overflow-x: auto" : "overflow: hidden"}">${field("code", "width: 200px")}</div>`;
    const cut = await faultsOf(page, box("plain"));
    expect(cut.map((fault) => fault.kind)).toEqual(["clipped"]);
    // A row that scrolls sideways on purpose cuts nothing.
    expect(await faultsOf(page, box("overflow-x-auto"))).toEqual([]);
  });

  test("fails a control pushed past the edge of the screen", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const label = (text: string) =>
      `<button style="${FRAME} flex: 0 0 160px; height: 32px">${text}</button>`;
    const overflowing = `<div style="display: flex; width: 308px; gap: 8px">${label("Consolidate")}${label("Scan")}${label("Add line")}</div>`;
    const faults = await faultsOf(page, overflowing);
    expect(faults).toEqual([
      expect.objectContaining({
        kind: "clipped",
        elements: ['button "Add line"'],
        detail: expect.stringContaining("past the edge of the screen"),
      }),
    ]);
  });

  test("measures the open dialog and not the page behind it", async ({
    page,
  }) => {
    const faults = await faultsOf(
      page,
      `<div role="dialog" aria-label="Add stock">${row(field("lot"), field("expiry", "margin-top: 12px"))}</div>` +
        row(field("behind"), field("behind-too", "margin-top: 30px")),
    );
    expect(faults.map((fault) => fault.elements)).toEqual([
      ['input "lot"', 'input "expiry"'],
    ]);
  });

  test("stays quiet where the layout is meant to differ", async ({ page }) => {
    const card = (top: number) =>
      `<div style="${FRAME} width: 200px; padding: 8px"><button style="${FRAME} height: 32px; margin-top: ${top}px">Open</button></div>`;
    const ghost = `<button style="height: 24px; margin-top: 10px; border: 0; background: none">Clear</button>`;
    const tile = `<button style="${FRAME} width: 120px; height: 120px">Receive goods</button>`;
    const area = `<textarea style="${FRAME} width: 120px; height: 90px"></textarea>`;
    expect(
      await faultsOf(
        page,
        row(card(0), card(20)) +
          row(field("note"), ghost) +
          row(field("name"), tile) +
          row(field("title"), area),
      ),
    ).toEqual([]);
  });
});
