import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { expectApiOk } from "./helpers/page-load";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

test.describe("Equipment — dashboard", () => {
  test.beforeEach(async ({ page, authenticatedPage }) => {
    await page.goto("/equipment");
  });

  test("has add equipment button or link", async ({
    page,
    authenticatedPage,
  }) => {
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});
    const btn = page
      .getByRole("link", { name: /add/i })
      .or(page.getByRole("button", { name: /add/i }))
      .first();
    await expect(btn).toBeAttached({ timeout: 10000 });
  });
});

test.describe("Equipment — assets & seeding", () => {
  let api: ApiHelper;
  let token: string;
  let assetId: string;
  let storageId: string;
  let categoryId: string;

  test.beforeAll(async ({ playwright, baseURL }) => {
    const requestContext = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(requestContext);
    const authData = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    token = authData.access_token;

    storageId = process.env.E2E_STORAGE_ID || "";
    if (!storageId) {
      const storages = await api.listStorages(token);
      storageId = storages[0]?.id || "";
    }

    // Seeded here rather than in the first test: fullyParallel spreads the
    // tests of one describe across workers, so a fixture built by a sibling
    // test is not guaranteed to exist — or even to be in this worker's
    // module scope — by the time the others run.
    //
    // The category matters: GET /equipment/assets returns only items whose
    // category carries context_tag 'equipment'. Without it the item exists
    // but never reaches the assets list.
    const category = await api.createCategoryIdempotent(token, {
      name: "E2E-Equipment",
      context_tag: "equipment",
    });
    categoryId = category.id;

    const item = await api.createEquipmentItem(token, {
      name: "E2E-Test-Laptop",
      quantity: 1,
      location_id: storageId,
      category_id: categoryId,
    });
    assetId = item.id;
  });

  test.afterAll(async () => {
    if (token && assetId) {
      await api.deleteItem(token, assetId).catch(() => {});
    }
    if (token && categoryId) {
      await api.deleteCategory(token, categoryId).catch(() => {});
    }
  });

  test("asset appears in assets list page", async ({
    page,
    authenticatedPage,
  }) => {
    const loaded = expectApiOk(page, "/api/v1/equipment/assets");
    await page.goto("/equipment/assets");
    await loaded;

    // Searched rather than read off page one: the list is paginated and the
    // seeded asset lands wherever the default sort puts it.
    await page.getByPlaceholder(/search assets/i).fill("E2E-Test-Laptop");
    await expect(page.getByText("E2E-Test-Laptop").first()).toBeVisible({
      timeout: 15000,
    });
  });

  test("navigates to asset detail page", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto("/equipment/assets");
    await page.getByPlaceholder(/search assets/i).fill("E2E-Test-Laptop");
    await page.getByText("E2E-Test-Laptop").first().click({ timeout: 15000 });
    await page.waitForURL(/.*equipment\/[a-f0-9-]+/, { timeout: 10000 });
    // The page the row opens is that asset's: its title is the asset's name.
    await expect(
      page.getByRole("heading", { level: 1, name: "E2E-Test-Laptop" }),
    ).toBeVisible({ timeout: 10000 });
  });

  test("edit equipment page loads (seeded asset)", async ({
    page,
    authenticatedPage,
  }) => {
    expect(
      assetId,
      "assetId set by the beforeAll of this describe",
    ).toBeTruthy();
    await page.goto(`/equipment/${assetId}`);
    await page.getByRole("link", { name: "Edit asset" }).click({
      timeout: 15000,
    });
    await expect(page).toHaveURL(new RegExp(`/equipment/${assetId}/edit$`));
    await expect(page.locator("form").first()).toBeVisible({ timeout: 10000 });
  });
});

test.describe("Equipment — maintenance & templates nav", () => {
  test.beforeEach(async ({ page, authenticatedPage }) => {
    await page.goto("/equipment");
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});
  });

  test("navigates to Templates page", async ({ page, authenticatedPage }) => {
    const templatesLink = page.getByRole("link", { name: /templates/i });
    await expect(templatesLink).toBeVisible({ timeout: 10000 });

    const loaded = expectApiOk(page, "/api/v1/equipment/templates");
    await templatesLink.click();
    await loaded;

    await expect(page.locator("h1").first()).toBeVisible({ timeout: 10000 });
  });

  test("navigates to Assets page via nav", async ({
    page,
    authenticatedPage,
  }) => {
    const nav = page.getByRole("navigation", { name: /module navigation/i });
    await nav.getByRole("link", { name: "Assets", exact: true }).click();
    await page.waitForURL("**/equipment/assets", { timeout: 10000 });
    await expect(page.getByRole("heading").first()).toBeVisible({
      timeout: 10000,
    });
  });

  test("navigates to Attestations page via nav", async ({
    page,
    authenticatedPage,
  }) => {
    const nav = page.getByRole("navigation", { name: /module navigation/i });
    await nav.getByRole("link", { name: "Attestations", exact: true }).click();
    await page.waitForURL("**/equipment/campaigns", { timeout: 10000 });
    await expect(page.getByRole("heading").first()).toBeVisible({
      timeout: 10000,
    });
  });
});

