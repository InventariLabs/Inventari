import { readFileSync } from "node:fs";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures/polish";
import { ApiHelper } from "./helpers/api";
import { textLines } from "./helpers/text-lines";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

/**
 * Amounts, labels, addresses and long names on the screens where their column
 * is the narrowest, in Polish, whose labels and amounts are the longest.
 *
 * JSDOM has no layout, so a component test cannot say where a line breaks or
 * whether a text is cut. Each test opens the screen at the width in its name
 * and measures the text.
 */
const TAG = Date.now().toString(36);
const LONG = (length: number) => `E2E-${TAG}-`.padEnd(length, "N");
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

/** The placeholder of the order list's search in a language's catalog. */
const orderSearch = (language: string): string =>
  JSON.parse(
    readFileSync(
      new URL(`../../src/modules/sales/i18n/${language}.json`, import.meta.url),
      "utf8",
    ),
  ).orders.search;

/** Neither side of `inner` reaches past the sides of `outer`. */
async function expectInside(inner: Locator, outer: Locator) {
  const [a, b] = await Promise.all([inner.boundingBox(), outer.boundingBox()]);
  expect(a!.x).toBeGreaterThanOrEqual(b!.x - 1);
  expect(a!.x + a!.width).toBeLessThanOrEqual(b!.x + b!.width + 1);
}

async function answer(page: Page, url: string, json: unknown) {
  await page.route(url, (route) => route.fulfill({ json }));
}

const listOf = (items: unknown[]) => ({
  items,
  total: items.length,
  limit: 200,
  offset: 0,
  has_more: false,
  total_capped: false,
});

