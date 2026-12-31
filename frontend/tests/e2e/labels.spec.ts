import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

test.describe("Labels — pool & scanning flow", () => {
  let api: ApiHelper;
  let token: string;
  let seedLabelId: string;
  let seedShortCode: string;

  test.beforeAll(async ({ playwright, baseURL }) => {
    const requestContext = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(requestContext);
    const authData = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    token = authData.access_token;

    const labels = await api.generateLabels(token, 1, "E2E");
    seedLabelId = labels[0].id;
    seedShortCode = labels[0].short_code;
  });

  test.afterAll(async () => {
    if (token && seedLabelId) {
      await api.deleteLabel(token, seedLabelId).catch(() => {});
    }
  });

  test("seeded label is visible in the pool", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto("/inventory/labels");
    await page.waitForLoadState("networkidle").catch(() => {});

    await page.getByRole("tab", { name: "All Statuses" }).click();
    await page.waitForLoadState("networkidle").catch(() => {});

    await expect(page.getByText(seedShortCode)).toBeVisible({ timeout: 15000 });
  });

  test("generates new label(s) via UI button", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto("/inventory/labels");
    await page.waitForLoadState("networkidle").catch(() => {});

    const generateBtn = page
      .getByRole("button", { name: /generate|utwórz/i })
      .first();
    await expect(generateBtn).toBeVisible({ timeout: 10000 });
    await generateBtn.click();

    const dialog = page.locator('[role="dialog"]');
    await expect(dialog).toBeVisible({ timeout: 5000 });

    const input = dialog.locator('input[type="number"]').first();
    await expect(input).toBeVisible({ timeout: 3000 });
    await input.clear();
    await input.fill("1");

    const submitBtn = dialog
      .locator("button")
      .filter({ hasText: /generate|utwórz/i })
      .last();
    const generated = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith("/labels/pool/generate"),
    );
    await submitBtn.click();
    const [label] = (await (await generated).json()) as Array<{
      id: string;
      short_code: string;
    }>;

    await page.getByRole("tab", { name: "All Statuses" }).click();
    await expect(page.getByText(label.short_code)).toBeVisible({
      timeout: 15000,
    });
    await api.deleteLabel(token, label.id);
  });

  test("scan label page shows the seeded code as unassigned", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto(`/labels/scan/${seedShortCode}`);
    await page.waitForLoadState("networkidle").catch(() => {});

    await expect(page.getByTestId("label-short-code")).toHaveText(
      seedShortCode,
      { timeout: 15000 },
    );
    await expect(page.getByText("Unassigned", { exact: true })).toBeVisible();
  });

  test("deletes a label from the pool", async ({ page, authenticatedPage }) => {
    const toDelete = await api.generateLabels(token, 1, "DEL");
    const delCode = toDelete[0].short_code;

    await page.goto("/inventory/labels");
    await page.waitForLoadState("networkidle").catch(() => {});

    await page.getByRole("tab", { name: "All Statuses" }).click();
    await page.waitForLoadState("networkidle").catch(() => {});

    await expect(page.getByText(delCode)).toBeVisible({ timeout: 15000 });

    const labelRow = page
      .locator('[data-testid="label-card"], [data-testid="label-row"]')
      .filter({ hasText: delCode })
      .first();
    await expect(labelRow).toBeVisible({ timeout: 10000 });
    const deleteBtn = labelRow
      .locator('[data-testid="label-delete-btn"]')
      .first();
    await expect(deleteBtn).toBeVisible({ timeout: 5000 });
    await deleteBtn.click();

    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: /confirm|delete|usuń|tak/i })
      .last()
      .click();
    await expect(page.locator("body").getByText(delCode)).toHaveCount(0, {
      timeout: 10000,
    });
  });
});