test.describe("Equipment — valuation", () => {
  // The fleet endpoint is cached for 60s org-wide; the summary test may have
  // to wait that cache out (see below), which does not fit the 30s default.
  test.setTimeout(90_000);

  let api: ApiHelper;
  let token: string;
  let assetId: string;
  let storageId: string;

  test.beforeAll(async ({ playwright, baseURL }) => {
    const requestContext = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(requestContext);
    const authData = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    token = authData.access_token;

    storageId = process.env.E2E_STORAGE_ID || "";
    if (!storageId) {
      const storages = await api.listStorages(token);
      storageId = storages[0]?.id || "";
    }

    const cats = await api.listCategories(token);
    const eqCat = cats.find(
      (c: { name: string }) =>
        c.name.toLowerCase().includes("laptop") ||
        c.name.toLowerCase().includes("other equipment"),
    );
    const categoryId = eqCat?.id;

    const item = await api.createEquipmentItem(token, {
      name: "E2E-Valuation-Laptop",
      quantity: 1,
      location_id: storageId,
      purchase_price: 1500.0,
      category_id: categoryId,
      metadata: {
        equipment: {
          equipment_status: "AVAILABLE",
          purchase_date: "2024-01-15",
          serial_number: "E2E-VAL-001",
        },
      },
    });
    assetId = item.id;
  });

  test.afterAll(async () => {
    if (token && assetId) {
      await api.deleteItem(token, assetId).catch(() => {});
    }
  });

  test("dashboard shows fleet valuation widget", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto("/equipment");
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});
    const widget = page.getByText(/fleet valuation|wycena floty/i);
    await expect(widget).toBeVisible({ timeout: 15000 });
  });

  test("fleet valuation totals keep the currency whole at 1440 px in Polish", async ({
    page,
    authenticatedPage,
  }) => {
    void authenticatedPage;
    await page.route("**/api/v1/auth/me", async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: { ...(await response.json()), preferred_language: "pl" },
      });
    });
    await page.route(/\/api\/v1\/organizations\/my$/, async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: { ...(await response.json()), currency: "USD" },
      });
    });
    await page.route(/\/api\/v1\/equipment\/valuation$/, (route) =>
      route.fulfill({
        json: {
          total_purchase_value: 514800,
          total_book_value: "394814.47",
          total_depreciation: "119985.53",
          by_category: [],
          asset_count: 5,
          depreciable_count: 5,
          excluded_count: 0,
        },
      }),
    );

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/equipment");
    await expect(
      page.getByRole("heading", { name: "Wycena floty" }),
    ).toBeVisible({ timeout: 15000 });
    await page.evaluate(() => document.fonts.ready);

    for (const label of ["Wartość zakupu", "Wartość księgowa", "Amortyzacja"]) {
      const value = page
        .getByText(label, { exact: true })
        .locator("xpath=following-sibling::span[1]");
      await expect(value).toContainText("USD");
      const measured = await value.evaluate((element) => {
        const text = element.textContent ?? "";
        const currencyAt = text.indexOf("USD");
        const node = element.firstChild;
        if (!node || node.nodeType !== Node.TEXT_NODE || currencyAt < 0) {
          return { currencyLines: 0, overflows: true, text };
        }
        const range = document.createRange();
        range.setStart(node, currencyAt);
        range.setEnd(node, currencyAt + "USD".length);
        const currencyLines = new Set(
          Array.from(range.getClientRects()).map((rect) =>
            Math.round(rect.top),
          ),
        ).size;
        return {
          currencyLines,
          overflows: element.scrollWidth > element.clientWidth + 1,
          text,
        };
      });
      expect(
        measured.currencyLines,
        `${label} splits the currency code in ${measured.text}`,
      ).toBe(1);
      expect(
        measured.overflows,
        `${label} runs past its tile in ${measured.text}`,
      ).toBe(false);
    }
  });

  test("asset detail shows valuation card", async ({
    page,
    authenticatedPage,
  }) => {
    expect(assetId, "assetId set by an earlier step of this spec").toBeTruthy();
    await page.goto(`/equipment/${assetId}`);
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});
    const valuationHeading = page.getByText(/valuation|wycena/i).first();
    await expect(valuationHeading).toBeVisible({ timeout: 15000 });
  });
});

