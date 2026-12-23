/**
 * Words the warehouse screens speak to a person: a document type is written
 * in words, not as its stored name, the putaway rule's first field is the
 * product, and History says what it holds and where the rest is.
 */
import { describe, expect, it } from "vitest";

import en from "./en.json";
import pl from "./pl.json";
import de from "./de.json";
import fr from "./fr.json";
import es from "./es.json";
import pt from "./pt.json";

const CATALOGUES = { en, pl, de, fr, es, pt } as const;

describe.each(Object.entries(CATALOGUES))("%s warehouse wording", (_, cat) => {
  it("does not print the stored name of the correction type", () => {
    expect(cat.corrections.warning).not.toMatch(
      /CORRECTION|KOREKTA|KORREKTUR|CORRECCIÓN|CORREÇÃO/,
    );
  });

  it("calls the putaway rule's first field the product, not a template", () => {
    expect(cat.putaway.fields.product_template).toBe(
      cat.putaway.fields.product_template_short,
    );
  });
});

describe("German picking words", () => {
  it("calls the act by one name, not picken beside kommissionieren", () => {
    // Two vocabularies for one act read as two acts: "Volle Menge picken"
    // beside "Kommissionierung" and a "Pickliste".
    const picking = JSON.stringify(de.picking);
    const templates = JSON.stringify(de.templates);
    for (const text of [picking, templates]) {
      expect(text).not.toMatch(/picken|Pickliste|Gepickt/i);
    }
    expect(de.picking.title).toBe("Kommissionierung");
  });
});

describe("German document line", () => {
  it("is a Position on the documents and on the picking and receiving screens", () => {
    // Zeile beside Position read as two things: the document said Position
    // while the picker asked "Diese Zeile überspringen?".
    for (const section of [
      de.picking,
      de.receiving,
      de.detail,
      de.targetSummary,
    ]) {
      expect(JSON.stringify(section)).not.toMatch(/\bZeilen?\b/);
    }
    expect(de.picking.skip_confirm_title).toBe("Diese Position überspringen?");
    expect(de.receiving.line.skipAction).toBe("Position überspringen");
    expect(de.receiving.toast.skipped).toBe("Position übersprungen");
  });
});

describe("History's subtitle", () => {
  it("does not claim every movement and points to Stock movements", () => {
    expect(en.history.subtitle).not.toMatch(/^Everything that moved goods\./);
    expect(en.history.subtitle).toContain("Stock movements");
  });
});

/**
 * The receive and issue screens name the partner record in two ways only:
 * the role word where the role is known (supplier or customer), and one
 * generic word where it is not. Polish mixed "partner" with "kontrahent" and
 * called a customer an "odbiorca"; German put "Geschäftspartner" beside
 * "Partner"; Spanish called the module "Partners" beside "Socios". All six
 * languages are held to the same split.
 */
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

function valueOf(catalog: unknown, key: string): string {
  let current = catalog;
  for (const part of key.split(".")) {
    current = (current as Record<string, unknown> | undefined)?.[part];
  }
  expect(typeof current, `missing ${key}`).toBe("string");
  return current as string;
}

const GENERIC_KEYS = [
  "searchPlaceholder",
  "fields.partner",
  "form.discardMessage",
  "form.selectPartner",
  "form.selectPartnerRequired",
  "form.searchPartner",
  "form.noPartnersFound",
  "form.createNewPartner",
  "form.enablePartnersLink",
  "errors.partnerRequired",
  "bulk.csv.partner",
  "empty.noResultsSubtitle",
  "gettingStarted.step1.description",
  "gettingStarted.step1.descriptionWithoutCode",
  "gettingStarted.step3.description",
  "register.groupBy_partner",
  "register.noPartnerGroup",
  "register.colPartner",
  "templates.placeholders.is_external",
  "templates.placeholders.partner.name",
  "templates.placeholders.partner.code",
  "templates.placeholders.partner.tax_id",
  "templates.placeholders.partner.address",
  "history.searchPlaceholder",
  "receive.errors.openPartner",
  "partnerTaxIdWarning.message",
  "partnerTaxIdWarning.messageNoName",
  "partnerTaxIdWarning.openPartner",
];

