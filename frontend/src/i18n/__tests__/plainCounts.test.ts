/**
 * Words a reader outside the trade does not use stay off the screens they meet.
 *
 * A location, the statistics and the overview count stock rows. Calling the
 * row "record" asks the reader to know the database; calling it "product"
 * would be false, as one product can stand in two rows. So those screens show
 * the count with what it is a count of, and no noun for the row. A sales
 * price says "without tax" rather than "net", in all the places that show it.
 */
import { describe, expect, it } from "vitest";

const catalogues = import.meta.glob<Record<string, unknown>>(
  [
    "../locales/*/locations.json",
    "../locales/*/common.json",
    "../../modules/{stats,sales,recipes}/i18n/*.json",
  ],
  { eager: true, import: "default" },
);

function* strings(value: unknown, path = ""): Generator<[string, string]> {
  if (typeof value === "string") yield [path, value];
  else if (value && typeof value === "object")
    for (const [k, v] of Object.entries(value))
      yield* strings(v, path ? `${path}.${k}` : k);
}

function matching(file: RegExp, key: RegExp, word: RegExp): string[] {
  const found: string[] = [];
  let read = 0;
  for (const [name, catalogue] of Object.entries(catalogues)) {
    if (!file.test(name)) continue;
    for (const [path, text] of strings(catalogue)) {
      if (!key.test(path)) continue;
      read++;
      if (word.test(text)) found.push(`${name} ${path}: ${text}`);
    }
  }
  // A renamed key would leave the check reading nothing and passing.
  expect(read).toBeGreaterThan(5);
  return found;
}

const RECORD =
  /\brecords?\b|rekord|datens[aä]tz|enregistrement|\bregistros?\b|запис/i;

describe("counts of what is kept", () => {
  it.each([
    [
      "a location",
      /locations\.json$/,
      /^(detail\.records|card\.unit|counts\.recordsInside|contents\.|products\.)/,
    ],
    [
      "the statistics",
      /stats\/i18n/,
      /^(records|recordCount|categoryValueHint|costAnalysis\.categor|health\.unpriced|reconciliation\.subtitle)/,
    ],
    ["the overview", /common\.json$/, /^dashboard\.recordCount/],
  ])("name no database record on %s", (_screen, file, key) => {
    expect(matching(file, key, RECORD)).toEqual([]);
  });
});

describe("sales prices", () => {
  it("say with or without tax, never net, gross or margin", () => {
    expect(
      matching(
        /sales\/i18n/,
        /^(lines\.|lineSheet\.|detail\.(net|gross|tax|unitPrice)|prices\.|incoming\.|held\.|report\.(subtitle|sales)$)/,
        /\bnet(to|te|ta|to?s|tas)?\b|\bgross\b|brut|nettopreis|líquid|\b(VAT|TVA|IVA|SKU)\b|mwst|margin|marż|marge|margem|margen/i,
      ),
    ).toEqual([]);
  });

  it("name the place goods leave from without the warehouse term", () => {
    expect(
      matching(
        /sales\/i18n/,
        /^(settings\.|permissions\.manageDesc|errors\.dispatch)/,
        /dispatch location|miejsc[ea] wydania|versandort|lieu d'expédition|lugar de despacho|local de expedição/i,
      ),
    ).toEqual([]);
  });
});

describe("cooking for stock", () => {
  it("speaks of a batch, not of a production order or recipe", () => {
    expect(
      matching(
        /recipes\/i18n/,
        /cook_for_stock_hint|cookForStock\.yieldStored/,
        /production (order|recipe)|maker|zleceni|produkcyjn|produktions(lauf|rezept)|(ordre|recette) de production|(orden|receta) de producción|(ordem|receita) de produção|производственн/i,
      ),
    ).toEqual([]);
  });
});
