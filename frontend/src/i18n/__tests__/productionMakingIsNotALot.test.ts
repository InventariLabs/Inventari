/**
 * Production has two things a reader can mix up: one making of a recipe, and
 * a lot of goods with its number and best-before date. Outside English the
 * word for a lot names the lots of the ingredients only; docs/MODULE_NAMES.md
 * has the words for the making.
 */
import { describe, expect, it } from "vitest";

const catalogues = import.meta.glob<Record<string, unknown>>(
  "../../modules/maker/i18n/{pl,de,fr,es,pt}.json",
  { eager: true, import: "default" },
);

const LOT: Record<string, RegExp> = {
  pl: /(?<!\p{L})parti(a|e|ę|i|ą|om|ami|ach)(?!\p{L})/iu,
  de: /charge/i,
  fr: /\blots?\b/i,
  es: /\blotes?\b/i,
  pt: /\blotes?\b/i,
};

/** The sentences about the lots the ingredients are taken from. */
const ABOUT_INGREDIENT_LOTS =
  /^(batches\.|record\.ingredients$|progress\.cancelConfirm$)/;

function texts(node: unknown, path = ""): [string, string][] {
  if (typeof node === "string") return [[path, node]];
  return Object.entries(node as Record<string, unknown>).flatMap(
    ([key, value]) => texts(value, path ? `${path}.${key}` : key),
  );
}

describe("a making and a lot have words of their own in Production", () => {
  it.each(Object.keys(LOT))("in %s", (language) => {
    const [, catalogue] = Object.entries(catalogues).find(([file]) =>
      file.endsWith(`/${language}.json`),
    )!;
    const calledALot = texts(catalogue).filter(
      ([path, text]) =>
        LOT[language].test(text) && !ABOUT_INGREDIENT_LOTS.test(path),
    );

    expect(calledALot).toEqual([]);
  });
});