test.describe("Equipment — checkout from detail header", () => {
  let api: ApiHelper;
  let token: string;
  let assetId: string;
  let storageId: string;

  test.beforeAll(async ({ playwright, baseURL }) => {
    const requestContext = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(requestContext);
    const authData = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    token = authData.access_token;

    storageId = process.env.E2E_STORAGE_ID || "";
    if (!storageId) {
      const storages = await api.listStorages(token);
      storageId = storages[0]?.id || "";
    }
  });

  test.afterAll(async () => {
    if (token && assetId) {
      // The test checks the asset out in the browser; it goes back in before
      // the delete, which an asset on loan refuses.
      for (const a of await api.listItemAssignments(token, assetId)) {
        if (!a.checked_in_at) await api.checkinAsset(token, a.id);
      }
      await api.deleteItem(token, assetId);
    }
  });

  test("checks out an available asset from the detail page header", async ({
    page,
    authenticatedPage,
  }) => {
    expect(
      storageId,
      "storageId set by an earlier step of this spec",
    ).toBeTruthy();
    const item = await api.createEquipmentItem(token, {
      name: "E2E-Header-Checkout-Asset",
      quantity: 1,
      location_id: storageId,
    });
    assetId = item.id;

    await page.goto(`/equipment/${assetId}`);
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});

    // Primary action in the page header (not the Assignments tab).
    await page
      .getByRole("button", { name: /^check out$/i })
      .first()
      .click();

    const modal = page.getByTestId("checkout-modal-card");
    await expect(modal).toBeVisible({ timeout: 10000 });
    await modal.getByPlaceholder(/john smith/i).fill("E2E Header User");
    await modal.getByRole("button", { name: /^check out$/i }).click();

    await expect(modal).not.toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/checked out/i).first()).toBeVisible({
      timeout: 10000,
    });
  });
});

test.describe("Equipment — the holder hands it back", () => {
  let api: ApiHelper;
  let token: string;
  let assetId = "";
  let partnerId = "";
  const name = `E2E-Holder-Asset-${Date.now()}`;

  test.beforeAll(async ({ playwright, baseURL }) => {
    const requestContext = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(requestContext);
    token = (await api.login(ADMIN_EMAIL, ADMIN_PASSWORD)).access_token;
    const storageId =
      process.env.E2E_STORAGE_ID || (await api.listStorages(token))[0]?.id;
    assetId = (
      await api.createEquipmentItem(token, {
        name,
        quantity: 1,
        location_id: storageId,
      })
    ).id;
    // The signed-in user holds it through their partner record alone: the
    // assignment itself names no address.
    partnerId = (
      await api.createPartner(token, {
        name: `E2E Holder ${Date.now()}`,
        type: "EMPLOYEE",
        email: ADMIN_EMAIL,
      })
    ).id;
    await api.checkoutAsset(token, {
      item_id: assetId,
      assignee_partner_id: partnerId,
    });
  });

  test.afterAll(async () => {
    if (assetId) {
      for (const a of await api.listItemAssignments(token, assetId)) {
        if (!a.checked_in_at) await api.checkinAsset(token, a.id);
      }
      await api.deleteItem(token, assetId);
    }
    if (partnerId) await api.deletePartner(token, partnerId);
  });

  test("returns it from the asset page, in the holder's words, on a phone", async ({
    page,
    authenticatedPage,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/equipment/my");
    await page.getByRole("link", { name }).first().click();
    await expect(page).toHaveURL(new RegExp(`/equipment/${assetId}`));

    await page.getByRole("button", { name: /^return$/i }).first().click();
    const dialog = page.getByTestId("checkin-modal-card");
    // The manager's dialog is titled "Return Asset"; the holder's is not.
    await expect(
      dialog.getByRole("heading", { name: "Return asset", exact: true }),
    ).toBeVisible();
    await dialog.getByRole("button", { name: /^return$/i }).click();

    await expect(dialog).not.toBeVisible({ timeout: 15000 });
    await expect(
      page.getByRole("button", { name: /^check out$/i }).first(),
    ).toBeVisible();
  });
});

test.describe("Equipment — an archived asset", () => {
  let api: ApiHelper;
  let token: string;
  let storageId: string;

  test.beforeAll(async ({ playwright, baseURL }) => {
    const requestContext = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(requestContext);
    const authData = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    token = authData.access_token;

    storageId = process.env.E2E_STORAGE_ID || "";
    if (!storageId) {
      const storages = await api.listStorages(token);
      storageId = storages[0]?.id || "";
    }
  });

  test("archived asset detail page offers restore and permanent delete", async ({
    page,
    authenticatedPage,
  }) => {
    expect(
      storageId,
      "storageId set by an earlier step of this spec",
    ).toBeTruthy();
    // Self-contained: creates its own asset, so a retry has one to open.
    const name = `E2E-Archive-Detail-${Date.now()}`;
    const item = await api.createEquipmentItem(token, {
      name,
      quantity: 1,
      location_id: storageId,
    });
    try {
      await api.archiveEquipment(token, item.id);

      await page.goto(`/equipment/${item.id}`);
      // Retiring only sets the status; archiving soft-deletes the asset, and
      // its card stays reachable so it can be brought back or purged: the
      // header trades the everyday actions for Restore and Delete Permanently.
      await expect(page.getByRole("heading", { level: 1, name })).toBeVisible({
        timeout: 15000,
      });
      await expect(page.getByRole("button", { name: "Restore" })).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Delete Permanently" }),
      ).toBeVisible();
      await expect(page.getByRole("button", { name: "Archive" })).toHaveCount(
        0,
      );
    } finally {
      await api.deleteItem(token, item.id).catch(() => {});
    }
  });
});
