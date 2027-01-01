import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { openReceive } from "./helpers/receive-screen";
import { startSeed } from "./helpers/receive-seed";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

/**
 * A tablet and a phone held sideways are as wide as a desktop window and are
 * pressed with a finger. The screens a warehouse works on all day are drawn
 * there, and every button, field and entry of the navigation is measured.
 */
const TARGET = 44;

/** What is smaller on purpose, by the name a reader hears. */
const SMALLER = [
  // A link written as a word of a sentence.
  "Open settings",
  // The compact controls of one line of a form (`iconSm`), a gap apart.
  "Remove",
  "More fields",
];

interface Target {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The press area of every control of the page, or of the dialog over it. A
 * box to tick answers on the whole of its label, so the label is measured. A
 * link in the content stands in a sentence or in a row that opens as a whole;
 * the links of the two bars and the one over a page's title are controls.
 */
function pressAreas(page: Page): Promise<Target[]> {
  return page.evaluate(() => {
    const shown = (el: Element) =>
      el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      !el.closest(".sr-only, [aria-hidden=true], [inert]");
    const dialog = [...document.querySelectorAll("[role=dialog]")]
      .filter(shown)
      .pop();
    const links =
      "body > #root header a, nav[aria-label] a, a[data-level-above]";
    const controls = (dialog ?? document).querySelectorAll<HTMLElement>(
      `button, input, select, textarea, [role=tab], ${links}`,
    );
    return [...controls].filter(shown).flatMap((el) => {
      const pressed = el.matches("[type=checkbox], [type=radio]")
        ? (el.closest("label") ?? el)
        : el;
      const { x, y, width, height } = pressed.getBoundingClientRect();
      if (width < 3 || height < 3) return [];
      const name = (
        el.getAttribute("aria-label") ||
        el.textContent ||
        el.getAttribute("placeholder") ||
        el.tagName
      ).trim();
      return [{ name, x, y: y + window.scrollY, width, height }];
    });
  });
}

/**
 * Pairs of press areas that reach into each other. One lying wholly inside
 * another is a button set into a field or a card, and is meant to.
 */
function met(targets: Target[]): string[] {
  const within = (a: Target, b: Target) =>
    a.x >= b.x - 0.5 &&
    a.y >= b.y - 0.5 &&
    a.x + a.width <= b.x + b.width + 0.5 &&
    a.y + a.height <= b.y + b.height + 0.5;
  const shared = (from: number, size: number, other: number, far: number) =>
    Math.min(from + size, other + far) - Math.max(from, other);
  return targets.flatMap((a, index) =>
    targets
      .slice(index + 1)
      .filter(
        (b) =>
          shared(a.x, a.width, b.x, b.width) > 0.5 &&
          shared(a.y, a.height, b.y, b.height) > 0.5 &&
          !within(a, b) &&
          !within(b, a),
      )
      .map((b) => `${a.name} and ${b.name}`),
  );
}

async function expectFingerSized(page: Page, screen: string) {
  // The pages slide in; a box read on the way is not where it will stand.
  const settled = async () => {
    const before = JSON.stringify(await pressAreas(page));
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => done(null))),
    );
    return before === JSON.stringify(await pressAreas(page));
  };
  await expect.poll(settled).toBe(true);

  const targets = await pressAreas(page);
  expect(targets.length, `${screen} is drawn`).toBeGreaterThan(5);
  const small = targets
    .filter(({ name }) => !SMALLER.includes(name))
    // Half a pixel is what a fractional position rounds away.
    .filter(({ width, height }) => Math.min(width, height) < TARGET - 0.5)
    .map(({ name, width, height }) => `${name} ${width}x${height}`);
  expect(small, `controls under ${TARGET}px on ${screen}`).toEqual([]);

  expect(met(targets), `press areas that meet on ${screen}`).toEqual([]);

  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
    `${screen} has no sideways overflow`,
  ).toBeLessThanOrEqual(0);
}

const DEVICES = {
  "a tablet": { width: 1024, height: 768 },
  "a tablet held upright": { width: 768, height: 1024 },
  "a phone held sideways": { width: 844, height: 390 },
};

