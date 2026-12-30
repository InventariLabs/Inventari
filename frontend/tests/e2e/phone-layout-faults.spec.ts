import { test, expect } from "./fixtures/camera";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

/**
 * The six phone faults of the 2026-12 QA round, measured at 390 px.
 *
 * JSDOM cannot see layering, a sideways table or an A4 sheet in a narrow
 * frame: a class-name assertion passes on a control that is covered, off the
 * screen or unreadable. These tests use the real viewport.
 */
const WIDTH = 390;

/**
 * The batch's expiry, written relative to the clock. A fixed day would pass
 * into the past and the row would read "expired" instead of the date this
 * test checks, so the calendar is read here and nowhere else.
 */
const EXPIRY = (() => {
  const at = new Date();
  at.setDate(at.getDate() + 120);
  return at;
})();
const EXPIRY_ISO = [
  EXPIRY.getFullYear(),
  `${EXPIRY.getMonth() + 1}`.padStart(2, "0"),
  `${EXPIRY.getDate()}`.padStart(2, "0"),
].join("-");
const EXPIRY_LABEL = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
}).format(EXPIRY);

/** A control's box lies inside the phone's width. */
function expectInsideViewport(
  box: { x: number; width: number } | null,
  label: string,
  width = WIDTH,
) {
  expect(box, `${label} has a box`).not.toBeNull();
  expect(box!.x, `${label} starts on screen`).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width, `${label} ends on screen`).toBeLessThanOrEqual(
    width,
  );
}

/** The words are not broken over two lines. */
async function expectOneLine(words: Locator) {
  const lines = await words.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return new Set(
      [...range.getClientRects()].map((rect) => Math.round(rect.top)),
    ).size;
  });
  expect(lines).toBe(1);
}

/**
 * The scan screen's More sheet stands over the scanner in every camera state,
 * and every link in it can be tapped. The scan page fills the phone's screen
 * but keeps the module bar visible, so it sits one layer under that bar; a
 * page at the bar's layer, or above it, takes the tap meant for the sheet.
 * `elementFromPoint` is the proof a class name cannot give: at each link's
 * centre the topmost element has to be the link, not the scanner's panel.
 *
 * The other full-screen surfaces are checked and need no such rule: the
 * warehouse document scan and the label scan are ordinary pages inside the
 * shell's scrolling content, CookingMode, FinishedScreen and CommandPalette
 * cover the bar at `--z-fullscreen`, and every sheet and dialog portals to the
 * body above both. The scan page is the only page that shares the phone bar.
 */
async function expectMoreSheetAboveScanner(page: Page) {
  const more = page.getByRole("button", { name: "More", exact: true });
  await expect(more).toBeVisible({ timeout: 15000 });
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");

  // Two navigation landmarks share the label: the desktop module band, which
  // is hidden at this width, and the phone bar. The More button names the one
  // whose sheet opened.
  const nav = page
    .locator('nav[aria-label="Module navigation"]')
    .filter({ has: more });
  const sheet = nav.locator(":scope > div").first();
  const links = sheet.getByRole("link");
  const count = await links.count();
  expect(count, "the More sheet lists links").toBeGreaterThan(0);

  for (let i = 0; i < count; i++) {
    const link = links.nth(i);
    // The sheet scrolls its own list, so each link is brought into view
    // before its centre is tested; a covered link still reports "visible".
    await link.scrollIntoViewIfNeeded();
    const name = (await link.innerText()).replace(/\s+/g, " ").trim();
    const label = name || `link ${i + 1}`;
    expectInsideViewport(await link.boundingBox(), `the More sheet's ${label}`);
    expect(
      await link.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const top = document.elementFromPoint(
          rect.left + rect.width / 2,
          rect.top + rect.height / 2,
        );
        return top !== null && (top === element || element.contains(top));
      }),
      `${label} is the topmost element, not the scanner`,
    ).toBe(true);
  }

  const labels = sheet.getByRole("link", { name: "Labels", exact: true });
  await expect(labels).toBeVisible();
  await labels.click();
  await expect(page).toHaveURL(/\/inventory\/labels$/);
}

