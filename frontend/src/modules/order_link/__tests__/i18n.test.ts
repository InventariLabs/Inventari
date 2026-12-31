// @vitest-environment node
/**
 * The notice for a customer without an e-mail address sends the seller to the
 * partner's tab that holds the address. That tab is labelled in the partners
 * module, so the notice has to use that same word in every language.
 */
import { describe, expect, it } from "vitest";

import partnersEn from "@/modules/partners/i18n/en.json";
import partnersPl from "@/modules/partners/i18n/pl.json";
import partnersDe from "@/modules/partners/i18n/de.json";
import partnersFr from "@/modules/partners/i18n/fr.json";
import partnersEs from "@/modules/partners/i18n/es.json";
import partnersPt from "@/modules/partners/i18n/pt.json";

import ptCommon from "@/i18n/locales/pt/common.json";
import ptModules from "@/i18n/locales/pt/modules.json";

import en from "../i18n/en.json";
import pl from "../i18n/pl.json";
import de from "../i18n/de.json";
import fr from "../i18n/fr.json";
import es from "../i18n/es.json";
import pt from "../i18n/pt.json";

const CATALOGUES = [
  ["en", en, partnersEn],
  ["pl", pl, partnersPl],
  ["de", de, partnersDe],
  ["fr", fr, partnersFr],
  ["es", es, partnersEs],
  ["pt", pt, partnersPt],
] as const;

describe("the order link no-e-mail notice", () => {
  it.each(CATALOGUES)(
    "%s names the customer's Details tab as the partners module labels it",
    (_language, catalog, partners) => {
      expect(catalog.tab.noEmail).toContain(partners.page.tabs.data);
    },
  );
});

describe("the order link's e-mail promise", () => {
  it.each(CATALOGUES)(
    "%s keeps e-mail out of the texts shown when no mail can be sent",
    (_language, catalog) => {
      for (const text of [
        catalog.public.deliveryNoteNoEmail,
        catalog.sent.waitingNoEmail,
      ]) {
        expect(text.toLowerCase()).not.toMatch(/e-?mail|mailem|correo/);
        expect(text).toMatch(/phone|telefon|téléphone|teléfono|telefone/i);
      }
    },
  );

  it.each(CATALOGUES)(
    "%s names every order state in the just-sent headline",
    (_language, catalog) => {
      const keys = [
        "title",
        "confirmedTitle",
        "partlyShippedTitle",
        "shippedTitle",
        "closedTitle",
        "refusedTitle",
        "withdrawn",
        "cancelledTitle",
      ] as const;
      for (const key of keys) {
        expect(catalog.sent[key]).toContain("{{number}}");
      }
    },
  );
});

describe("the order link's price labels", () => {
  it.each(CATALOGUES)(
    "%s says prices include tax and names gross and net beside each price",
    (_language, catalog) => {
      expect(catalog.public.offerHint).toMatch(
        /tax|vat|steuer|mwst|ttc|impuesto|iva/i,
      );
      expect(catalog.public.netPrice).toContain("{{price}}");
      expect(catalog.public.columns.grossPrice).toBeTruthy();
      expect(catalog.public.columns.grossValue).toBeTruthy();
      expect(catalog.public.lineSum).toContain("{{gross}}");
    },
  );
});

describe("the order link's Portuguese", () => {
  // A Brazilian reads "ligação" as a phone call. "Sob encomenda" (made to
  // order) is the one Brazilian use of "encomenda" here.
  const EUROPEAN = /ligaç|ligações|(?<!sob )encomend/i;

  it("names the module for ordering through a link", () => {
    expect(ptModules.modules.order_link.name).toBe("Pedidos por link");
    expect(pt.navigation.title).toBe(ptModules.modules.order_link.name);
  });

  it.each([
    ["module catalogue", pt],
    ["module list entry", ptModules.modules.order_link],
    [
      "audit log",
      [
        ptCommon.settings.audit.actor.customerLink,
        ptCommon.settings.audit.targetTypes.order_link,
        ptCommon.settings.audit.orderLinkActions,
      ],
    ],
  ])("says link and pedido in the %s", (_where, strings) => {
    expect(JSON.stringify(strings)).not.toMatch(EUROPEAN);
  });
});