for (const [device, viewport] of Object.entries(DEVICES)) {
  test.describe(`Press areas on ${device}`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });

    test("the bars, a list, receiving, picking and a count", async ({
      page,
      authenticatedPage,
      request,
    }, testInfo) => {
      void authenticatedPage;
      const api = new ApiHelper(request);
      const token = (await api.login(ADMIN_EMAIL, ADMIN_PASSWORD)).access_token;
      await api.enableAllModules(token);
      const uid = `${Date.now().toString(36)}-w${testInfo.workerIndex}`;
      const name = `E2E-Touch-${uid}`;
      const shelf = await api.createStorage(token, { name: `${name}-shelf` });
      const customer = await api.createPartner(token, {
        name: `${name}-customer`,
        type: "CUSTOMER",
      });
      const template = await api.createProductTemplate(token, { name });
      const item = await api.createItemForTemplate(token, {
        name,
        template_id: template.id,
        location_id: shelf.id,
        quantity: 5,
      });
      // A second product, so that the list has two rows one above the other.
      const other = await api.createProductTemplate(token, {
        name: `${name}-other`,
      });
      const neighbour = await api.createItemForTemplate(token, {
        name: `${name}-other`,
        template_id: other.id,
        location_id: shelf.id,
        quantity: 5,
      });
      const dispatch = await api.createDocument(token, {
        type: "OUT",
        partner_id: customer.id,
        source_location_id: shelf.id,
        lines: [
          {
            item_id: item.id,
            product_template_id: template.id,
            expected_quantity: 2,
          },
        ],
      });
      await api.confirmDocument(token, dispatch.id);
      const count = await api.createStockTake(token, {
        name,
        location_id: shelf.id,
      });

      let outside: { id: string } | undefined;

      try {
        await page.goto("/inventory/items");
        expect(
          await page.evaluate(() => matchMedia("(pointer: coarse)").matches),
          "the main pointer is a finger",
        ).toBe(true);
        await page.getByTestId("list-search-input").fill(name);
        await expect(page.getByRole("link", { name, exact: true })).toBeVisible(
          {
            timeout: 15000,
          },
        );
        await expect(page.getByTestId("item-row")).toHaveCount(2);
        // A product with no code of any kind is a row of one line, shorter
        // than the square around its box. The server gives every product made
        // here a code, so its line is taken out of the page.
        await page
          .getByTestId("item-identity")
          .evaluateAll((lines) => lines.forEach((line) => line.remove()));
        await expectFingerSized(page, "the product list");

        await openReceive(page);
        await expectFingerSized(page, "receiving");

        // Put on the shelf after the count began, so the count offers it.
        const late = await api.createProductTemplate(token, {
          name: `${name}-late`,
        });
        outside = await api.createItemForTemplate(token, {
          name: `${name}-late`,
          template_id: late.id,
          location_id: shelf.id,
          quantity: 1,
        });
        await page.goto(`/inventory/stock-takes/${count.id}/counting`);
        await expect(
          page.getByRole("button", { name: "Add as surplus" }),
        ).toBeVisible({ timeout: 15000 });
        await expectFingerSized(page, "the count");

        await page.goto(`/warehouse/documents/${dispatch.id}`);
        await page.getByRole("button", { name: "Scan picking" }).click();
        await expect(page.getByRole("dialog", { name: "Picking" })).toBeVisible(
          { timeout: 15000 },
        );
        await expectFingerSized(page, "picking");
      } finally {
        await api.cancelDocument(token, dispatch.id).catch(() => {});
        await api.deleteDocument(token, dispatch.id).catch(() => {});
        await api.deleteStockTake(token, count.id).catch(() => {});
        await api.deleteItem(token, item.id).catch(() => {});
        await api.deleteItem(token, neighbour.id).catch(() => {});
        if (outside) await api.deleteItem(token, outside.id).catch(() => {});
        await api.deleteStorage(token, shelf.id).catch(() => {});
      }
    });
  });
}

/** Those of `elements` whose foot has something else lying over it. */
function coveredAtFoot(elements: Locator) {
  return elements.evaluateAll((all) =>
    all.filter((element) => {
      const { x, width, bottom } = element.getBoundingClientRect();
      return !element.contains(
        document.elementFromPoint(x + width / 2, bottom - 2),
      );
    }),
  );
}

/** The account's own language is shared with the other specs. */
async function readIn(page: Page, language: string) {
  await page.route("**/api/v1/auth/me", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), preferred_language: language },
    });
  });
}

const readInGerman = (page: Page) => readIn(page, "de");

/** What a receipt says the office gets. */
const OFFICE_GETS = {
  en: "The office gets: Receipt",
  pl: "Biuro dostanie: Przyjęcie (PZ)",
  de: "Das Büro erhält: Wareneingang",
  fr: "Le bureau reçoit : Réception",
  es: "La oficina recibe: Recepción",
  pt: "O escritório recebe: Recebimento",
};

