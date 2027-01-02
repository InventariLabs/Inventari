import { test, expect } from "./fixtures/base";
import type { Page } from "@playwright/test";
import {
  measureLayout,
  NAME_ATTRIBUTE,
  nameElements,
} from "../../scripts/screen-layout.mjs";
import { measureContrast } from "../../scripts/screen-contrast.mjs";

/**
 * The screen layout check itself, on pages written by hand: it must go red on
 * a field shifted out of its row, a label on a second line, a control or a
 * text cut at the edge of its box, a phone header whose actions wrap, and a
 * phone field an iPhone zooms on, and stay quiet on a layout that is meant to
 * differ. Its contrast rule must go red on a faint text, and on one it cannot
 * judge.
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

  test("lets a record's name wrap in its row, and no other label there", async ({
    page,
  }) => {
    const button = (label: string) =>
      `<button style="width: 120px; padding: 0; border: 0; text-align: left">${label}</button>`;
    const name = `<h3>${button('<span class="row-name">Cold store north, rack 4</span>')}</h3>`;
    expect(await faultsOf(page, name)).toEqual([]);

    const badge = `<span data-slot="badge" style="display: inline-block; width: 60px">Waiting for approval</span>`;
    const inRow = await faultsOf(
      page,
      name + badge + button("Copy the record's identifier"),
    );
    expect(inRow.map((fault) => [fault.kind, fault.elements[0]])).toEqual([
      ["wrapped", 'span "Waiting for approval"'],
      ["wrapped", `button "Copy the record's identifier"`],
    ]);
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

  test("holds a fixed dialog only to the container that cuts it", async ({
    page,
  }) => {
    const card = (style: string, dialog = "") =>
      `<div style="overflow: hidden; width: 200px; height: 30px; ${style}"><div style="position: fixed; top: 0; left: 100px; ${dialog}">${field("place")}<p style="margin: 0">Fill in the place</p></div></div>`;
    expect(await faultsOf(page, card(""))).toEqual([]);

    const clipped = expect.objectContaining({
      kind: "clipped",
      elements: ['input "place"'],
    });
    expect(await faultsOf(page, card("transform: scale(1)"))).toContainEqual(
      clipped,
    );
    expect(
      await faultsOf(page, card("", "overflow: hidden; width: 90px")),
    ).toContainEqual(clipped);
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

  test("fails a name that leaves its box, and passes one that breaks or ends in an ellipsis", async ({
    page,
  }) => {
    const name = (style: string) =>
      `<div style="width: 100px; ${style}">Gemeinschaftsverpflegung</div>`;
    const running = await faultsOf(page, name(""));
    expect(running).toEqual([
      expect.objectContaining({
        kind: "text",
        elements: ['div "Gemeinschaftsverpflegung"'],
      }),
    ]);
    const cut = await faultsOf(page, name("overflow: hidden"));
    expect(cut.map((fault) => fault.kind)).toEqual(["text"]);

    expect(await faultsOf(page, name("overflow-wrap: anywhere"))).toEqual([]);
    expect(
      await faultsOf(
        page,
        name("overflow: hidden; text-overflow: ellipsis; white-space: nowrap"),
      ),
    ).toEqual([]);
  });

  test("fails a name squeezed into a column a few letters wide", async ({
    page,
  }) => {
    const name = (width: number) =>
      `<h3 style="width: ${width}px; font-size: 16px; line-height: 20px; overflow-wrap: anywhere">Roggenvollkornmehl aus kontrolliertem Landbau</h3>`;
    expect(await faultsOf(page, name(42))).toEqual([
      expect.objectContaining({
        kind: "text",
        detail: expect.stringContaining("squeezed into"),
      }),
    ]);
    expect(await faultsOf(page, name(160))).toEqual([]);
  });

  test("fails a name its neighbour leaves no room for", async ({ page }) => {
    const pair = (wrap: string) =>
      `<div style="display: flex; flex-wrap: ${wrap}; width: 160px">
        <p style="margin: 0; min-width: 0; overflow: hidden; overflow-wrap: anywhere">Roggenvollkornmehl</p>
        <span style="flex: 0 0 160px">Oberhauser Mühlen</span></div>`;
    expect(await faultsOf(page, pair("nowrap"))).toEqual([
      expect.objectContaining({
        kind: "text",
        elements: ['p "Roggenvollkornmehl"'],
      }),
    ]);
    expect(await faultsOf(page, pair("wrap"))).toEqual([]);
  });

  test("fails a text that sticks out of its table cell to the left", async ({
    page,
  }) => {
    const table = (width: number) =>
      `<table style="table-layout: fixed; width: 300px"><tr><td>Shelf</td><td>
        <div style="display: flex; justify-content: flex-end"><span style="flex: 0 0 ${width}px">Low 123456</span></div>
      </td></tr></table>`;
    expect(await faultsOf(page, table(180))).toEqual([
      expect.objectContaining({
        kind: "text",
        detail: expect.stringContaining("past the side of its cell"),
      }),
    ]);
    expect(await faultsOf(page, table(100))).toEqual([]);
  });

  test("fails header actions that wrap on a phone, and leaves a wide screen alone", async ({
    page,
  }) => {
    const action = (name: string) =>
      `<button style="${FRAME} height: 44px; width: 150px">${name}</button>`;
    const header = (...names: string[]) =>
      `<h1>OUT/2026/010</h1><div data-page-header-actions style="display: flex; flex-wrap: wrap; gap: 8px; max-width: 360px">${names.map(action).join("")}</div>`;

    await page.setViewportSize({ width: 390, height: 844 });
    expect(await faultsOf(page, header("Edit", "Print", "Cancel"))).toEqual([
      expect.objectContaining({
        kind: "header",
        elements: ['button "Cancel"'],
        detail: "the page's actions take 2 rows",
      }),
    ]);
    expect(await faultsOf(page, header("Edit", "Print"))).toEqual([]);

    await page.setViewportSize({ width: 768, height: 900 });
    expect(await faultsOf(page, header("Edit", "Print", "Cancel"))).toEqual([]);
  });

  test("reports a field under 16 px on a phone only", async ({ page }) => {
    const fields = [
      field("amount", "font-size: 14px"),
      `<select name="unit" style="font-size: 15px"><option>kg</option></select>`,
      `<textarea name="note" style="font-size: 12px"></textarea>`,
      field("price", "font-size: 16px"),
      `<input type="checkbox" name="all" style="font-size: 12px" />`,
    ].join("<br>");
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await faultsOf(page, fields)).toEqual([
      {
        kind: "zoom",
        elements: ['input "amount"'],
        detail: "its text is 14 px, under 16 px",
      },
      {
        kind: "zoom",
        elements: ['select "unit"'],
        detail: "its text is 15 px, under 16 px",
      },
      {
        kind: "zoom",
        elements: ['textarea "note"'],
        detail: "its text is 12 px, under 16 px",
      },
    ]);

    await page.setViewportSize({ width: 768, height: 900 });
    expect(await faultsOf(page, fields)).toEqual([]);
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

test.describe("the contrast rule of the screen layout check", () => {
  const PALETTES = [
    ["faint", { "--brand": "170 170 170" }],
    ["strong", { "--brand": "0 0 0" }],
  ];
  const GREY = "color: #aaa; background: #fff";

  const contrastOf = async (page: Page, body: string, inForm = false) => {
    await page.setContent(`<body style="margin: 0">${body}</body>`);
    const faults: (Fault & { detail: string })[] = await measureContrast(
      page,
      PALETTES,
      { inForm },
    );
    return faults.map(({ kind, elements }) => `${kind}: ${elements[0]}`);
  };

  test("fails a faint text, a single letter and a symbol included", async ({
    page,
  }) => {
    expect(
      await contrastOf(
        page,
        `<div style="position: fixed; top: 0; ${GREY}"><button style="${GREY}">Filter</button></div>
         <main style="margin-top: 60px">
           <p>Readable</p>
           <p style="${GREY}">Q</p>
           <p style="${GREY}">\u2212</p>
         </main>`,
      ),
    ).toEqual([
      'contrast: button "Filter"',
      'contrast: p "Q"',
      'contrast: p "\u2212"',
    ]);
  });

  test("measures every palette and puts the page back", async ({ page }) => {
    const text = `<p style="color: rgb(var(--brand)); background: #fff">Brand</p>`;
    await page.setContent(text);
    await page.evaluate(() =>
      document.documentElement.setAttribute("style", "--brand: 1 2 3"),
    );
    expect(await measureContrast(page, PALETTES)).toEqual([
      {
        kind: "contrast",
        elements: ['p "Brand"'],
        detail: "faint: #aaaaaa on #ffffff is 2.32:1, needs 4.5:1",
      },
    ]);
    expect(
      await page.evaluate(() => document.documentElement.getAttribute("style")),
    ).toBe("--brand: 1 2 3");
  });

  test("fails a text axe cannot judge", async ({ page }) => {
    expect(
      await contrastOf(
        page,
        `<style>.painted { position: relative }
           .painted::before { content: ""; position: absolute; inset: 0; background: #ddd; z-index: -1 }</style>
         <p class="painted">On a painted layer</p>`,
      ),
    ).toEqual(['unmeasured: p "On a painted layer"']);
  });

  test("brings a covered text into view before it judges it", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 400, height: 300 });
    const day = (style = "") =>
      `<span style="flex: none; width: 150px; ${style}">Day</span>`;
    await page.setContent(`<body style="margin: 0">
      <div id="days" style="display: flex; width: 400px; overflow-x: auto">
        <b style="position: sticky; left: 0; flex: none; width: 210px; background: #fff">Name</b>
        ${day(GREY)}${day()}${day()}${day()}
      </div>
      <p style="margin-top: 200px; ${GREY}">Faint</p>
      <div style="height: 600px"></div>
      <div style="position: sticky; bottom: 0; height: 90px; background: #fff">Save</div>
    </body>`);
    const scroll = () =>
      page.evaluate(() => [
        document.scrollingElement?.scrollTop,
        document.querySelector("#days")?.scrollLeft,
      ]);
    await page.evaluate(() =>
      document.querySelector("#days")?.scrollTo({ left: 150 }),
    );

    const faults: Fault[] = await measureContrast(page, PALETTES);

    expect(faults.map(({ kind, elements }) => [kind, elements[0]])).toEqual([
      ["contrast", 'span "Day"'],
      ["contrast", 'p "Faint"'],
    ]);
    expect(await scroll()).toEqual([0, 150]);
  });

  test("measures the open form and not the page it covers", async ({
    page,
  }) => {
    const body = `<p style="${GREY}">Behind</p>
      <div role="dialog" style="position: fixed; inset: 0; background: #fff"><p style="${GREY}">Lot</p></div>`;
    expect(await contrastOf(page, body, true)).toEqual(['contrast: p "Lot"']);
  });
});
