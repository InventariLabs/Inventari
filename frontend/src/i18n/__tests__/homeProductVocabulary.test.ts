// @vitest-environment node
/**
 * What a home keeps is a carton of juice or a tin of tomatoes as often as a
 * pack, so the screens of a home's product name the product or its packaging.
 *
 * Read here: the product card and its forms, the window a scan opens with
 * "Use partially" behind it, and the two form fields that name what a unit
 * holds. The name of the unit "Pack" is a person's own choice and stays.
 */
import { describe, expect, it } from "vitest";

import deItems from "../locales/de/items.json";
import deLabels from "../locales/de/labels.json";
import enItems from "../locales/en/items.json";
import enLabels from "../locales/en/labels.json";
import esItems from "../locales/es/items.json";
import esLabels from "../locales/es/labels.json";
import frItems from "../locales/fr/items.json";
import frLabels from "../locales/fr/labels.json";
import plItems from "../locales/pl/items.json";
import plLabels from "../locales/pl/labels.json";
import ptItems from "../locales/pt/items.json";
import ptLabels from "../locales/pt/labels.json";

type Items = Pick<
  typeof enItems,
  "home" | "itemWeightPerPackage" | "weightPerPackageHint"
> & { packs: object; fields: { lotUnclearHint: string } };

/** Every sentence of a home product's screens, without its {{variables}}. */
function sentences(items: Items, labels: { stockActions: object }) {
  const groups = {
    home: items.home,
    packs: items.packs,
    stockActions: labels.stockActions,
    form: {
      weight: items.itemWeightPerPackage,
      weightHint: items.weightPerPackageHint,
      lotUnclear: items.fields.lotUnclearHint,
    },
  };
  return Object.entries(groups).flatMap(([group, texts]) =>
    Object.entries(texts).map(
      ([key, text]) =>
        `${group}.${key}: ${String(text).replace(/\{\{.*?\}\}/g, "")}`,
    ),
  );
}

describe("the screens of a home's product", () => {
  it.each([
    ["en", enItems, enLabels, /: .*\bpacks?\b/i],
    ["pl", plItems, plLabels, /: .*\bpacz(k|ek)/i],
    ["de", deItems, deLabels, /: .*\bPackung/i],
    ["fr", frItems, frLabels, /: .*\bpaquet/i],
    ["es", esItems, esLabels, /: .*\bpaquete/i],
    ["pt", ptItems, ptLabels, /: .*\bpacote/i],
  ])("call nothing a pack in %s", (_, items, labels, pack) => {
    const texts = sentences(items, labels);

    expect(texts.length).toBeGreaterThan(50);
    expect(texts.filter((text) => pack.test(text))).toEqual([]);
  });
});
