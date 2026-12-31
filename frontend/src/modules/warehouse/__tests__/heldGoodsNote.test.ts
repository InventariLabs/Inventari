// @vitest-environment node
import { describe, expect, it } from "vitest";
import de from "@/modules/warehouse/i18n/de.json";
import en from "@/modules/warehouse/i18n/en.json";
import es from "@/modules/warehouse/i18n/es.json";
import fr from "@/modules/warehouse/i18n/fr.json";
import pl from "@/modules/warehouse/i18n/pl.json";
import pt from "@/modules/warehouse/i18n/pt.json";

describe("the note about a receipt that cannot be undone", () => {
  // It sends the reader to a button, so it has to call it what the button is
  // called.
  it.each(Object.entries({ de, en, es, fr, pl, pt }))(
    "names the correction button as the document page does, in %s",
    (_language, catalogue) => {
      expect(catalogue.posted.undoHeldGoods).toContain(
        catalogue.corrections.new,
      );
    },
  );
});
