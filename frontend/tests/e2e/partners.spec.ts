import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

/**
 * The list shows one page by name, and the stack may hold any number of
 * partners that sort before this file's: a partner is looked up by its name.
 */
async function searchFor(page: Page, name: string) {
  await page.getByPlaceholder(/^(Search by name|Name, code)/).fill(name);
}

test.describe("Partners — CRUD flow", () => {
  let api: ApiHelper;
  let token: string;
  let seedPartnerId: string;
  const seedName = `E2E-Partner-Seed-${crypto.randomUUID()}`;

  test.beforeAll(async ({ playwright, baseURL }) => {
    const requestContext = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(requestContext);
    const authData = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    token = authData.access_token;
    await api.enableAllModules(token);

    // Every partner this file creates carries a UUID, so no earlier run's
    // can block it. It does not delete every "E2E-" partner here first: with the file running in
    // two workers at once, that would take the other worker's seed out from under
    // its list, and the suppliers other specs had just made.
    const partner = await api.createPartner(token, {
      name: seedName,
      type: "supplier",
      email: "e2e-seed@example.com",
    });
    seedPartnerId = partner.id;
  });

  test.afterAll(async () => {
    if (token && seedPartnerId) {
      await api.deletePartner(token, seedPartnerId).catch(() => {});
    }
  });

  test.beforeEach(async ({ page, authenticatedPage }) => {
    await page.goto("/partners");
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});
  });

  test("has add partner button", async ({ page, authenticatedPage }) => {
    const createBtn = page
      .getByRole("button", {
        name: /partner created|add partner|new partner|create|dodaj/i,
      })
      .first();
    await expect(createBtn).toBeVisible({ timeout: 10000 });
  });

  test("seeded partner is visible in list", async ({
    page,
    authenticatedPage,
  }) => {
    await searchFor(page, seedName);
    await expect(page.getByText(seedName).first()).toBeVisible({
      timeout: 15000,
    });
  });

  test("lists partner entries", async ({ page, authenticatedPage }) => {
    // Reload to ensure fresh data from API is rendered
    await page.reload();
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});
    await searchFor(page, seedName);
    await expect(page.getByText(seedName).first()).toBeVisible({
      timeout: 15000,
    });
  });

  test("deactivates a partner", async ({ page, authenticatedPage }) => {
    const delName = `E2E-Partner-Del-${crypto.randomUUID()}`;
    const partner = await api.createPartner(token, {
      name: delName,
      type: "supplier",
      email: "del@example.com",
    });

    await page.goto("/partners");
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});

    try {
      await searchFor(page, delName);
      await expect(page.getByText(delName).first()).toBeVisible({
        timeout: 10000,
      });

      await page
        .getByRole("row")
        .filter({ hasText: delName })
        .getByRole("button", { name: /deactivate/i })
        .click();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: /deactivate/i })
        .click();

      // The register lists active partners, so the one just switched off
      // leaves it; the server holds the same answer.
      await expect(page.getByText(delName)).toHaveCount(0, { timeout: 10000 });
      await expect
        .poll(async () => (await api.getPartner(token, partner.id)).is_active)
        .toBe(false);
    } finally {
      // The partner this test made does not outlive a failing check.
      await api.deletePartner(token, partner.id);
    }
  });
});