test.describe("text in a narrow column", () => {
  let ctx: APIRequestContext;
  let api: ApiHelper;
  let token: string;

  test.beforeAll(async ({ playwright, baseURL }) => {
    ctx = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(ctx);
    token = (await api.login(ADMIN_EMAIL, ADMIN_PASSWORD)).access_token;
    await api.enableAllModules(token);
    // MCP Server requires API Keys; both toggles are idempotent.
    await api.toggleModule(token, "api_keys", true);
    await api.toggleModule(token, "mcp_server", true);
  });

  test.afterAll(async () => {
    await ctx.dispose();
  });

  for (const { width, height, list, scope } of [
    { ...DESKTOP, list: "roles-table", scope: "tbody tr td:nth-child(2)" },
    { ...PHONE, list: "roles-cards", scope: "li" },
  ]) {
    test(`${width}px: a role names every area it works with`, async ({
      page,
      polishPage,
    }) => {
      await page.setViewportSize({ width, height });
      await page.goto("/settings/roles");
      const areas = page.getByTestId(list).locator(scope);
      await expect(areas.first()).toBeVisible({ timeout: 15000 });
      await expect(areas.filter({ hasText: /\+\d/ })).toHaveCount(0);
      // The administrator's row reaches modules far down the catalog.
      const widest = areas.filter({ hasText: "Magazyn" }).first();
      for (const name of [
        "Śledzenie sprzętu",
        "Przepisy",
        "Sprzedaż",
        "Serwer MCP",
      ])
        await expect(widest).toContainText(name);
      const cut = await areas.evaluateAll((cells) =>
        cells.some((cell) => cell.scrollWidth > cell.clientWidth),
      );
      expect(cut).toBe(false);
    });
  }

  test("1024px: a built-in role's name stays on one line", async ({
    page,
    polishPage,
  }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await page.goto("/settings/roles");
    const table = page.getByTestId("roles-table");
    for (const name of ["Administrator", "Obserwator"]) {
      const role = table.getByText(name, { exact: true });
      await expect(role).toBeVisible({ timeout: 15000 });
      expect(await textLines(role)).toBe(1);
    }
  });

  test("an ingredient without a product keeps its recipe and its button in words", async ({
    page,
    polishPage,
  }) => {
    await answer(page, "**/api/v1/recipes/ingredients/unlinked*", {
      ...listOf([
        {
          id: "00000000-0000-4000-8000-000000000001",
          recipe_id: "00000000-0000-4000-8000-000000000002",
          recipe_name: "Chicken Curry with Jasmine Rice",
          name: "Coconut Milk",
          match_name: "coconut milk",
          quantity: "400",
          uom_symbol: "ml",
        },
      ]),
      ingredient_total: 1,
    });
    await page.setViewportSize(PHONE);
    await page.goto("/recipes/unlinked-ingredients");
    const recipe = page.getByRole("link", {
      name: "Chicken Curry with Jasmine Rice",
    });
    await expect(recipe).toBeVisible({ timeout: 15000 });
    expect(await textLines(recipe)).toBe(1);
    await expect(page.getByText("Powiąż z produktem")).toBeVisible();
  });

  for (const width of [390, 1024, 1440, 1920]) {
    test(`${width}px: the fleet's value keeps each amount on one line`, async ({
      page,
      polishPage,
    }) => {
      await answer(page, "**/api/v1/equipment/valuation*", {
        total_purchase_value: "1514800.00",
        total_book_value: "1394814.47",
        total_depreciation: "119985.53",
        by_category: [],
        asset_count: 5,
        depreciable_count: 5,
        excluded_count: 0,
      });
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/equipment");
      for (const amount of [/^1\s514\s800,00/, /^1\s394\s814,47/, /985,53/]) {
        const figure = page.getByText(amount);
        await expect(figure).toBeVisible({ timeout: 15000 });
        expect(await textLines(figure)).toBe(1);
      }
    });
  }

  for (const viewport of [PHONE, DESKTOP]) {
    test(`${viewport.width}px: the longest list name stays in its card`, async ({
      page,
      polishPage,
    }) => {
      const name = `${LONG(250)}${viewport.width}`;
      const list = await api.createShoppingList(token, { name });
      try {
        await page.setViewportSize(viewport);
        await page.goto("/shopping-lists");
        const card = page
          .getByTestId("shopping-list-card")
          .filter({ hasText: name });
        await expect(card).toBeVisible({ timeout: 15000 });
        await expectInside(card.getByRole("heading"), card);
        await expectInside(card.getByRole("button", { name: /^Akcje/ }), card);
      } finally {
        await api.deleteShoppingList(token, list.id);
      }
    });

    test(`${viewport.width}px: the longest place name stays in the wizard's header`, async ({
      page,
      polishPage,
    }) => {
      await page.setViewportSize(viewport);
      await page.goto("/inventory/locations");
      await page.getByRole("button", { name: "Dodaj miejsce" }).first().click();
      const wizard = page.getByRole("dialog");
      const field = wizard.getByRole("textbox").last();
      await field.fill(LONG(150));
      await expect(field).toHaveValue(LONG(100));
      await wizard.getByRole("button", { name: "Dalej" }).click();
      const title = wizard.getByText(LONG(100));
      await expect(title).toBeVisible();
      await expectInside(title, wizard);
      await expectInside(
        wizard.getByRole("button", { name: "Zamknij" }).first(),
        wizard,
      );
    });
  }

  test("the order search names what it finds in full in every language", async ({
    page,
    polishPage,
  }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/sales/orders");
    const field = page.getByTestId("list-search-input");
    await expect(field).toBeVisible({ timeout: 15000 });
    await expect(field).toHaveAttribute("placeholder", orderSearch("pl"));
    for (const language of ["en", "pl", "de", "fr", "es", "pt"]) {
      // A placeholder reports no overflow of its own; the same words as the
      // field's value do, drawn at the placeholder's size.
      const cut = await field.evaluate((input: HTMLInputElement, text) => {
        // The field animates a change of style; the width is read at once.
        input.style.transition = "none";
        input.style.fontSize = getComputedStyle(
          input,
          "::placeholder",
        ).fontSize;
        input.value = text;
        const over = input.scrollWidth - input.clientWidth;
        input.value = "";
        input.removeAttribute("style");
        return over;
      }, orderSearch(language));
      expect(cut, language).toBe(0);
    }
  });

  test("a place opens on its contents, not on a stack of buttons", async ({
    page,
    polishPage,
  }) => {
    const place = await api.createStorage(token, { name: `E2E-Place-${TAG}` });
    try {
      await page.setViewportSize(PHONE);
      await page.goto(`/inventory/locations/${place.id}`);
      const heading = page.getByRole("heading", { name: `E2E-Place-${TAG}` });
      await expect(heading).toBeVisible({ timeout: 15000 });
      const tabs = page.getByRole("tab", { name: "Zawartość" });
      const [from, to] = await Promise.all([
        heading.boundingBox(),
        tabs.boundingBox(),
      ]);
      // The three dots share the name's row, so the contents follow it.
      expect(to!.y - (from!.y + from!.height)).toBeLessThan(150);

      await page
        .getByRole("button", { name: "Więcej akcji", exact: true })
        .filter({ visible: true })
        .click();
      await expect(
        page.getByRole("dialog").getByRole("button", { name: "Przenieś do…" }),
      ).toBeVisible();
    } finally {
      await api.deleteStorage(token, place.id);
    }
  });

  test("a reorder rule's labels break between words only", async ({
    page,
    polishPage,
  }) => {
    await answer(
      page,
      "**/api/v1/purchase-orders/reorder-rules?*",
      listOf([
        {
          id: "00000000-0000-4000-8000-000000000003",
          organization_id: "00000000-0000-4000-8000-000000000004",
          product_template_id: "00000000-0000-4000-8000-000000000005",
          product_name: "Latte cups",
          uom_id: "00000000-0000-4000-8000-000000000006",
          uom_symbol: "pcs",
          location_id: "00000000-0000-4000-8000-000000000007",
          min_quantity: "50.000",
          max_quantity: "100.000",
          safety_stock: "10.000",
          preferred_partner_id: null,
          preferred_partner_name: null,
          notes: null,
          created_at: null,
          updated_at: null,
          capacity_max_quantity: null,
          over_capacity: false,
        },
      ]),
    );
    await page.setViewportSize(PHONE);
    await page.goto("/purchase-orders/reorder-rules");
    // The safety stock is in the part a tap on the rule's row opens.
    await page.getByRole("button", { name: "Latte cups", exact: true }).click();
    const label = page.getByText("Zapas bezpieczeństwa").first();
    await expect(label).toBeVisible({ timeout: 15000 });
    expect(await textLines(label)).toBe(1);
  });

  test("the privacy notice has a readable column on a wide screen", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto("/privacy");
    const heading = page.getByRole("heading", { level: 2 }).first();
    await expect(heading).toBeVisible({ timeout: 15000 });
    expect((await heading.boundingBox())!.width).toBeGreaterThan(500);
  });

  test("the server address breaks between its parts only", async ({
    page,
    polishPage,
  }) => {
    await page.setViewportSize(PHONE);
    await page.goto("/mcp-server");
    const address = page.locator("code").first();
    await expect(address).toHaveText(/^http.*\/api\/v1\/mcp-server\/mcp$/, {
      timeout: 15000,
    });
    const brokenAfter = await address.evaluate((code) => {
      const texts = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      const found: string[] = [];
      let last = { char: "", bottom: Infinity };
      while (texts.nextNode()) {
        const text = texts.currentNode as Text;
        Array.from(text.data).forEach((char, index) => {
          range.setStart(text, index);
          range.setEnd(text, index + 1);
          const { top, bottom } = range.getBoundingClientRect();
          if (top >= last.bottom - 2) found.push(last.char);
          last = { char, bottom };
        });
      }
      return found;
    });
    // The address is wider than a phone's card, so it does take two lines.
    expect(brokenAfter.length).toBeGreaterThan(0);
    expect(brokenAfter.every((char) => char === "/")).toBe(true);
    await expectInside(address, page.locator("main").first());
  });

  test("a return over the limit says so on one line under the stepper", async ({
    page,
    polishPage,
  }) => {
    const shelf = await api.createStorage(token, { name: `E2E-Ret-${TAG}` });
    const product = await api.createProductTemplate(token, {
      name: `E2E-Ret-${TAG}`,
    });
    const supplier = await api.createPartner(token, {
      name: `E2E-Ret-${TAG}`,
      type: "SUPPLIER",
    });
    const receipt = await api.createDocument(token, {
      type: "IN",
      partner_id: supplier.id,
      target_location_id: shelf.id,
      lines: [{ product_template_id: product.id, expected_quantity: 50 }],
    });
    await api.confirmDocument(token, receipt.id);
    await api.completeDocument(token, receipt.id);

    await page.setViewportSize(PHONE);
    await page.goto(`/warehouse/documents/${receipt.id}`);
    // A button of the page, or a row of the header's three-dots menu.
    const createReturn = page
      .getByRole("button", { name: "Utwórz zwrot" })
      .first();
    const menu = page.getByRole("button", {
      name: "Więcej akcji",
      exact: true,
    });
    await expect(createReturn.or(menu).first()).toBeVisible({
      timeout: 15000,
    });
    if (await menu.isVisible()) await menu.click();
    await createReturn.click();
    const form = page.getByRole("dialog");
    await form.getByRole("spinbutton").first().fill("999");
    const refusal = form.getByText("Nie można zwrócić więcej niż 50");
    await expect(refusal).toBeVisible();
    expect(await textLines(refusal)).toBe(1);
    await expectInside(refusal, form);
  });
});
