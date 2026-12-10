import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { nextTurn } from "@/test/time";

/**
 * English is the fallback, but a reader of another language does not download
 * it before the first screen.
 *
 * Every maintained language ships at full key parity, so the fallback has
 * nothing to supply on a released build. It is fetched when a key actually
 * misses, and that frame's key gives way to the English answer once it lands.
 * The app's own configuration runs on an i18next instance of its own: the
 * rest of the suite shares one that `test/mocks/i18n` has filled with every
 * catalog, and a second `init` on it would inherit them.
 */
const english = vi.hoisted(() => ({ loads: 0 }));

describe("English behind the reader's language", () => {
  beforeEach(() => {
    vi.resetModules();
    english.loads = 0;
    vi.doMock("i18next", async (importOriginal) => {
      const actual = await importOriginal<typeof import("i18next")>();
      return { ...actual, default: actual.default.createInstance() };
    });
    vi.doMock("../locales/en/common.json", () => {
      english.loads += 1;
      return { default: { errors: { reloadPage: "Reload Page" } } };
    });
  });

  afterEach(() => {
    vi.doUnmock("i18next");
    vi.doUnmock("../locales/en/common.json");
    vi.doUnmock("../locales/pl/common.json");
    window.localStorage.removeItem("i18nextLng");
  });

  it("is not requested on a Polish start, which reads Polish", async () => {
    window.localStorage.setItem("i18nextLng", "pl");
    const { initI18n } =
      await vi.importActual<typeof import("../config")>("../config");

    const i18n = await initI18n();

    expect(english.loads).toBe(0);
    expect(i18n.t("errors.reloadPage")).toBe("Odśwież stronę");
  });

  it("is not requested for an empty key or a lookup with a default", async () => {
    window.localStorage.setItem("i18nextLng", "pl");
    const { initI18n } =
      await vi.importActual<typeof import("../config")>("../config");

    const i18n = await initI18n();
    expect(english.loads).toBe(0);

    // A module page with no subtitle asks for the empty key, and a custom unit
    // or category is looked up with `defaultValue`: neither leaves a hole for
    // the English catalogue to fill.
    expect(i18n.t("")).toBe("");
    expect(i18n.t("common:units.handful", { defaultValue: "handful" })).toBe(
      "handful",
    );
    expect(i18n.t("categories:codes.custom", { defaultValue: "Custom" })).toBe(
      "Custom",
    );

    // A fallback fetch would have started by now.
    await nextTurn(2);
    expect(english.loads).toBe(0);
  });

  it("is requested when a key misses, and answers that key", async () => {
    window.localStorage.setItem("i18nextLng", "pl");
    vi.doMock("../locales/pl/common.json", () => ({
      default: { errors: {} },
    }));
    const { initI18n } =
      await vi.importActual<typeof import("../config")>("../config");

    const i18n = await initI18n();
    expect(english.loads).toBe(0);

    // The frame that misses renders the key, and asks for English behind it.
    expect(i18n.t("errors.reloadPage")).toBe("errors.reloadPage");
    await vi.waitFor(() => expect(english.loads).toBe(1));
    await vi.waitFor(() =>
      expect(i18n.t("errors.reloadPage")).toBe("Reload Page"),
    );
  });

  it("is fetched at start when it is the reader's language", async () => {
    window.localStorage.setItem("i18nextLng", "en");
    const { initI18n } =
      await vi.importActual<typeof import("../config")>("../config");

    const i18n = await initI18n();

    expect(english.loads).toBe(1);
    expect(i18n.t("errors.reloadPage")).toBe("Reload Page");
  });
});
