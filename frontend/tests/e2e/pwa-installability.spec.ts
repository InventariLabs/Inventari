import { expect, test } from "./fixtures/base";

/**
 * The install surface is the manifest, not a service worker.
 *
 * Chrome and Edge install a page from its manifest alone; the application
 * registers no worker and keeps no cache. DevTools' own installability check
 * is the same one behind the address-bar Install button, so reading it here
 * catches a broken icon or a start_url the app cannot open without a person
 * clicking through the install dialog.
 */
interface WebAppManifest {
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: string;
  theme_color: string;
  background_color: string;
  icons: { src: string; sizes: string; type: string; purpose?: string }[];
}

test.describe("Inventari installs as an app", () => {
  test("DevTools reports no installability error and nothing is cached", async ({
    page,
    request,
  }) => {
    const response = await request.get("/manifest.webmanifest");
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe(
      "application/manifest+json",
    );

    await page.goto("/");
    const cdp = await page.context().newCDPSession(page);

    const { installabilityErrors } = await cdp.send(
      "Page.getInstallabilityErrors",
    );
    expect(installabilityErrors).toEqual([]);

    const appManifest = await cdp.send("Page.getAppManifest");
    expect(appManifest.url).toContain("/manifest.webmanifest");
    expect(appManifest.errors).toEqual([]);
    const manifest = JSON.parse(appManifest.data ?? "{}") as WebAppManifest;
    expect(manifest).toMatchObject({
      name: "Inventari",
      short_name: "Inventari",
      start_url: "/",
      scope: "/",
      display: "standalone",
      theme_color: "#14b8a6",
      background_color: "#ffffff",
    });
    expect(manifest.icons.map((icon) => icon.sizes)).toEqual(
      expect.arrayContaining(["192x192", "512x512"]),
    );
    expect(
      manifest.icons.some((icon) => icon.purpose?.includes("maskable")),
    ).toBe(true);

    // No worker means no precache and no navigation fallback: the installed
    // window fetches the current document on every open, so a deploy reaches
    // it on the next open rather than after an update check.
    const storage = await page.evaluate(async () => ({
      registrations:
        "serviceWorker" in navigator
          ? (await navigator.serviceWorker.getRegistrations()).length
          : 0,
      controller:
        "serviceWorker" in navigator
          ? navigator.serviceWorker.controller !== null
          : false,
      cacheNames: await caches.keys(),
    }));
    expect(storage).toEqual({
      registrations: 0,
      controller: false,
      cacheNames: [],
    });
  });

  test("the document asks iOS to open the home-screen icon standalone", async ({
    page,
  }) => {
    await page.goto("/login");

    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      "href",
      "/manifest.webmanifest",
    );
    await expect(
      page.locator('meta[name="apple-mobile-web-app-capable"]'),
    ).toHaveAttribute("content", "yes");
    await expect(
      page.locator('meta[name="mobile-web-app-capable"]'),
    ).toHaveAttribute("content", "yes");
    await expect(
      page.locator('meta[name="apple-mobile-web-app-title"]'),
    ).toHaveAttribute("content", "Inventari");
  });
});
