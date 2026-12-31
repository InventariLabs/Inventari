import type { APIRequestContext, Browser, Page } from "@playwright/test";

import { test, expect } from "./fixtures/auth";
import { ApiHelper, cookieValue } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

const OUTSIDER_EMAIL = "e2e-second-organization@example.com";
const OUTSIDER_PASSWORD = "Second-Org-123";

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** One product, partner and completed document, all carrying `uid` or `side`. */
interface Records {
  storageId: string;
  itemId: string;
  itemName: string;
  movedName: string;
  partnerId: string;
  partnerName: string;
  documentId: string;
}

async function seedRecords(
  api: ApiHelper,
  token: string,
  side: string,
  uid: string,
): Promise<Records> {
  const storage = await api.createStorage(token, {
    name: `E2E-Iso-${side}-Storage-${uid}`,
  });
  const itemName = `E2E-Iso-${side}-Item-${uid}`;
  const item = await api.createItem(token, {
    name: itemName,
    quantity: 3,
    unit: "pcs",
    location_id: storage.id,
  });
  const partnerName = `E2E-Iso-${side}-Partner-${uid}`;
  const partner = await api.createPartner(token, {
    name: partnerName,
    type: "CUSTOMER",
  });
  // The history lists what moved, so the document is carried through.
  const movedName = `E2E-Iso-${side}-Moved-${uid}`;
  const document = await api.createIntDocumentWithStock(token, {
    source_location_id: storage.id,
    target_location_id: storage.id,
    lines: [{ name: movedName, expected_quantity: 1 }],
  });
  await api.confirmDocument(token, document.id);
  await api.completeDocument(token, document.id);
  return {
    storageId: storage.id,
    itemId: item.id,
    itemName,
    movedName,
    partnerId: partner.id,
    partnerName,
    documentId: document.id,
  };
}

async function removeRecords(api: ApiHelper, token: string, records: Records) {
  for (const item of await api.listItems(
    token,
    `location_id=${records.storageId}`,
  )) {
    await api.deleteItem(token, item.id).catch(() => {});
  }
  await api.deletePartner(token, records.partnerId).catch(() => {});
  await api.deleteStorage(token, records.storageId).catch(() => {});
}

/**
 * The token of an account in an organization of its own. The first run creates
 * it the way a stranger gets one: a request the operator approves.
 */
async function secondOrganization(
  request: APIRequestContext,
  api: ApiHelper,
  operatorToken: string,
): Promise<string> {
  const signIn = () =>
    request.post("/api/v1/auth/login", {
      form: { username: OUTSIDER_EMAIL, password: OUTSIDER_PASSWORD },
    });
  let response = await signIn();
  if (!response.ok()) {
    const asked = await request.post("/api/v1/auth/registration-request", {
      data: { email: OUTSIDER_EMAIL, full_name: "Second Organization" },
    });
    expect(asked.ok(), await asked.text()).toBe(true);
    const listed = await request.get(
      "/api/v1/auth/registration-requests?limit=200",
      { headers: bearer(operatorToken) },
    );
    const { items } = (await listed.json()) as {
      items: Array<{ id: string; email: string }>;
    };
    const pending = items.find((one) => one.email === OUTSIDER_EMAIL);
    expect(pending, "the request for an account is listed").toBeTruthy();
    const approved = await request.post(
      `/api/v1/auth/registration-requests/${pending!.id}/approve`,
      { headers: bearer(operatorToken) },
    );
    expect(approved.ok(), await approved.text()).toBe(true);
    const completed = await request.post("/api/v1/auth/register-complete", {
      data: {
        token: (await approved.json()).registration_token,
        password: OUTSIDER_PASSWORD,
      },
    });
    expect(completed.ok(), await completed.text()).toBe(true);
    response = await signIn();
  }
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).access_token;
}

/** A page of its own, signed in to the second organization. */
async function outsiderPage(browser: Browser, baseURL: string) {
  const context = await browser.newContext({ baseURL });
  const login = await context.request.post("/api/v1/auth/login", {
    form: { username: OUTSIDER_EMAIL, password: OUTSIDER_PASSWORD },
  });
  expect(login.ok(), await login.text()).toBe(true);
  // The login sets the refresh cookie on the context the page shares.
  await cookieValue(context.request, "refresh_token");
  return { context, page: await context.newPage() };
}