// German takes the most lines in a card, and a 667px screen is the narrower one.
for (const viewport of [
  DEVICES["a phone held sideways"],
  { width: 667, height: 375 },
]) {
  test.describe(`A first choice in German, ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });

    for (const [screen, firstChoice] of [
      ["receive", "Lieferanten"],
      ["issue", "Kunden"],
    ]) {
      test(`nothing lies over it on ${screen}`, async ({
        page,
        authenticatedPage,
      }) => {
        void authenticatedPage;
        await readInGerman(page);
        await page.goto(`/warehouse/${screen}`);
        const choices = page.getByRole("radio");
        await expect(choices.first()).toContainText(firstChoice, {
          timeout: 30000,
        });
        // The foot of each card, as the page opens: what a finger finds there.
        await expect.poll(() => coveredAtFoot(choices)).toHaveLength(0);
      });
    }

    // With a second order waiting, the note over the choice takes a picker too.
    for (const [opened, waiting] of [
      ["a receipt opened from an order", 1],
      ["a receipt with two orders waiting", 2],
    ] as const) {
      test(`nothing lies over it on ${opened}, in any language`, async ({
        page,
        authenticatedPage,
        playwright,
        baseURL,
      }, testInfo) => {
        void authenticatedPage;
        const seed = await startSeed({ playwright }, baseURL, testInfo);
        const supplier = await seed.partner("Supplier", "SUPPLIER");
        const product = await seed.product("Tea");
        const order = await seed.order(supplier, [{ product, quantity: 2 }]);
        if (waiting > 1) {
          await seed.order(supplier, [{ product, quantity: 3 }]);
        }
        for (const [language, officeGets] of Object.entries(OFFICE_GETS)) {
          await page.unrouteAll({ behavior: "wait" });
          await readIn(page, language);
          await page.goto(`/warehouse/receive?order=${order.id}`);
          // The note over the choice pushes it down, so it is waited for.
          await expect(
            page.getByRole("paragraph").filter({ hasText: order.number }),
          ).toBeVisible({ timeout: 30000 });
          // The order's line is on the sheet once the footer counts it.
          await expect(page.getByTestId("action-bar")).toContainText(/\b1 /);
          const choices = page.getByRole("radio");
          await expect
            .poll(() => coveredAtFoot(choices), `the choice in ${language}`)
            .toHaveLength(0);
          const line = page.getByText(officeGets);
          await expect
            .poll(() => coveredAtFoot(line), `"${officeGets}"`)
            .toHaveLength(0);
          // Over the options, where a taller card cannot push it under the bar.
          const [said, card] = [
            await line.boundingBox(),
            await choices.first().boundingBox(),
          ];
          expect(said!.y + said!.height).toBeLessThanOrEqual(card!.y);
        }
      });
    }

    // The line that says what comes of the choice, or the next heading.
    for (const [screen, next] of [
      ["issue", "Das Büro erhält: Auslieferung"],
      ["move", "Was umgelagert wird"],
    ]) {
      test(`the bar leaves "${next}" to be read on ${screen}`, async ({
        page,
        authenticatedPage,
      }) => {
        void authenticatedPage;
        await readInGerman(page);
        await page.goto(`/warehouse/${screen}`);
        const line = page.getByText(next);
        await expect(line).toBeVisible({ timeout: 30000 });
        await expect.poll(() => coveredAtFoot(line)).toHaveLength(0);
      });
    }
  });
}

test.describe("Receiving in German on a tablet held upright", () => {
  test.use({
    viewport: DEVICES["a tablet held upright"],
    hasTouch: true,
    isMobile: true,
  });

  test("the scan field and the buttons beside it keep clear", async ({
    page,
    authenticatedPage,
  }) => {
    void authenticatedPage;
    await readInGerman(page);
    await page.goto("/warehouse/receive");
    // The longest words of the row: the offer to add prices.
    const prices = page.getByRole("button", { name: /^Preise / });
    await expect(prices).toBeVisible({ timeout: 30000 });
    if ((await prices.getAttribute("aria-pressed")) === "true") {
      await prices.click();
    }
    await expectFingerSized(page, "receiving in German");

    const field = await page
      .getByRole("combobox", { name: "Produkt scannen oder suchen" })
      .boundingBox();
    expect(field?.width, "room to read what was typed").toBeGreaterThan(150);
  });
});