const SUPPLIER_ROLE_KEYS = [
  "receive.source.supplier.label",
  "receive.fromPlaceholder",
  "receive.searchPartner",
  "receive.noSuppliers",
  "receive.supplierDocument",
  "receive.noOrderWaiting",
  "receive.emptyHint",
  "receive.errors.noPartner",
  "form.noSuppliersFound",
  "form.createNewSupplier",
  "detail.discrepancyCodes.SURPLUS",
  "picker.receiveSubtitle",
  "partnerTaxIdWarning.supplier.message",
  "partnerTaxIdWarning.supplier.messageNoName",
  "partnerTaxIdWarning.supplier.open",
];

const CUSTOMER_ROLE_KEYS = [
  "issue.customer",
  "issue.purpose.customer.label",
  "issue.post.customer",
  "receive.source.return.label",
  "receive.source.return.description",
  "receive.customerDocument",
  "receive.customerPlaceholder",
  "receive.searchCustomers",
  "receive.errors.noCustomer",
  "form.noCustomersFound",
  "form.createNewCustomer",
  "start.actions.issue.subtitle",
  "partnerTaxIdWarning.customer.message",
  "partnerTaxIdWarning.customer.messageNoName",
  "partnerTaxIdWarning.customer.open",
];

const BOTH_ROLE_KEYS = [
  "start.actions.receive.subtitle",
  "form.enablePartnersNotice",
  "templates.placeholders.partner.name",
];

describe.each(Object.entries(CATALOGUES))(
  "%s partner wording in the receive and issue flow",
  (language, catalog) => {
    it("uses one generic word for a partner whose role is unknown", () => {
      const competing = OTHER_GENERIC_WORD[language].exec(
        JSON.stringify(catalog),
      );
      expect(competing?.[0], `competing word in ${language}`).toBeUndefined();
      for (const key of GENERIC_KEYS) {
        expect(valueOf(catalog, key), key).toMatch(GENERIC_WORD[language]);
      }
    });

    it("uses the supplier word where the record is a supplier", () => {
      for (const key of SUPPLIER_ROLE_KEYS) {
        expect(valueOf(catalog, key), key).toMatch(
          ROLE_WORDS[language].supplier,
        );
      }
    });

    it("uses the customer word where the record is a customer", () => {
      for (const key of CUSTOMER_ROLE_KEYS) {
        expect(valueOf(catalog, key), key).toMatch(
          ROLE_WORDS[language].customer,
        );
      }
    });

    it("does not fall back to the generic word in a tax-ID warning whose role is known", () => {
      const roleOnly = [
        "partnerTaxIdWarning.supplier.message",
        "partnerTaxIdWarning.supplier.messageNoName",
        "partnerTaxIdWarning.supplier.open",
        "partnerTaxIdWarning.customer.message",
        "partnerTaxIdWarning.customer.messageNoName",
        "partnerTaxIdWarning.customer.open",
      ];
      for (const key of roleOnly) {
        expect(valueOf(catalog, key), key).not.toMatch(GENERIC_WORD[language]);
      }
    });

    it("names both roles where either can stand in the field", () => {
      for (const key of BOTH_ROLE_KEYS) {
        expect(valueOf(catalog, key), key).toMatch(
          ROLE_WORDS[language].supplier,
        );
        expect(valueOf(catalog, key), key).toMatch(
          ROLE_WORDS[language].customer,
        );
      }
    });
  },
);

describe.each(Object.entries(CATALOGUES))(
  "%s empty templates screen",
  (_, cat) => {
    it("names every built-in layout the viewer offers", () => {
      // The empty screen names every layout the built-in viewer offers, so
      // the two places agree on what exists.
      const copy = cat.templates.empty;
      for (const name of [
        cat.profile.layoutStandard,
        cat.profile.layoutPlPz,
        cat.templates.type_packing_slip,
        cat.templates.type_pick_list,
      ]) {
        expect(copy).toContain(name);
      }
    });
  },
);
