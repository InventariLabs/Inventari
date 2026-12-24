import { test, expect } from "./fixtures/camera";
import { startSeed, type SeededProduct } from "./helpers/receive-seed";

/**
 * Receiving a delivery with the camera of a phone: "Scan" is in sight before
 * anything is filled in, one opening of the full-screen camera reads the whole
 * delivery, and closing it shows what was read above the untouched form.
 */

// The open camera covers the page: a dialog's width against the window is what
// this scanner is, not a fault of it.
test.use({ hasTouch: true, isMobile: true, measureDialogs: false });
test.setTimeout(90_000);

const WORDS = {
  pl: { scan: "Skanuj", receive: "Przyjmij 5 pozycji", scanner: "Skaner" },
  de: {
    scan: "Scannen",
    receive: "5 Positionen annehmen",
    scanner: "Scanner",
  },
};

const VIDEO = "#qr-reader video";

for (const language of ["pl", "de"] as const) {
  const words = WORDS[language];
  for (const [width, height] of [
    [390, 660],
    [320, 568],
  ]) {
    test.describe(`${language}, ${width}x${height}`, () => {
      test.use({ viewport: { width, height } });

      test("five products are scanned over one camera, from the first screen", async ({
        page,
        camera,
        playwright,
        baseURL,
      }, info) => {
        await page.route("**/api/v1/auth/me", async (route) => {
          const response = await route.fetch();
          await route.fulfill({
            response,
            json: {
              ...(await response.json()),
              preferred_language: language,
            },
          });
        });
        const seed = await startSeed({ playwright }, baseURL, info);
        const products: SeededProduct[] = [];
        for (const label of ["Dates", "Flour", "Sugar", "Honey"])
          products.push(await seed.product(label));
        const perishable = await seed.product("Yoghurt", true);

        await page.goto("/warehouse/receive");
        await expect(page.getByRole("radio").first()).toBeVisible({
          timeout: 30_000,
        });
        const scan = page.getByRole("button", {
          name: words.scan,
          exact: true,
        });
        // Nothing has been scrolled: the whole button is on the first screen
        // and neither the module's bar nor the form covers it.
        await expect(scan).toBeInViewport({ ratio: 1 });
        expect(
          await scan.evaluate((button) => {
            const box = button.getBoundingClientRect();
            return [box.top + 2, box.bottom - 2].every((y) =>
              button.contains(
                document.elementFromPoint(box.left + box.width / 2, y),
              ),
            );
          }),
        ).toBe(true);
        // A narrow bar must not take the room from the icon.
        expect((await scan.locator("svg").boundingBox())?.width).toBe(20);

        await scan.click();
        const scanner = page.getByRole("dialog", { name: words.scanner });
        await expect(page.locator(VIDEO)).toBeVisible({ timeout: 15_000 });
        const box = await scanner.boundingBox();
        expect(box).toMatchObject({ x: 0, y: 0, width, height });

        const { opened } = await camera.streams();

        // No supplier and no place are chosen yet.
        const answer = page.getByTestId("scan-answer");
        for (const product of products) {
          await camera.showEan13(product.barcode);
          await expect(answer).toContainText(product.name, {
            timeout: 20_000,
          });
        }
        await camera.showGs1128(`010${perishable.barcode}10AB12\x1d17271231`);
        await expect(answer).toContainText(perishable.name, {
          timeout: 20_000,
        });
        await expect(answer.getByRole("textbox").first()).toBeVisible();
        await expect(page.locator(VIDEO)).toBeVisible();
        expect(await camera.streams()).toMatchObject({ opened, live: 1 });

        await camera.hide();
        await scanner.getByRole("button").first().click();
        await expect(scanner).toBeHidden();
        for (const product of [...products, perishable])
          await expect(
            page.getByText(product.name, { exact: true }).first(),
          ).toBeAttached();
        await expect(page.getByText(/AB12/).first()).toBeAttached();
        await expect(
          page.getByRole("button", { name: words.receive }),
        ).toBeInViewport({ ratio: 1 });
        await expect(scan).toBeInViewport({ ratio: 1 });
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth,
          ),
        ).toBeLessThanOrEqual(0);
      });
    });
  }
}
