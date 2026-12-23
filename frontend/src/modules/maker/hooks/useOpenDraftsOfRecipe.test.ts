import { describe, expect, it } from "vitest";
import { openDraftsSentence } from "./useOpenDraftsOfRecipe";
import { tFor, withLanguage } from "@/test/mocks/i18n";

describe("what a recipe confirmation says about open drafts", () => {
  it("says a changed yield leaves the planned amount where it is", () => {
    const t = tFor("maker");

    expect(openDraftsSentence(t, 2, "keep-plan")).toBe(
      "Planned batches: 2. Each keeps the amount it was planned at; the recipe's ingredients are read when it closes.",
    );
  });

  it("says an unknown count is unknown, not none", () => {
    const t = tFor("maker");

    expect(openDraftsSentence(t, null, "keep-plan")).toContain(
      "How many there are is not known.",
    );
  });

  it("says nothing when there are no drafts", () => {
    expect(openDraftsSentence(tFor("maker"), 0, "keep-plan")).toBeNull();
    expect(openDraftsSentence(tFor("maker"), 0, "change")).toBeNull();
  });

  it("still says an edit to what goes in changes what a draft takes", () => {
    const t = tFor("maker");

    expect(openDraftsSentence(t, 1, "change")).toBe(
      "Planned batches: 1. The recipe changes what they take when they close.",
    );
  });

  it("does not call the drafts reading the recipe", async () => {
    await withLanguage("pl", () => {
      const t = tFor("maker");
      const sentence = openDraftsSentence(t, 1, "keep-plan") ?? "";

      expect(sentence).toContain("Zaplanowane partie: 1.");
      expect(sentence).toContain("Każda zachowa zaplanowaną ilość");
      expect(sentence).not.toContain("czytające");
    });
  });
});
