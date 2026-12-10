import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A module's translations are fetched when asked for, in the language being
 * read, and stay with the reader through a change of language.
 *
 * The app's own configuration runs on an i18next instance of its own: the
 * rest of the suite shares one that `test/mocks/i18n` has filled with every
 * catalog.
 */
const POLISH = "../../modules/webhooks/i18n/pl.json";

async function start(language: string) {
  window.localStorage.setItem("i18nextLng", language);
  const config = await vi.importActual<typeof import("../config")>("../config");
  return { ...config, i18n: await config.initI18n() };
}

describe("module catalogs", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doMock("i18next", async (importOriginal) => {
      const actual = await importOriginal<typeof import("i18next")>();
      return { ...actual, default: actual.default.createInstance() };
    });
  });

  afterEach(() => {
    vi.doUnmock("i18next");
    vi.doUnmock(POLISH);
    window.localStorage.removeItem("i18nextLng");
  });

  it("are not part of the start", async () => {
    const { i18n } = await start("pl");

    expect(i18n.hasResourceBundle("pl", "common")).toBe(true);
    expect(i18n.hasResourceBundle("pl", "webhooks")).toBe(false);
  });

  it("arrive in the reader's language, without the English behind it", async () => {
    const { i18n, loadModuleCatalogs } = await start("pl");

    await expect(loadModuleCatalogs()).resolves.toBe(true);

    expect(i18n.t("webhooks:title")).toBe("Webhooki");
    expect(i18n.hasResourceBundle("en", "webhooks")).toBe(false);
  });

  it("follow a later change of language", async () => {
    const { i18n, loadModuleCatalogs } = await start("pl");
    await loadModuleCatalogs();

    await i18n.changeLanguage("de");

    expect(i18n.hasResourceBundle("de", "webhooks")).toBe(true);
  });

  it("are answered in English when the reader's own did not arrive", async () => {
    vi.doMock(POLISH, () => {
      throw new TypeError("Failed to fetch dynamically imported module");
    });
    const { i18n, loadModuleCatalogs } = await start("pl");

    await expect(loadModuleCatalogs()).resolves.toBe(true);

    expect(i18n.t("webhooks:title")).toBe("Webhooks");
  });
});
