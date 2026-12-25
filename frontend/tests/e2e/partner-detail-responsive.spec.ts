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
const PHONE = "+48 123 456 789";
// A first word wider than the space the label leaves for the value.
const LONG_STREET = "Konstantynopolitanczykowianeczkowskiego-Nadwarciańska 1";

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
      phone: PHONE,
      website: LONG_WEBSITE,
      address: { street: LONG_STREET, city: "Warsaw" },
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

  test("long contact details wrap inside the sheet, beside their icons, at 390px", async ({
    page,
    authenticatedPage,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/partners");
    await page
      .waitForLoadState("networkidle", { timeout: 15000 })
      .catch(() => {});

    await page
      .getByPlaceholder(/^(Search by name|Name, code)/)
      .fill(partnerName);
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
      sheet.getByText(LONG_STREET),
    ];
    for (const value of values) {
      await expect(value).toBeVisible({ timeout: 10000 });
      const box = (await value.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(
        sheetBox.x + sheetBox.width + 1,
      );
    }

    // Each icon shares its line with the start of its value, one gap before it.
    const contacts = [
      sheet.getByRole("link", { name: LONG_EMAIL }),
      sheet.getByRole("link", { name: PHONE }),
      sheet.getByRole("link", { name: LONG_WEBSITE }),
      sheet.locator("span:has(> svg)").filter({ hasText: LONG_STREET }),
    ];
    for (const contact of contacts) {
      const { sharesLine, gap } = await contact.evaluate((el) => {
        const icon = el.querySelector("svg")!.getBoundingClientRect();
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let text = walker.nextNode()!;
        while (!text.textContent!.trim()) text = walker.nextNode()!;
        const start = text.textContent!.search(/\S/);
        const range = document.createRange();
        range.setStart(text, start);
        range.setEnd(text, start + 1);
        const first = range.getBoundingClientRect();
        return {
          sharesLine: first.top < icon.bottom && first.bottom > icon.top,
          gap: first.left - icon.right,
        };
      });
      expect(sharesLine).toBe(true);
      expect(gap).toBeCloseTo(4, 0);
    }
  });
});
