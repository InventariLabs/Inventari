// @vitest-environment node
/**
 * The quick-create partner layer names the record by the role the field that
 * opened it accepts, with the generic partner word only when either role fits.
 * All six maintained languages are held to the same split.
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

const ROLE_WORDS: Record<string, { supplier: RegExp; customer: RegExp }> = {
  en: { supplier: /supplier/i, customer: /customer/i },
  pl: { supplier: /dostawc/i, customer: /klient/i },
  de: { supplier: /lieferant/i, customer: /kunde/i },
  fr: { supplier: /fournisseur/i, customer: /client/i },
  es: { supplier: /proveedor/i, customer: /cliente/i },
  pt: { supplier: /fornecedor/i, customer: /cliente/i },
};

function valueOf(catalog: unknown, key: string): string {
  let current = catalog;
  for (const part of key.split(".")) {
    current = (current as Record<string, unknown> | undefined)?.[part];
  }
  expect(typeof current, `missing ${key}`).toBe("string");
  return current as string;
}

const GENERIC_KEYS = [
  "form.createTitle",
  "actions.addPartner",
  "inlineCreateHint",
  "inlineCreateSuccess",
  "inlineCreateSuccessAddress",
];

const SUPPLIER_ROLE_KEYS = [
  "inlineCreateSupplierTitle",
  "inlineCreateSupplierHint",
  "inlineCreateSupplierSuccess",
  "inlineCreateSupplierSuccessAddress",
  "actions.addSupplier",
];

const CUSTOMER_ROLE_KEYS = [
  "inlineCreateCustomerTitle",
  "inlineCreateCustomerHint",
  "inlineCreateCustomerSuccess",
  "inlineCreateCustomerSuccessAddress",
  "actions.addCustomer",
];

describe.each(Object.entries(CATALOGUES))(
  "%s quick-create partner wording",
  (language, catalog) => {
    it("uses one generic word when either role fits", () => {
      for (const key of GENERIC_KEYS) {
        expect(valueOf(catalog, key), key).toMatch(GENERIC_WORD[language]);
      }
    });

    it("uses the supplier word for a supplier field", () => {
      for (const key of SUPPLIER_ROLE_KEYS) {
        const text = valueOf(catalog, key);
        expect(text, key).toMatch(ROLE_WORDS[language].supplier);
        expect(text, key).not.toMatch(GENERIC_WORD[language]);
        expect(text, key).not.toMatch(ROLE_WORDS[language].customer);
      }
    });

    it("uses the customer word for a customer field", () => {
      for (const key of CUSTOMER_ROLE_KEYS) {
        const text = valueOf(catalog, key);
        expect(text, key).toMatch(ROLE_WORDS[language].customer);
        expect(text, key).not.toMatch(GENERIC_WORD[language]);
        expect(text, key).not.toMatch(ROLE_WORDS[language].supplier);
      }
    });
  },
);
