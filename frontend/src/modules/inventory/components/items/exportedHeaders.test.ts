// @vitest-environment node
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import de from "@/i18n/locales/de/categories.json";
import en from "@/i18n/locales/en/categories.json";
import es from "@/i18n/locales/es/categories.json";
import fr from "@/i18n/locales/fr/categories.json";
import pl from "@/i18n/locales/pl/categories.json";
import pt from "@/i18n/locales/pt/categories.json";

import { suggestMapping } from "./importMapping";

/**
 * The words of the exported workbook live in the backend
 * (backend/app/i18n/workbook_words). Two things on this side depend on them:
 * the import dialog has to map every header the export writes, and a seeded
 * category has to be named there as the screens name it.
 */
const WORDS = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../../../backend/app/i18n/workbook_words",
);

interface Words {
  columns: Record<string, string>;
  categories: Record<string, string>;
}

const words = (language: string): Words =>
  JSON.parse(readFileSync(resolve(WORDS, `${language}.json`), "utf8"));

/** The export's columns the import reads, with the field each one feeds. */
const READ_BACK: Record<string, string> = {
  name: "name",
  quantity: "quantity",
  unit: "unit",
  location: "location",
  category: "category",
  barcode: "barcode",
  serialNumber: "serial_number",
  labelCode: "label_code",
  recordId: "record_id",
  brand: "brand",
  sku: "sku",
  stockAlert: "min_quantity",
  expiryDate: "expiry_date",
  freezeDate: "freeze_date",
  purchasePrice: "purchase_price",
  description: "description",
};

const CATEGORIES = { de, en, es, fr, pl, pt };

describe.each(Object.entries(CATEGORIES))(
  "the workbook exported in %s",
  (language, catalogue) => {
    const { columns, categories } = words(language);

    it("maps every column the import reads, and no other", () => {
      const header = (key: string) =>
        key === "purchasePrice" ? `${columns[key]} (PLN)` : columns[key];
      const headers = Object.keys(columns)
        .filter((key) => key !== "custom")
        .map(header);

      const mapping = suggestMapping(headers);

      const expected = Object.fromEntries(
        Object.entries(READ_BACK).map(([key, field]) => [field, header(key)]),
      );
      expect(mapping).toEqual({ ...expected, sublocation: "" });
    });

    it("maps a location's own field", () => {
      const header = `${columns.custom}: supplier`;

      const mapping = suggestMapping([header], [{ key: "supplier" }]);

      expect(mapping["field:supplier"]).toBe(header);
    });

    it("names each seeded category as the screens do", () => {
      expect(categories).toEqual(catalogue.codes);
    });
  },
);