test.describe("Multi-tenant — data isolation between organizations", () => {
  // One worker: the second account is created once.
  test.describe.configure({ mode: "serial" });

  let api: ApiHelper;
  let ownerToken: string;
  let outsiderToken: string;
  let owned: Records;
  let outsiders: Records;
  // In every name of both organizations, so one search matches both sides.
  const uid = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;

  test.beforeAll(async ({ playwright, baseURL }) => {
    const request = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(request);
    ownerToken = (await api.login(ADMIN_EMAIL, ADMIN_PASSWORD)).access_token;
    await api.enableAllModules(ownerToken);

    outsiderToken = await secondOrganization(request, api, ownerToken);
    await api.completeOnboarding(outsiderToken);
    await api.enableAllModules(outsiderToken);
    await api.setUserLanguage(outsiderToken, "en");

    owned = await seedRecords(api, ownerToken, "A", uid);
    outsiders = await seedRecords(api, outsiderToken, "B", uid);
  });

  test.afterAll(async () => {
    if (owned) await removeRecords(api, ownerToken, owned);
    if (outsiders) await removeRecords(api, outsiderToken, outsiders);
  });

  // The control for the tests below: these lists and addresses do show the
  // records to the organization that has them.
  test("the owner sees its product, partner and document", async ({
    page,
    authenticatedPage,
  }) => {
    await page.goto(`/inventory/items?search=${uid}`);
    await expect(
      page.getByTestId("item-name").filter({ hasText: owned.itemName }),
    ).toBeVisible();
    await page.goto(`/inventory/items/${owned.itemId}`);
    await expect(page.getByText(owned.itemName).first()).toBeVisible();

    await page.goto(`/partners?search=${uid}`);
    await expect(page.getByText(owned.partnerName).first()).toBeVisible();
    await page.goto(`/partners/${owned.partnerId}`);
    await expect(page.getByText(owned.partnerName).first()).toBeVisible();

    await page.goto("/warehouse/history");
    await expect(
      page.locator(`a[href$="/warehouse/documents/${owned.documentId}"]`),
    ).toBeVisible();
    await page.goto(`/warehouse/documents/${owned.documentId}`);
    await expect(page.getByText(owned.movedName).first()).toBeVisible();
  });

  const kinds = [
    {
      kind: "product",
      api: "/api/v1/items",
      id: (records: Records) => records.itemId,
      list: `/inventory/items?search=${uid}`,
      ownRow: (page: Page) =>
        page.getByTestId("item-name").filter({ hasText: outsiders.itemName }),
      address: () => `/inventory/items/${owned.itemId}`,
      refusal: "This product no longer exists, or you have no access to it.",
    },
    {
      kind: "partner",
      api: "/api/v1/partners",
      id: (records: Records) => records.partnerId,
      list: `/partners?search=${uid}`,
      ownRow: (page: Page) => page.getByText(outsiders.partnerName).first(),
      address: () => `/partners/${owned.partnerId}`,
      refusal: "Partner not found",
    },
    {
      kind: "document",
      api: "/api/v1/warehouse/documents",
      id: (records: Records) => records.documentId,
      list: "/warehouse/history",
      ownRow: (page: Page) =>
        page.locator(`a[href$="/warehouse/documents/${outsiders.documentId}"]`),
      address: () => `/warehouse/documents/${owned.documentId}`,
      refusal: "Document not found",
    },
  ];

  for (const record of kinds) {
    test(`a second organization cannot list, open or fetch the first's ${record.kind}`, async ({
      browser,
      baseURL,
      request,
    }) => {
      const { context, page } = await outsiderPage(browser, baseURL!);
      const theirs = record.id(owned);
      const listed = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === record.api && response.ok(),
      );
      await page.goto(record.list);
      await listed;
      // Its own record is drawn, so the list has loaded.
      await expect(record.ownRow(page)).toBeVisible();
      await expect(
        page.getByText(/E2E-Iso-A-/),
        "nothing of the first organization is listed",
      ).toHaveCount(0);
      await expect(page.locator(`a[href*="${theirs}"]`)).toHaveCount(0);

      await page.goto(record.address());
      await expect(page.getByText(record.refusal)).toBeVisible();
      await expect(page.getByText(/E2E-Iso-A-/)).toHaveCount(0);

      const list = await request.get(`${record.api}?limit=200`, {
        headers: bearer(outsiderToken),
      });
      expect(list.ok()).toBe(true);
      const ids = (
        (await list.json()) as { items: Array<{ id: string }> }
      ).items.map((row) => row.id);
      expect(ids).toContain(record.id(outsiders));
      expect(ids).not.toContain(theirs);
      const fetched = await request.get(`${record.api}/${theirs}`, {
        headers: bearer(outsiderToken),
      });
      expect(fetched.status(), await fetched.text()).toBe(404);
      await context.close();
    });
  }
});
