import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A reader never reads raw keys because a catalog did not arrive.
 *
 * Each language is a chunk of its own, fetched before the first render, and
 * a browser keeps a failed `import()` failed for the life of the page: asking
 * again returns the same rejection without a request. What the page does
 * next is decided here, under the app's own configuration, on an i18next
 * instance of its own: the rest of the suite shares one that `test/mocks/i18n`
 * has filled with every catalog, and a second `init` on it would inherit them.
 */
const FAILED_FETCH = "Failed to fetch dynamically imported module";

describe("a catalog that does not arrive", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doMock("i18next", async (importOriginal) => {
      const actual = await importOriginal<typeof import("i18next")>();
      return { ...actual, default: actual.default.createInstance() };
    });
  });

  afterEach(() => {
    vi.doUnmock("i18next");
    vi.doUnmock("../locales/pl/common.json");
    vi.doUnmock("../locales/en/common.json");
    window.localStorage.removeItem("i18nextLng");
  });

  // The reader's own catalogue is the one the start path fetches; English is
  // the fallback for the case where that fetch fails, and `initI18n` waits
  // for it before the boot screen would be the only thing left.
  it("gives a reader whose own language failed the English behind it", async () => {
    window.localStorage.setItem("i18nextLng", "pl");
    vi.doMock("../locales/pl/common.json", () => {
      throw new TypeError(FAILED_FETCH);
    });
    const { initI18n, catalogArrived } =
      await vi.importActual<typeof import("../config")>("../config");

    const i18n = await initI18n();

    expect(catalogArrived()).toBe(true);
    expect(i18n.t("errors.reloadPage")).toBe("Reload Page");
  });

  it("reports that nothing arrived when English itself failed", async () => {
    window.localStorage.setItem("i18nextLng", "en");
    vi.doMock("../locales/en/common.json", () => {
      throw new TypeError(FAILED_FETCH);
    });
    const { initI18n, catalogArrived } =
      await vi.importActual<typeof import("../config")>("../config");

    await initI18n();

    expect(catalogArrived()).toBe(false);
  });

  it("reports a catalog that arrived", async () => {
    window.localStorage.setItem("i18nextLng", "pl");
    const { initI18n, catalogArrived } =
      await vi.importActual<typeof import("../config")>("../config");

    const i18n = await initI18n();

    expect(catalogArrived()).toBe(true);
    expect(i18n.t("errors.reloadPage")).toBe("Odśwież stronę");
  });
});
