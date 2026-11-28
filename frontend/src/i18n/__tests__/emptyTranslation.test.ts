import { describe, expect, it, vi } from "vitest";

/**
 * An empty string in a catalog is a translation, and renders as nothing.
 *
 * A putaway rule is explained as "kind name" ("category Paints"); a rule on a
 * product has no kind to print, so every catalog leaves that label empty.
 * Treated as missing, the label falls through to the key itself and the
 * sentence reads "rule: detail.ruleMatchKeys.product_template Rice".
 *
 * The configuration under test is the app's own: the rest of the suite runs on
 * the instance in `test/mocks/i18n`.
 */
describe("a label a catalog leaves empty on purpose", () => {
  it("renders as nothing under the app's own configuration", async () => {
    const { initI18n } =
      await vi.importActual<typeof import("../config")>("../config");

    const i18n = await initI18n();

    expect(i18n.t("warehouse:detail.ruleMatchKeys.category")).toBe("category");
    expect(i18n.t("warehouse:detail.ruleMatchKeys.product_template")).toBe("");
  });
});
