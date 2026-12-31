// @vitest-environment node
/**
 * The receive and issue screens name the partner record by the role its
 * field knows: the customer word where it takes customers, the supplier word
 * where it takes suppliers, and one generic word only where the role is not
 * known. All six maintained languages are held to the same split.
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
  "fields.partner",
  "form.selectPartner",
  "form.selectPartnerRequired",
  "form.searchPartner",
  "form.noPartnersFound",
  "form.createNewPartner",
  "errors.partnerRequired",
];

const SUPPLIER_ROLE_KEYS = [
  "fields.supplier",
  "form.selectSupplier",
  "form.selectSupplierRequired",
  "form.noSuppliersFound",
  "form.createNewSupplier",
  "errors.supplierRequired",
  "receive.searchPartner",
  "receive.noSuppliers",
  "receive.fromPlaceholder",
  "receive.errors.noPartner",
  "receive.source.supplier.label",
  "receive.supplierDocument",
];

const CUSTOMER_ROLE_KEYS = [
  "fields.customer",
  "form.selectCustomer",
  "form.selectCustomerRequired",
  "form.noCustomersFound",
  "form.createNewCustomer",
  "errors.customerRequired",
  "receive.searchCustomers",
  "receive.customerPlaceholder",
  "receive.errors.noCustomer",
  "receive.source.return.label",
  "receive.source.return.description",
  "receive.customerDocument",
  "issue.customer",
  "issue.purpose.customer.label",
  "issue.post.customer",
];

describe.each(Object.entries(CATALOGUES))(
  "%s partner wording in the receive and issue flow",
  (language, catalog) => {
    it("uses one generic word for a partner whose role is unknown", () => {
      for (const key of GENERIC_KEYS) {
        expect(valueOf(catalog, key), key).toMatch(GENERIC_WORD[language]);
      }
    });

    it("uses the supplier word where the field takes suppliers", () => {
      for (const key of SUPPLIER_ROLE_KEYS) {
        const text = valueOf(catalog, key);
        expect(text, key).toMatch(ROLE_WORDS[language].supplier);
        expect(text, key).not.toMatch(GENERIC_WORD[language]);
        expect(text, key).not.toMatch(ROLE_WORDS[language].customer);
      }
    });

    it("uses the customer word where the field takes customers", () => {
      for (const key of CUSTOMER_ROLE_KEYS) {
        const text = valueOf(catalog, key);
        expect(text, key).toMatch(ROLE_WORDS[language].customer);
        expect(text, key).not.toMatch(GENERIC_WORD[language]);
        expect(text, key).not.toMatch(ROLE_WORDS[language].supplier);
      }
    });
  },
);
