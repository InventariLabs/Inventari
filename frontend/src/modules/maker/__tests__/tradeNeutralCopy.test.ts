// @vitest-environment node
import { describe, expect, it } from "vitest";
import en from "@/modules/maker/i18n/en.json";
import pl from "@/modules/maker/i18n/pl.json";
import de from "@/modules/maker/i18n/de.json";
import fr from "@/modules/maker/i18n/fr.json";
import es from "@/modules/maker/i18n/es.json";
import pt from "@/modules/maker/i18n/pt.json";

/**
 * The same screens serve someone who cures meat and someone who pours
 * candles, so no example or hint names a trade. Nor does the copy say where
 * on the screen something stands: what is beside a form on a desktop is
 * below it on a phone.
 */
const CATALOGS = [
  ["en", en, /\bmeat\b|bacon|\bcuring\b|smoking|beside the form/i],
  ["pl", pl, /mięs|boczek|peklow|wędz|obok formularza/i],
  ["de", de, /fleisch|speck|pökel|räucher|neben dem formular/i],
  ["fr", fr, /viande|\blard\b|saumur|fumage|à côté du formulaire/i],
  ["es", es, /\bcarne\b|panceta|\bcurar\b|ahuma|junto al formulario/i],
  ["pt", pt, /\bcarne\b|bacon|\bcura\b|defuma|ao lado do formulário/i],
] as const;

function strings(node: unknown): string[] {
  if (typeof node === "string") return [node];
  return Object.values(node as Record<string, unknown>).flatMap(strings);
}

describe("maker copy fits any trade and any screen width", () => {
  it.each(CATALOGS)("%s", (_lang, catalog, unfit) => {
    expect(strings(catalog).filter((text) => unfit.test(text))).toEqual([]);
  });
});
