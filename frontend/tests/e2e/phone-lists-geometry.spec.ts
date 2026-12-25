import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

/**
 * Phone lists measured at a real viewport.
 *
 * Unit tests cannot pin this: JSDOM has no layout, so a class-name assertion
 * passes on a bar whose last action starts beyond the screen edge. At 390 px
 * every action of the selection bar, and the archive's way back, must lie
 * inside the viewport without a sideways swipe; the minus on a product row
 * keeps its 44 px box with nothing laid over its centre; and any six records
 * of the product and the document list are whole on the screen together,
 * three receipts in progress among them and the note on another currency
 * above the documents.
 */
const WIDTH = 390;

test.describe("Phone lists — nothing sits beyond the screen edge", () => {
  let api: ApiHelper;
  let token: string;
  const labelIds: string[] = [];
  let labelCodes: string[] = [];
  let archivedId: string;
  let longArchivedId: string;
  let storageId: string;
  let longPlaceId: string;
  let runTag: string;
  let archivedName: string;
  // One unbroken name sets the table's minimum width, whatever the other rows
  // hold; it comes with a reason badge, which the plain row lacks.
  let longArchivedName: string;

  test.beforeAll(async ({ playwright, baseURL }, testInfo) => {
    // Named per seed, not per file: with parallel tests a worker runs this
    // hook again for each test it is handed, and archived rows stay, so one
    // tag across two seeds found the plain row twice.
    runTag = `PhoneArchive${Math.random().toString(36).slice(2, 9)}`;
    archivedName = `${runTag} plain`;
    longArchivedName = `${runTag}IndustrialControllerReplacementModule`;
    const requestContext = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(requestContext);
    token = (await api.login(ADMIN_EMAIL, ADMIN_PASSWORD)).access_token;

    const labels = await api.generateLabels(token, 3, "PHN");
    labelIds.push(...labels.map((l) => l.id));
    labelCodes = labels.map((l) => l.short_code);

    storageId = (
      await api.createStorage(token, {
        name: `Z_Test Phone ${Date.now()}-w${testInfo.workerIndex}`,
      })
    ).id;
    archivedId = (
      await api.createItem(token, {
        name: archivedName,
        quantity: 1,
        location_id: storageId,
      })
    ).id;
    await api.deleteItem(token, archivedId);
    // The phone row prints the place under the name, so an unbroken place name
    // sets the table's width just as a product name does.
    longPlaceId = (
      await api.createStorage(token, {
        name: `${runTag}IndustrialControllerCabinetNorthWing`,
      })
    ).id;
    longArchivedId = (
      await api.createItem(token, {
        name: longArchivedName,
        quantity: 1,
        location_id: longPlaceId,
      })
    ).id;
    // A reason the catalogue does not know is shown as it was written, and an
    // API client may write a sentence.
    await api.deleteItem(
      token,
      longArchivedId,
      "Given to the neighbours when the garage was cleared out in spring",
    );
  });

  test.afterAll(async () => {
    for (const id of labelIds) await api.deleteLabel(token, id).catch(() => {});
    for (const id of [storageId, longPlaceId]) {
      if (id) await api.deleteStorage(token, id).catch(() => {});
    }
  });

  test.beforeEach(async ({ page, authenticatedPage }) => {
    await page.setViewportSize({ width: WIDTH, height: 844 });
  });

  test("the labels pool's selection bar shows every action on screen", async ({
    page,
  }) => {
    await page.goto("/inventory/labels");
    await page
      .getByRole("checkbox", { name: `Select label ${labelCodes[0]}` })
      .check({ timeout: 15000 });

    const bar = page.getByRole("toolbar");
    await expect(bar).toBeVisible();
    const buttons = bar.getByRole("button");
    const count = await buttons.count();
    // Clear, Delete Selected and Print Preview — the printer button joins
    // them where a printer is set up.
    expect(count).toBeGreaterThanOrEqual(3);
    for (let i = 0; i < count; i++) {
      const box = (await buttons.nth(i).boundingBox())!;
      expect(box.x, `action ${i} starts on screen`).toBeGreaterThanOrEqual(0);
      expect(
        box.x + box.width,
        `action ${i} ends on screen`,
      ).toBeLessThanOrEqual(WIDTH);
    }
    await expect(bar.getByRole("button", { name: /preview/i })).toBeInViewport({
      ratio: 1,
    });
  });

  test("the archive's Restore is reachable without a sideways scroll", async ({
    page,
  }) => {
    await page.goto("/inventory/items/archived");
    await page
      .getByPlaceholder(/search/i)
      .first()
      .fill(runTag);

    // Both rows on the page: one table sizes every row, so the long name must
    // not push the plain row's action out either.
    for (const name of [archivedName, longArchivedName]) {
      const row = page.getByRole("row", { name: new RegExp(name) });
      const restore = row.getByRole("button", { name: /restore/i });
      await expect(restore).toBeVisible({ timeout: 15000 });
      const box = (await restore.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(WIDTH);
    }
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("the product rows' minus keeps a 44 px box that nothing overlaps", async ({
    page,
  }) => {
    const names = [1, 2, 3].map((n) => `${runTag} card ${n}`);
    const ids: string[] = [];
    for (const name of names) {
      ids.push(
        (
          await api.createItem(token, {
            name,
            quantity: 5,
            location_id: storageId,
          })
        ).id,
      );
    }
    try {
      await page.goto("/inventory/items");
      await page
        .getByPlaceholder(/search/i)
        .first()
        .fill(runTag);
      const consume = page.getByRole("button", { name: "Remove 1" });
      await expect(consume).toHaveCount(names.length, { timeout: 15000 });

      // The minus of every adjacent row: the boxes, their pairwise overlap,
      // and what the browser finds at each centre, where the row's own tap
      // target lies underneath. Each button is scrolled into view first -- the
      // last row sits under the phone's bottom bar -- and its box is kept in
      // page coordinates.
      const buttons = consume.filter({ visible: true });
      await expect(buttons).toHaveCount(names.length);
      const targets: {
        label: string | null;
        x: number;
        y: number;
        w: number;
        h: number;
        hitsItself: boolean;
      }[] = [];
      for (const button of await buttons.all()) {
        targets.push(
          await button.evaluate((b) => {
            // "If needed" leaves a button that only peeks out from under the
            // bottom bar where it is; the middle of the screen is clear.
            b.scrollIntoView({ block: "center" });
            const r = b.getBoundingClientRect();
            const hit = document.elementFromPoint(
              r.x + r.width / 2,
              r.y + r.height / 2,
            );
            return {
              label: b.getAttribute("aria-label"),
              x: r.x + window.scrollX,
              y: r.y + window.scrollY,
              w: r.width,
              h: r.height,
              hitsItself: !!hit && b.contains(hit),
            };
          }),
        );
      }
      expect(targets).toHaveLength(names.length);
      for (const target of targets) {
        expect(target.w, `${target.label} width`).toBeGreaterThanOrEqual(44);
        expect(target.h, `${target.label} height`).toBeGreaterThanOrEqual(44);
        expect(target.hitsItself, `${target.label} centre`).toBe(true);
      }
      for (let i = 0; i < targets.length; i++) {
        for (let j = i + 1; j < targets.length; j++) {
          const a = targets[i];
          const b = targets[j];
          const overlaps =
            a.x < b.x + b.w - 0.5 &&
            b.x < a.x + a.w - 0.5 &&
            a.y < b.y + b.h - 0.5 &&
            b.y < a.y + a.h - 0.5;
          expect(overlaps, `targets ${i} and ${j} overlap`).toBe(false);
        }
      }
    } finally {
      for (const id of ids) await api.deleteItem(token, id).catch(() => {});
    }
  });

  test("six products and six documents with ordinary names are whole on the screen", async ({
    page,
  }) => {
    const itemIds: string[] = [];
    const documentIds: string[] = [];
    const confirmedIds: string[] = [];
    // Ordinary words, told apart by a short tag the search can find.
    const tag = Math.random().toString(36).slice(2, 7);
    const place = await api.createStorage(token, { name: `Shelf ${tag}` });
    const partner = await api.createPartner(token, {
      name: `Shop ${tag}`,
      type: "SUPPLIER",
    });
    try {
      const templateIds: string[] = [];
      for (let n = 1; n <= 7; n++) {
        const item = await api.createItem(token, {
          name: `Flour ${tag} ${n}`,
          quantity: 5,
          location_id: place.id,
        });
        itemIds.push(item.id);
        templateIds.push((item as { template_id: string }).template_id);
      }
      for (let n = 1; n <= 7; n++) {
        // Three are confirmed and show how far the receiving got, over two
        // products each; four quote a delivery note, one of those three among
        // them.
        const confirmed = n === 2 || n === 4 || n === 6;
        const document = await api.createDocument(token, {
          type: "IN",
          partner_id: partner.id,
          target_location_id: place.id,
          // Confirming a receipt asks for a product from the list.
          lines: (confirmed ? [n - 1, n % 7] : [n - 1]).map((i) => ({
            name: `Flour ${tag} ${i + 1}`,
            expected_quantity: 12,
            product_template_id: templateIds[i],
          })),
          external_reference: [1, 3, 4, 5].includes(n)
            ? `Delivery note ${7310 + n}`
            : undefined,
          // A note on one of those in progress takes no line of its own.
          notes:
            n === 2
              ? "The driver comes after two, unload at the back"
              : undefined,
        });
        documentIds.push(document.id);
        if (confirmed) {
          await api.confirmDocument(token, document.id);
          confirmedIds.push(document.id);
        }
      }
      // The seeded documents alone, each worth an amount: whether the account
      // tracks value is not what is measured.
      await page.route("**/api/v1/warehouse/profile*", async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          response,
          json: { ...(await response.json()), value_tracking_enabled: true },
        });
      });
      // Not the organization's, so the note saying so stands above the
      // documents.
      let currency = "EUR";
      await page.route("**/api/v1/warehouse/documents?*", async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        await route.fulfill({
          response,
          json: {
            ...body,
            items: body.items.map((row: object) => ({
              ...row,
              total_gross: "1280.00",
              currency,
            })),
          },
        });
      });

      // The interface language is the account's own; answering for it here
      // leaves the account as it is.
      let language = "en";
      await page.context().route("**/api/v1/auth/me", async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          response,
          json: { ...(await response.json()), preferred_language: language },
        });
      });

      await page.setViewportSize({ width: WIDTH, height: 800 });
      // French wraps the note on another currency to a third line, which is
      // the most the document list carries over its rows.
      for (const [path, testId, code, note] of [
        ["/inventory/items", "item-row", "en", ""],
        ["/warehouse/all", "document-row", "en", "Amounts in EUR"],
        ["/warehouse/all", "document-row", "fr", "Les montants en EUR"],
      ]) {
        language = code;
        await page.goto(path);
        await page
          .getByPlaceholder(/search|number|numéro/i)
          .first()
          .fill(tag);
        // Every row on the page: before the search lands, the seven stand
        // among whatever else the account holds.
        const rows = page.getByTestId(testId);
        await expect(rows).toHaveCount(7, { timeout: 15000 });
        await expect(rows.filter({ hasText: tag })).toHaveCount(7);
        if (note) await expect(page.getByText(note)).toBeVisible();
        const fold = (await page
          .getByRole("navigation")
          .filter({ visible: true })
          .last()
          .boundingBox())!.y;
        const boxes = await Promise.all(
          (await rows.all()).map(async (row) => (await row.boundingBox())!),
        );
        // The six tallest, so that no order of the rows decides the outcome.
        const tallest = boxes
          .map((box) => box.height)
          .sort((a, b) => b - a)
          .slice(0, 6);
        expect(
          boxes[0].y + tallest.reduce((sum, height) => sum + height, 0),
          `${path} (${code}): six rows of ${tallest.join(", ")} px`,
        ).toBeLessThanOrEqual(fold);
      }

      // The narrowest a row gets: 320 px, less the checkbox.
      currency = "PLN";
      language = "en";
      await page.setViewportSize({ width: 320, height: 800 });
      await page.reload();
      // The reload drops the search: without it the first row is the account's
      // newest document, and a transfer shows no amount.
      await page
        .getByPlaceholder(/number/i)
        .first()
        .fill(tag);
      await expect(
        page.getByTestId("document-row").filter({ hasText: tag }),
      ).toHaveCount(7, { timeout: 15000 });
      await expect(page.getByTestId("document-row")).toHaveCount(7);
      await page
        .getByRole("button", { name: "More actions", exact: true })
        .click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Select" })
        .click();
      const amount = page
        .getByTestId("document-row")
        .first()
        .getByText(/1,280\.00/);
      await expect(amount).toBeVisible();
      const lines = await amount.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return new Set([...range.getClientRects()].map((r) => r.top)).size;
      });
      expect(lines, "the amount stays on one line").toBe(1);
    } finally {
      // A confirmed document is cancelled before it can go.
      for (const id of confirmedIds)
        await api.cancelDocument(token, id).catch(() => {});
      for (const id of documentIds)
        await api.deleteDocument(token, id).catch(() => {});
      for (const id of itemIds) await api.deleteItem(token, id).catch(() => {});
      await api.deletePartner(token, partner.id).catch(() => {});
      await api.deleteStorage(token, place.id).catch(() => {});
    }
  });
});