/**
 * The preview frame holds the whole A4 sheet: the barcode starts after the
 * issuer rather than on it, and the last code ends inside the sheet.
 */
async function expectSheetFits(page: Page, label: string) {
  const iframe = page.locator("iframe");
  await expect(iframe).toBeVisible({ timeout: 15000 });
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          document.querySelector("iframe")?.getAttribute("srcdoc"),
        ),
      { timeout: 15000 },
    )
    .toBeTruthy();

  expectInsideViewport(await iframe.boundingBox(), `${label}'s frame`);

  const frame = page
    .frames()
    .find((candidate) => candidate !== page.mainFrame());
  expect(frame, `${label} has a rendered frame`).toBeTruthy();
  const sheet = await frame!.evaluate(() => {
    const header = document.body.firstElementChild as HTMLElement;
    const issuer = header.firstElementChild as HTMLElement;
    const codes = [...header.querySelectorAll("img")];
    const lastCode = codes[codes.length - 1]!.getBoundingClientRect();
    return {
      innerWidth,
      bodyWidth: document.body.scrollWidth,
      issuerWidth: issuer.getBoundingClientRect().width,
      firstCodeLeft: codes[0]!.getBoundingClientRect().left,
      issuerRight: issuer.getBoundingClientRect().right,
      lastCodeRight: lastCode.right,
    };
  });

  expect(sheet.issuerWidth, `${label} names the issuer`).toBeGreaterThan(0);
  expect(
    sheet.firstCodeLeft,
    `${label} keeps codes off the issuer`,
  ).toBeGreaterThanOrEqual(sheet.issuerRight);
  expect(sheet.lastCodeRight, `${label} keeps the edge`).toBeLessThanOrEqual(
    sheet.innerWidth,
  );
  expect(sheet.bodyWidth, `${label} has no sideways sheet`).toBeLessThanOrEqual(
    sheet.innerWidth,
  );
  return frame!;
}

