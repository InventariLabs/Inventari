// @vitest-environment node
import { describe, expect, it } from "vitest";
import pl from "./i18n/pl.json";

describe("Polish history sentences", () => {
  // A product's name is put into the sentence as it is catalogued, so no verb
  // may govern it: "Zezłomowano Olej" asks for a case the name is not in.
  it.each(Object.entries(pl.history.sentence))(
    "%s sets the products off with a colon",
    (_type, sentence) => {
      expect(sentence).toContain(": {{what}}");
    },
  );
});
