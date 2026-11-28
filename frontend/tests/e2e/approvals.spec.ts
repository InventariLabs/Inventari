import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

test.describe("Approvals — workflows page & CRUD", () => {
  test.describe.configure({ mode: "serial" });

  let api: ApiHelper;
  let token: string;

  test.beforeAll(async ({ playwright, baseURL }) => {
    const requestContext = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(requestContext);
    const authData = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    token = authData.access_token;

    await api.toggleModule(token, "approvals", true).catch(() => {});

    await api.cleanupApprovals(token);

    const existing = await api.listWorkflows(token);
    for (const w of existing) {
      if (w.name.startsWith("E2E-")) {
        await api.deleteWorkflow(token, w.id).catch(() => {});
      }
    }
  });

  test.beforeEach(async ({ page, authenticatedPage }) => {
    await page.goto("/approvals/workflows");
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});
  });

  test("workflows page loads with Create Workflow button", async ({
    page,
    authenticatedPage,
  }) => {
    const btn = page.getByRole("button", { name: /create workflow/i }).first();
    await expect(btn).toBeVisible({ timeout: 15000 });
  });

  test("navigation bar has Dashboard and Workflows links", async ({
    page,
    authenticatedPage,
  }) => {
    await expect(page.getByRole("link", { name: /dashboard/i })).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByRole("link", { name: /workflows/i })).toBeVisible({
      timeout: 10000,
    });
  });

  test("opens create workflow form", async ({ page, authenticatedPage }) => {
    const createBtn = page
      .getByRole("button", { name: /create workflow/i })
      .first();
    await expect(createBtn).toBeVisible({ timeout: 10000 });
    await createBtn.click();

    await expect(page.getByPlaceholder("e.g. Standard Approval")).toBeVisible({
      timeout: 10000,
    });
  });

  test("creates workflow via UI and verifies in list", async ({
    page,
    authenticatedPage,
  }) => {
    const createBtn = page
      .getByRole("button", { name: /create workflow/i })
      .first();
    await expect(createBtn).toBeVisible({ timeout: 10000 });
    await createBtn.click();

    const nameInput = page.locator('[data-testid="workflow-name-input"]');
    await expect(nameInput).toBeVisible({ timeout: 10000 });

    const name = `E2E-CRUD-${Date.now()}`;
    await nameInput.fill(name);

    // Whose submissions it holds has no default: the save waits for it.
    await page.getByRole("combobox", { name: /who it applies to/i }).click();
    await page.getByRole("option", { name: /^everyone$/i }).click();

    // A new stage names people; this one is left to anyone with the grant.
    await page.getByRole("combobox", { name: /who decides/i }).click();
    await page.getByRole("option", { name: /anyone who may approve/i }).click();

    const submitBtn = page.locator('[data-testid="workflow-submit-btn"]');
    await expect(submitBtn).toBeVisible({ timeout: 5000 });
    await submitBtn.click();

    // A successful save closes the form and lists the workflow; a refused one
    // leaves the form open, which fails here instead of passing unnoticed.
    await expect(nameInput).toBeHidden({ timeout: 10000 });
    await expect(page.getByText(name)).toBeVisible({ timeout: 10000 });

    const workflows = await api.listWorkflows(token);
    const created = workflows.find((w) => w.name === name);
    expect(created, `workflow "${name}" is in the API list`).toBeDefined();
    if (created) {
      await api.deleteWorkflow(token, created.id).catch(() => {});
    }
  });

  test("cancel button discards form", async ({ page, authenticatedPage }) => {
    const createBtn = page
      .getByRole("button", { name: /create workflow/i })
      .first();
    await expect(createBtn).toBeVisible({ timeout: 10000 });
    await createBtn.click();

    const name = `E2E-Cancel-${Date.now()}`;
    await page.getByPlaceholder("e.g. Standard Approval").fill(name);
    await page.getByRole("button", { name: /cancel/i }).click();
    await expect(page.getByPlaceholder("e.g. Standard Approval")).toBeHidden({
      timeout: 10000,
    });

    const workflows = await api.listWorkflows(token);
    const leaked = workflows.find((w) => w.name === name);
    expect(leaked).toBeUndefined();
  });
});

test.describe("Approvals — dashboard", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeEach(async ({ page, authenticatedPage }) => {
    await page.goto("/approvals");
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});
  });

  test("shows the request tabs", async ({ page, authenticatedPage }) => {
    await expect(
      page.getByRole("tab", { name: "All", exact: true }),
    ).toBeVisible({ timeout: 10000 });
    await expect(
      page.getByRole("tab", { name: "Waiting for approval" }),
    ).toBeVisible();
  });

  test("has search input for requests", async ({ page, authenticatedPage }) => {
    await expect(
      page.getByPlaceholder(/search by name, number or type/i),
    ).toBeVisible({
      timeout: 15000,
    });
  });
});