test.describe("Phone layout — six visible faults", () => {
  let api: ApiHelper;
  let ctx!: APIRequestContext;
  let token: string;
  let runTag: string;
  let labelStorageId: string;
  let lotShelfId: string;
  let assignedLabel: { id: string; short_code: string };
  let archivedLabel: { id: string; short_code: string };
  let assignedItemId: string;
  let archivedLabelItemId: string;
  let plainArchivedId: string;
  let longArchivedId: string;
  let archivedNames: string[] = [];
  let lotId: string;
  let lotBatch: string;
  let productName: string;
  let poTemplateId: string;
  let poTemplateName: string;

  const headers = () => ({ Authorization: `Bearer ${token}` });

  /** Put a free label on a record, so the pool shows it as in use. */
  async function assignLabel(shortCode: string, itemId: string) {
    const response = await ctx.post(
      `/api/v1/labels/pool/${shortCode}/assign-item?item_id=${itemId}`,
      { headers: headers() },
    );
    expect(response.ok(), await response.text()).toBeTruthy();
  }

  async function unassignLabel(shortCode: string) {
    await ctx.post(`/api/v1/labels/pool/${shortCode}/unassign`, {
      headers: headers(),
    });
  }

  async function archiveStorage(id: string) {
    const response = await ctx.post(`/api/v1/locations/${id}/archive`, {
      headers: headers(),
      data: {},
    });
    expect(response.ok(), await response.text()).toBeTruthy();
  }

  async function unarchiveStorage(id: string) {
    await ctx.post(`/api/v1/locations/${id}/unarchive`, {
      headers: headers(),
    });
  }

  test.beforeAll(async ({ playwright, baseURL }, testInfo) => {
    runTag = `PhoneFaults${testInfo.workerIndex}${Math.random().toString(36).slice(2, 7)}`;
    ctx = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(ctx);
    token = (await api.login(ADMIN_EMAIL, ADMIN_PASSWORD)).access_token;

    const storages = await api.listStorages(token);
    labelStorageId = process.env.E2E_STORAGE_ID || storages[0]?.id || "";

    // A label in use, and one whose product was deleted (ARCHIVED): the two
    // states that widen the table until its actions leave a phone.
    const assignedItem = await api.createItem(token, {
      name: `${runTag} assigned label item`,
      quantity: 1,
      location_id: labelStorageId,
    });
    assignedItemId = assignedItem.id;
    const archivedLabelItem = await api.createItem(token, {
      name: `${runTag} archived label item`,
      quantity: 1,
      location_id: labelStorageId,
    });
    archivedLabelItemId = archivedLabelItem.id;
    const labels = await api.generateLabels(token, 2, "PHL");
    [assignedLabel, archivedLabel] = labels;
    await assignLabel(assignedLabel.short_code, assignedItemId);
    await assignLabel(archivedLabel.short_code, archivedLabelItemId);
    await api.deleteItem(token, archivedLabelItemId);

    // Archived locations with a short and a long name: one table sizes every
    // row, so the long name must not push the short row's Restore away.
    const shortName = `Z_Test Phone ${runTag} plain`;
    const longName = `Z_Test Phone ${runTag} IndustrialControllerReplacementModule`;
    plainArchivedId = (
      await api.createStorage(token, {
        name: shortName,
        location_type: "SHELF",
      })
    ).id;
    longArchivedId = (
      await api.createStorage(token, {
        name: longName,
        location_type: "SHELF",
      })
    ).id;
    await archiveStorage(plainArchivedId);
    await archiveStorage(longArchivedId);
    archivedNames = [shortName, longName];

    // A batch received through a document: batch numbers only exist on stock
    // quants, so this is the door the product itself offers.
    lotShelfId = (
      await api.createStorage(token, {
        name: `Z_Test Phone Lot ${runTag}`,
        location_type: "SHELF",
      })
    ).id;
    const supplier = await api.createPartner(token, {
      name: `E2E-Phone Lot supplier ${runTag}`,
      type: "SUPPLIER",
    });
    productName = `E2E-Phone Lot product ${runTag}`;
    const template = await api.createProductTemplate(token, {
      name: productName,
    });
    lotBatch = `SIL-2027/08-A-${runTag.slice(-6)}`;
    const doc = await api.createDocument(token, {
      type: "IN",
      partner_id: supplier.id,
      target_location_id: lotShelfId,
      lines: [
        {
          product_template_id: template.id,
          expected_quantity: 5,
          batch_number: lotBatch,
          expiry_date: EXPIRY_ISO,
        },
      ],
    });
    await api.confirmDocument(token, doc.id);
    await api.completeDocument(token, doc.id);
    const lotsResponse = await ctx.get("/api/v1/stock-lots?limit=500", {
      headers: headers(),
    });
    const lots = (await lotsResponse.json()).items as Array<{
      id: string;
      name: string;
    }>;
    lotId = lots.find((lot) => lot.name === lotBatch)?.id ?? "";
    expect(lotId, "the received batch is listed").not.toBe("");

    // One purchase-order template so its editor renders the same shared
    // preview on a second page that offers it. A copy of the module's own
    // standard layout carries the real header and codes the preview scales.
    const listResponse = await ctx.get(
      "/api/v1/purchase-orders/templates?limit=50",
      { headers: headers() },
    );
    let source = (
      (await listResponse.json()) as {
        items: Array<{
          body_html: string;
          document_type: string;
        }>;
      }
    ).items.find((template) => template.body_html);
    if (!source) {
      const seededResponse = await ctx.post(
        "/api/v1/purchase-orders/templates/seed-defaults",
        { headers: headers(), data: {} },
      );
      const seeded = (await seededResponse.json()) as Array<{
        body_html: string;
        document_type: string;
      }>;
      source = seeded[0];
    }
    if (!source) throw new Error("No purchase-order layout to copy");
    poTemplateName = `E2E-Phone preview ${runTag}`;
    const createdTemplate = await ctx.post(
      "/api/v1/purchase-orders/templates",
      {
        headers: headers(),
        data: {
          module: "purchase_orders",
          name: poTemplateName,
          document_type: source.document_type,
          body_html: source.body_html,
        },
      },
    );
    expect(createdTemplate.ok(), await createdTemplate.text()).toBeTruthy();
    poTemplateId = (await createdTemplate.json()).id;
  });

  test.afterAll(async () => {
    for (const [label, item] of [
      [assignedLabel, assignedItemId],
      [archivedLabel, archivedLabelItemId],
    ] as const) {
      if (label) await unassignLabel(label.short_code).catch(() => {});
      if (item) await api.deleteItem(token, item).catch(() => {});
      if (label) await api.deleteLabel(token, label.id).catch(() => {});
    }
    for (const id of [plainArchivedId, longArchivedId, lotShelfId]) {
      if (!id) continue;
      await unarchiveStorage(id).catch(() => {});
      await api.deleteStorage(token, id).catch(() => {});
    }
    if (poTemplateId) {
      await ctx.delete(`/api/v1/purchase-orders/templates/${poTemplateId}`, {
        headers: headers(),
      });
    }
  });

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: WIDTH, height: 844 });
  });

  test("the scan screen's More sheet opens above a running camera", async ({
    page,
    authenticatedPage,
    camera: _camera,
  }) => {
    void authenticatedPage;
    await page.goto("/inventory/scan");
    await expect(page.locator("#qr-reader video")).toBeVisible({
      timeout: 15000,
    });
    await expectMoreSheetAboveScanner(page);
  });

  test("the scan screen's More sheet opens above a blocked camera", async ({
    page,
    authenticatedPage,
  }) => {
    void authenticatedPage;
    // The QA phone meets the sheet in this state: the camera is refused, and
    // the error panel is the element that takes the sheet's tap when the
    // scanner paints over it.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: () =>
            Promise.reject(
              new DOMException("Permission denied", "NotAllowedError"),
            ),
          enumerateDevices: async () => [
            {
              deviceId: "blocked",
              kind: "videoinput",
              label: "Blocked camera",
              groupId: "blocked",
            },
          ],
          addEventListener: () => {},
          removeEventListener: () => {},
        },
      });
    });
    await page.goto("/inventory/scan");
    await expect(
      page.getByRole("heading", { name: "Camera error" }),
    ).toBeVisible({ timeout: 15000 });
    await expectMoreSheetAboveScanner(page);
  });

  test("the scan screen's More sheet opens above a camera that is not started", async ({
    page,
    authenticatedPage,
  }) => {
    void authenticatedPage;
    // A wide screen waits for the reader to start the camera; narrowing the
    // window after the page has rendered keeps that state at the phone's
    // width, where the module bar appears.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/inventory/scan");
    await expect(
      page.getByRole("heading", { name: "Desktop Mode" }),
    ).toBeVisible({ timeout: 15000 });
    await page.setViewportSize({ width: WIDTH, height: 844 });
    await expectMoreSheetAboveScanner(page);
  });

  test("the label pool shows an in-use and an archived label inside 390 px, and offers to free one in its preview", async ({
    page,
    authenticatedPage,
  }) => {
    void authenticatedPage;
    await page.goto("/inventory/labels");

    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      for (const [label, status] of [
        [assignedLabel, "In use"],
        [archivedLabel, "Archived"],
      ] as const) {
        const row = page
          .getByTestId("label-phone-row")
          .filter({ hasText: label.short_code });
        await expect(row).toBeVisible({ timeout: 15000 });
        await expect(row.getByText(status, { exact: true })).toBeVisible();
        expectInsideViewport(
          await row.getByText(status, { exact: true }).boundingBox(),
          `the ${status} label's state at ${width}px`,
          width,
        );
      }

      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        ),
      ).toBeLessThanOrEqual(0);
    }

    await page
      .getByRole("button", { name: assignedLabel.short_code, exact: true })
      .click();
    await page
      .getByRole("button", { name: `Actions for ${assignedLabel.short_code}` })
      .click();
    const free = page.getByRole("button", { name: "Free label" });
    await expect(free).toBeVisible();
    expectInsideViewport(await free.boundingBox(), "the way to free it", 360);
  });

  test("archived locations show their whole name and Restore inside 390 px", async ({
    page,
    authenticatedPage,
  }) => {
    void authenticatedPage;
    await page.goto("/inventory/locations/archived");

    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      for (const name of archivedNames) {
        const card = page
          .getByTestId("archived-storage-card")
          .filter({ hasText: name });
        await expect(card).toBeVisible({ timeout: 15000 });
        await expect(card.getByText(name, { exact: true })).toBeVisible();
        const restore = card.getByRole("button", {
          name: `Restore ${name}`,
        });
        await expect(restore).toBeVisible();
        expectInsideViewport(
          await restore.boundingBox(),
          `Restore at ${width}px`,
          width,
        );
      }

      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        ),
      ).toBeLessThanOrEqual(0);
    }
  });

  test("the batch list keeps the batch number whole and its columns on screen", async ({
    page,
    authenticatedPage,
  }) => {
    void authenticatedPage;
    // English writes its dates by the organization's country, which every spec
    // on the stack shares; this page reads the one EXPIRY_LABEL is written for.
    await page.route("**/api/v1/organizations/my", async (route) => {
      const response = await route.fetch();
      const organization = (await response.json()) as Record<string, unknown>;
      await route.fulfill({
        response,
        json: { ...organization, country: "US" },
      });
    });
    await page.goto("/inventory/lots");

    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      const card = page.getByTestId("lot-card").filter({ hasText: lotBatch });
      await expect(card).toBeVisible({ timeout: 15000 });
      const code = card.getByRole("link", { name: lotBatch });
      await expectOneLine(code);
      await expect(card.getByText(productName)).toBeVisible();
      await expect(card.getByText(EXPIRY_LABEL)).toBeVisible();
      await expect(card.getByText("5 pcs.")).toBeVisible();
      expectInsideViewport(
        await card
          .getByRole("button", { name: `Actions for batch ${lotBatch}` })
          .boundingBox(),
        `the batch's actions at ${width}px`,
        width,
      );

      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        ),
      ).toBeLessThanOrEqual(0);
    }
  });

  test("the three catalogue lists fit a Polish and a German phone", async ({
    page,
    authenticatedPage,
  }) => {
    void authenticatedPage;

    // The signed-in account's language is shared by every worker of the suite,
    // so a test that wrote it would translate the pages another test is
    // reading. The shell takes its language from `/auth/me`; this page gets an
    // answer that names the language under test while the account keeps its
    // own. A new document asks again and takes the language set here.
    const language = { current: "pl" as "pl" | "de" };
    await page.route("**/api/v1/auth/me", async (route) => {
      const response = await route.fetch();
      const user = (await response.json()) as Record<string, unknown>;
      await route.fulfill({
        response,
        json: { ...user, preferred_language: language.current },
      });
    });

    const words = {
      pl: {
        inUse: "W użyciu",
        archived: "Zarchiwizowana",
        restore: (name: string) => `Przywróć ${name}`,
        active: "Aktywna",
        expiry: "Ważne do",
        actions: (name: string) => `Akcje dla partii ${name}`,
        quantity: "5 szt.",
        date: new Intl.DateTimeFormat("pl", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
        }).format(EXPIRY),
      },
      de: {
        inUse: "In Verwendung",
        archived: "Archiviert",
        restore: (name: string) => `${name} wiederherstellen`,
        active: "Aktiv",
        expiry: "Haltbar bis",
        actions: (name: string) => `Aktionen für Charge ${name}`,
        quantity: "5 Stk.",
        date: new Intl.DateTimeFormat("de", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
        }).format(EXPIRY),
      },
    } as const;

    for (const current of ["pl", "de"] as const) {
      language.current = current;
      const text = words[current];
      await page.setViewportSize({ width: WIDTH, height: 844 });

      // The label pool: one label in use, one on a deleted product.
      await page.goto("/inventory/labels");
      for (const width of [WIDTH, 360]) {
        await page.setViewportSize({ width, height: 844 });
        for (const [label, status] of [
          [assignedLabel, text.inUse],
          [archivedLabel, text.archived],
        ] as const) {
          const row = page
            .getByTestId("label-phone-row")
            .filter({ hasText: label.short_code });
          await expect(row).toBeVisible({ timeout: 15000 });
          await expect(
            row.getByText(label.short_code, { exact: true }),
          ).toBeVisible();
          await expect(row.getByText(status, { exact: true })).toBeVisible();
          expectInsideViewport(
            await row.getByText(status, { exact: true }).boundingBox(),
            `the ${current} ${status} label's state at ${width}px`,
            width,
          );
        }
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth,
          ),
        ).toBeLessThanOrEqual(0);
      }

      // Archived locations: a short name and one too long for the table.
      await page.goto("/inventory/locations/archived");
      for (const width of [WIDTH, 360]) {
        await page.setViewportSize({ width, height: 844 });
        for (const name of archivedNames) {
          const card = page
            .getByTestId("archived-storage-card")
            .filter({ hasText: name });
          await expect(card).toBeVisible({ timeout: 15000 });
          await expect(card.getByText(name, { exact: true })).toBeVisible();
          const restore = card.getByRole("button", {
            name: text.restore(name),
          });
          await expect(restore).toBeVisible();
          expectInsideViewport(
            await restore.boundingBox(),
            `the ${current} Restore at ${width}px`,
            width,
          );
        }
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth,
          ),
        ).toBeLessThanOrEqual(0);
      }

      // The batch list: number unbroken, product, state, expiry, quantity.
      await page.goto("/inventory/lots");
      for (const width of [WIDTH, 360]) {
        await page.setViewportSize({ width, height: 844 });
        const card = page.getByTestId("lot-card").filter({ hasText: lotBatch });
        await expect(card).toBeVisible({ timeout: 15000 });
        const code = card.getByRole("link", { name: lotBatch });
        await expectOneLine(code);
        await expect(card.getByText(productName)).toBeVisible();
        await expect(
          card.getByText(text.active, { exact: true }),
        ).toBeVisible();
        await expect(card.getByText(text.quantity)).toBeVisible();
        await expect(
          card.getByText(`${text.expiry} ${text.date}`),
        ).toBeVisible();
        const action = card.getByRole("button", {
          name: text.actions(lotBatch),
        });
        await expect(action).toBeVisible();
        expectInsideViewport(
          await action.boundingBox(),
          `the ${current} batch's action at ${width}px`,
          width,
        );
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth,
          ),
        ).toBeLessThanOrEqual(0);
      }
    }
  });

  test("the built-in template preview scales the whole A4 sheet to the frame", async ({
    page,
    authenticatedPage,
  }) => {
    void authenticatedPage;
    await page.goto("/warehouse/templates");
    await page
      .getByRole("button", { name: "See the built-in layouts" })
      .click();

    await expectSheetFits(page, "the built-in layout");
  });

  test("a purchase-order template's editor scales the same sheet", async ({
    page,
    authenticatedPage,
  }) => {
    void authenticatedPage;
    await page.goto("/purchase-orders/templates");
    await page
      .getByRole("button", { name: poTemplateName, exact: true })
      .click();
    await page.getByRole("button", { name: "Show preview" }).click();

    await expectSheetFits(page, "the purchase-order layout");
  });

  test("the preview fits a Polish and a German phone", async ({
    page,
    authenticatedPage,
  }) => {
    void authenticatedPage;
    // The sheet is rendered in the reader's language, and its header and
    // labels are longer in Polish and German than in English. The preview
    // request carries the language; the account keeps its own, so the pages
    // other tests read stay English.
    const language = { current: "pl" as "pl" | "de" };
    for (const path of [
      "**/api/v1/warehouse/templates/preview",
      "**/api/v1/purchase-orders/templates/preview",
    ]) {
      await page.route(path, (route) =>
        route.continue({
          headers: {
            ...route.request().headers(),
            "accept-language": language.current,
          },
        }),
      );
    }

    await page.setViewportSize({ width: WIDTH, height: 844 });
    for (const current of ["pl", "de"] as const) {
      language.current = current;

      await page.goto("/warehouse/templates");
      await page
        .getByRole("button", { name: "See the built-in layouts" })
        .click();
      const sheet = await expectSheetFits(
        page,
        `the ${current} built-in layout`,
      );
      // The frame answered in the language asked for, not the account's.
      await expect(sheet.locator("body")).toContainText(
        current === "pl" ? "Przyjęcie" : "Wareneingang",
      );

      await page.goto("/purchase-orders/templates");
      await page
        .getByRole("button", { name: poTemplateName, exact: true })
        .click();
      await page.getByRole("button", { name: "Show preview" }).click();
      await expectSheetFits(page, `the ${current} purchase-order layout`);
    }
  });

  test("the batch page names its product, linked to the product's stock", async ({
    page,
    authenticatedPage,
  }) => {
    void authenticatedPage;
    await page.goto(`/inventory/lots/${lotId}`);

    const product = page.getByRole("link", { name: productName });
    await expect(product).toBeVisible({ timeout: 15000 });
    await expect(product).toBeInViewport();
    await expect(product).toHaveAttribute(
      "href",
      /\/inventory\/stock\?template=/,
    );
  });

  test("a refused webhook address is scrolled into view and focused", async ({
    page,
    authenticatedPage,
  }) => {
    void authenticatedPage;
    await page.goto("/settings/webhooks");
    await page.getByRole("button", { name: "Add webhook" }).first().click();

    await page.getByLabel("Name").fill("Home Assistant");
    await page
      .getByLabel("Target URL")
      .fill("http://192.168.1.20:8123/api/webhook/spizarnia");
    await page.getByRole("checkbox").first().check();

    // Both widths the form is read at: the phone, where the field starts
    // above the sheet's scroll area, and the desktop, where the QA walk saw
    // the reason half cut under the dialog header.
    for (const width of [390, 1440]) {
      await page.setViewportSize({
        width,
        height: width === 390 ? 844 : 900,
      });
      // Put the sheet where a thumb leaves it after filling the form: at the
      // bottom, with the URL field above the scroll area.
      const body = page.locator("form > div.overflow-y-auto").first();
      await body.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      await page.getByRole("button", { name: "Save" }).click();

      const refusal = page.getByRole("alert");
      await expect(refusal, `${width}px`).toBeVisible({ timeout: 15000 });
      await expect(refusal, `${width}px`).toBeInViewport();
      await expect(page.getByLabel("Target URL"), `${width}px`).toBeFocused();
      await expect(
        page.getByLabel("Target URL"),
        `${width}px`,
      ).toBeInViewport();
    }
  });

  test("a refused address in the edit sheet is scrolled into view and focused", async ({
    page,
    authenticatedPage,
  }) => {
    void authenticatedPage;
    const name = `${runTag} edit refusal`;
    const webhook = await api.createWebhook(token, {
      name,
      url: "https://example.com/edit-refusal",
      event_types: ["item.created"],
      is_active: true,
    });
    try {
      await page.goto("/settings/webhooks");
      const edit = page.getByRole("button", { name: `Edit ${name}` });
      await expect(edit).toBeVisible({ timeout: 15000 });
      await edit.click();

      const dialog = page.locator('[role="dialog"]');
      await expect(dialog).toBeVisible({ timeout: 15000 });
      const url = dialog.getByLabel("Target URL");
      await url.fill("http://192.168.1.20:8123/api/webhook/spizarnia");

      const body = dialog.locator("form > div.overflow-y-auto").first();
      await body.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      await dialog.getByRole("button", { name: "Save" }).click();

      const refusal = dialog.getByRole("alert");
      await expect(refusal).toBeVisible({ timeout: 15000 });
      await expect(refusal).toBeInViewport();
      await expect(url).toBeFocused();
      await expect(url).toBeInViewport();
    } finally {
      await api.deleteWebhook(token, webhook.id).catch(() => {});
    }
  });

  test("the public attestation error screen's Home loads the application", async ({
    page,
    authenticatedPage,
  }) => {
    void authenticatedPage;
    // What a deploy behind an open tab does to the lazily loaded page.
    await page.route("**/AttestationPublicPage*", (route) => route.abort());
    await page.goto("/public/attestation/phone-faults");

    const home = page.getByRole("link", { name: "Go Home" });
    await expect(home).toBeVisible({ timeout: 15000 });
    await expect(home).toHaveAttribute("href", "/");

    await home.click();
    await expect(page).toHaveURL(/\/$/);
    // The application shell, which only the app tree draws — the public tree
    // has no header. Waiting for it, rather than for the 404 to be absent,
    // also catches the old client-side push before that screen paints.
    await expect(page.getByRole("banner")).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("404 Not Found")).toHaveCount(0);
  });
});
