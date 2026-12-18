import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { nextTurn } from "@/test/time";

/**
 * A module's translations are fetched when asked for, in the language being
 * read, and stay with the reader through a change of language.
 *
 * The app's own configuration runs on an i18next instance of its own: the
 * rest of the suite shares one that `test/mocks/i18n` has filled with every
 * catalog.
 */
const POLISH = "../../modules/webhooks/i18n/pl.json";
const ENGLISH = "../../modules/webhooks/i18n/en.json";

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
    vi.doUnmock(ENGLISH);
    window.localStorage.removeItem("i18nextLng");
  });

  it("are not part of the start", async () => {
    const { i18n } = await start("pl");

    expect(i18n.hasResourceBundle("pl", "common")).toBe(true);
    expect(i18n.hasResourceBundle("pl", "webhooks")).toBe(false);
  });

  it("arrive in the reader's language, without the English behind it", async () => {
    const { i18n, loadModuleCatalogs } = await start("pl");

    await expect(loadModuleCatalogs(["webhooks"])).resolves.toBe(true);

    expect(i18n.t("webhooks:title")).toBe("Webhooki");
    expect(i18n.hasResourceBundle("en", "webhooks")).toBe(false);
  });

  it("are the named ones alone; a name without a catalog is passed over", async () => {
    const { i18n, loadModuleCatalogs } = await start("pl");

    // The organization's module list carries core surfaces along.
    await expect(
      loadModuleCatalogs(["core", "settings", "webhooks"]),
    ).resolves.toBe(true);

    expect(i18n.hasResourceBundle("pl", "webhooks")).toBe(true);
    expect(i18n.hasResourceBundle("pl", "warehouse")).toBe(false);
    expect(i18n.options.ns).not.toContain("settings");
  });

  it("follow a later change of language", async () => {
    const { i18n, loadModuleCatalogs } = await start("pl");
    await loadModuleCatalogs(["webhooks"]);

    await i18n.changeLanguage("de");

    expect(i18n.hasResourceBundle("de", "webhooks")).toBe(true);
  });

  it("are answered in English when the reader's own did not arrive", async () => {
    vi.doMock(POLISH, () => {
      throw new TypeError("Failed to fetch dynamically imported module");
    });
    const { i18n, loadModuleCatalogs } = await start("pl");

    await expect(loadModuleCatalogs(["webhooks"])).resolves.toBe(true);

    expect(i18n.t("webhooks:title")).toBe("Webhooks");
  });

  // A core screen reads words of modules that are switched off: the audit log
  // names what a module did while it was on.
  it.each([
    ["a bare key", undefined],
    ["a key with a stand-in", { defaultValue: "…" }],
  ])(
    "are fetched when %s of one that is not in is asked for",
    async (_name, options) => {
      const { i18n } = await start("pl");
      const redraw = vi.fn();
      i18n.on("languageChanged", redraw);

      i18n.t("webhooks:title", options ?? {});

      await vi.waitFor(() => expect(redraw).toHaveBeenCalled());
      expect(i18n.t("webhooks:title")).toBe("Webhooki");
      expect(i18n.hasResourceBundle("pl", "warehouse")).toBe(false);
      expect(i18n.hasResourceBundle("en", "webhooks")).toBe(false);
    },
  );

  it("are asked for once when they do not arrive in any language", async () => {
    const asked = vi.fn();
    for (const path of [POLISH, ENGLISH]) {
      vi.doMock(path, () => {
        asked(path);
        throw new TypeError("Failed to fetch dynamically imported module");
      });
    }
    const { i18n } = await start("pl");
    // Every redraw asks for the key again, as a mounted screen does.
    const redraw = vi.fn(() => i18n.t("webhooks:title"));
    i18n.on("languageChanged", redraw);

    i18n.t("webhooks:title");

    await vi.waitFor(() => expect(redraw).toHaveBeenCalled());
    await nextTurn(5);
    expect(asked).toHaveBeenCalledTimes(2);
    expect(redraw.mock.calls.length).toBeLessThan(4);
  });
});
