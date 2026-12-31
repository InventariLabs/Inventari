// @vitest-environment node
/**
 * The inline-create notice names the created record by its role where its type
 * names one (supplier or customer), and by the generic partner word otherwise,
 * in every maintained language.
 */
import { describe, expect, it } from "vitest";

import en from "./en.json";
import pl from "./pl.json";
import de from "./de.json";
import fr from "./fr.json";
import es from "./es.json";
import pt from "./pt.json";

const CATALOGUES = { en, pl, de, fr, es, pt } as const;

const GENERIC_WORD: Record<string, RegExp> = {
  en: /partner/i,
  pl: /partner/i,
  de: /partner/i,
  fr: /partenaire/i,
  es: /socio/i,
  pt: /parceiro/i,
};

const OTHER_GENERIC_WORD: Record<string, RegExp> = {
  en: /counterpart/i,
  pl: /kontrahent/i,
  de: /geschäftspartner/i,
  fr: /contrepartie/i,
  es: /contraparte/i,
  pt: /contraparte/i,
};

const ROLE_WORDS: Record<string, { supplier: RegExp; customer: RegExp }> = {
  en: { supplier: /supplier/i, customer: /customer/i },
  pl: { supplier: /dostawc/i, customer: /klient/i },
  de: { supplier: /lieferant/i, customer: /kunde/i },
  fr: { supplier: /fournisseur/i, customer: /client/i },
  es: { supplier: /proveedor/i, customer: /cliente/i },
  pt: { supplier: /fornecedor/i, customer: /cliente/i },
};

const GENERIC_KEYS = ["inlineCreateSuccess", "inlineCreateSuccessAddress"];

const SUPPLIER_KEYS = [
  "inlineCreateSupplierSuccess",
  "inlineCreateSupplierSuccessAddress",
];

const CUSTOMER_KEYS = [
  "inlineCreateCustomerSuccess",
  "inlineCreateCustomerSuccessAddress",
];

function valueOf(catalog: unknown, key: string): string {
  const current = (catalog as Record<string, unknown>)[key];
  expect(typeof current, `missing ${key}`).toBe("string");
  return current as string;
}

describe.each(Object.entries(CATALOGUES))(
  "%s inline partner creation wording",
  (language, catalog) => {
    it("uses the generic word when the created record has no single role", () => {
      for (const key of GENERIC_KEYS) {
        const text = valueOf(catalog, key);
        expect(text, key).toMatch(GENERIC_WORD[language]);
        expect(text, key).not.toMatch(OTHER_GENERIC_WORD[language]);
      }
    });

    it("uses the supplier word for a created supplier", () => {
      for (const key of SUPPLIER_KEYS) {
        const text = valueOf(catalog, key);
        expect(text, key).toMatch(ROLE_WORDS[language].supplier);
        expect(text, key).not.toMatch(GENERIC_WORD[language]);
        expect(text, key).not.toMatch(OTHER_GENERIC_WORD[language]);
      }
    });

    it("uses the customer word for a created customer", () => {
      for (const key of CUSTOMER_KEYS) {
        const text = valueOf(catalog, key);
        expect(text, key).toMatch(ROLE_WORDS[language].customer);
        expect(text, key).not.toMatch(GENERIC_WORD[language]);
        expect(text, key).not.toMatch(OTHER_GENERIC_WORD[language]);
      }
    });
  },
);
