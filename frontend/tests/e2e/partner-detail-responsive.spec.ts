import { test, expect } from "./fixtures/auth";
import { ApiHelper } from "./helpers/api";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./fixtures/credentials";

/**
 * The partner sheet measured at a real viewport.
 *
 * Unit tests cannot pin this: JSDOM has no layout, so a class-name assertion
 * passes on a sheet whose scroll body is already wider than the phone. At
 * 390 px a contact line, an e-mail address and a website longer than the
 * sheet must wrap inside it, with nothing cut at the edge.
 */

const LONG_EMAIL = "maximilian.alexander.longname@beta-trading-company.example";
const LONG_WEBSITE =
  "maximilian-alexander-longname.beta-trading-company.example";
const CONTACT_LINE = `Zoe Ui, ${LONG_EMAIL}`;

test.describe("Partners — detail sheet on a phone", () => {
  let api: ApiHelper;
  let token: string;
  let partnerId: string;
  const partnerName = `E2E-Partner-Wrap-${crypto.randomUUID()}`;

  test.beforeAll(async ({ playwright, baseURL }) => {
    const requestContext = await playwright.request.newContext({ baseURL });
    api = new ApiHelper(requestContext);
    const authData = await api.login(ADMIN_EMAIL, ADMIN_PASSWORD);
    token = authData.access_token;

    const partner = await api.createPartner(token, {
      name: partnerName,
      type: "supplier",
      email: LONG_EMAIL,
      website: LONG_WEBSITE,
      contact_person: "Kim",
      // What the partner import writes for a contact person: a line of its
      // own, holding a name and an address that does not fit the sheet.
      notes: `Kim\n${CONTACT_LINE}`,
    });
    partnerId = partner.id;
  });

  test.afterAll(async () => {
    if (token && partnerId) {
      await api.deletePartner(token, partnerId).catch(() => {});
    }
  });

  test("a long note, e-mail and website wrap inside the sheet at 390px", async ({
    page,
    authenticatedPage,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/partners");
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});

    await page.getByPlaceholder(/^Search by name/).fill(partnerName);
    const card = page
      .getByTestId("partner-card")
      .filter({ hasText: partnerName });
    await expect(card).toBeVisible({ timeout: 15000 });
    await card.click();

    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible({ timeout: 10000 });

    // The sheet's scroll body is the box a reader would swipe sideways. It
    // must not be wider than it shows.
    const body = sheet.getByTestId("partner-detail-body");
    const scroll = await body.evaluate((el) => ({
      scroll: el.scrollWidth,
      client: el.clientWidth,
    }));
    expect(scroll.scroll).toBeLessThanOrEqual(scroll.client);

    // Nothing is cut at the edge: every long value ends inside the sheet.
    const sheetBox = (await sheet.boundingBox())!;
    const values = [
      sheet.getByRole("link", { name: LONG_EMAIL }),
      sheet.getByRole("link", { name: LONG_WEBSITE }),
      sheet.getByText(CONTACT_LINE),
    ];
    for (const value of values) {
      await expect(value).toBeVisible({ timeout: 10000 });
      const box = (await value.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(
        sheetBox.x + sheetBox.width + 1,
      );
    }
  });
});
