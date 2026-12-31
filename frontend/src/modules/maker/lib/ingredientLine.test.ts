import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import i18next from "i18next";
import { afterEach, describe, expect, it } from "vitest";
import { buildUom } from "@/test/factories/uom";
import { buildUnitWords, readIngredientLine } from "./ingredientLine";

const SYMBOLS = [
  "g",
  "kg",
  "ml",
  "l",
  "pcs",
  "m",
  "tbsp",
  "tsp",
  "clove",
  "pinch",
  "pack",
];

const UOMS = SYMBOLS.map((symbol) =>
  buildUom({ id: `u-${symbol}`, symbol, name: symbol }),
);

const noLabels = (_key: string, options?: Record<string, unknown>) =>
  String(options?.defaultValue ?? "");

const words = buildUnitWords(UOMS, noLabels);

function read(text: string, knownName?: string) {
  return readIngredientLine(text, words, knownName);
}

function line(amount: string, symbol: string, name: string) {
  return { ok: true, amount, uomId: `u-${symbol}`, name };
}

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** The spellings the server's own resolver accepts, each with its symbol. */
function serverAliases(): [string, string][] {
  const source = fs.readFileSync(
    path.resolve(HERE, "../../../../../backend/app/core/uom_resolver.py"),
    "utf8",
  );
  const table = /^UOM_ALIASES[^{]*\{([\s\S]*?)^\}/m.exec(source)?.[1] ?? "";
  const entries = table.split("\n").filter((row) => /^\s*[^\s#]/.test(row));
  return entries.map((row) => {
    const [, alias, symbol] = /^\s*'([^']+)': '([^']+)',/.exec(row) ?? [];
    if (!alias || !symbol) throw new Error(`Unread alias: ${row}`);
    return [alias, symbol];
  });
}

describe("buildUnitWords", () => {
  it("reads every spelling the server resolves as the same unit", () => {
    const aliases = serverAliases();
    // A table that was not found would pass whatever the words are.
    expect(aliases).not.toHaveLength(0);
    const symbols = [...new Set(aliases.map(([, symbol]) => symbol))];
    // Known by symbol alone, so that no word comes from a unit's name.
    const catalogue = buildUnitWords(
      symbols.map((symbol) => buildUom({ id: symbol, symbol, name: symbol })),
      noLabels,
    );

    const readAs = aliases.map(([alias]) => {
      const reading = readIngredientLine(`2 ${alias} x`, catalogue);
      return [alias, reading.ok ? reading.uomId : reading.problem];
    });

    expect(readAs).toEqual(aliases);
  });
});

describe("readIngredientLine", () => {
  const language = i18next.language;
  afterEach(async () => {
    await i18next.changeLanguage(language);
  });

  it.each([
    ["ziele angielskie 3 g", line("3", "g", "ziele angielskie")],
    ["3 g ziele angielskie", line("3", "g", "ziele angielskie")],
    ["Boczek surowy 5kg", line("5", "kg", "Boczek surowy")],
    ["2 kgs mąki", line("2", "kg", "mąki")],
    ["eggs 6 unit(s)", line("6", "pcs", "eggs")],
    ["2,5 kg mąki", line("2.5", "kg", "mąki")],
    ["milk 0.5 l", line("0.5", "l", "milk")],
    ["sól, 30 g", line("30", "g", "sól")],
    ["Pfeffer – 2 g", line("2", "g", "Pfeffer")],
    ["mąka typ 550 1 kg", line("1", "kg", "mąka typ 550")],
    ["śmietanka 30% 200 ml", line("200", "ml", "śmietanka 30%")],
    ["czosnek 4 ząbki", line("4", "clove", "czosnek")],
    ["jajka 6 szt.", line("6", "pcs", "jajka")],
    ["cukier 2 łyżki", line("2", "tbsp", "cukier")],
    ["cukier 1 łyżka stołowa", line("1", "tbsp", "cukier")],
    ["2 EL Zucker", line("2", "tbsp", "Zucker")],
    ["Salz 1 TL", line("1", "tsp", "Salz")],
    ["Salz 1 Prise", line("1", "pinch", "Salz")],
    ["2 c. à soupe de miel", line("2", "tbsp", "miel")],
    ["3 g d'ail", line("3", "g", "ail")],
    ["200 ml of milk", line("200", "ml", "milk")],
    ["2 colheres de sopa de mel", line("2", "tbsp", "mel")],
    ["azúcar 3 cucharadas", line("3", "tbsp", "azúcar")],
    ["jelito 12 mb", line("12", "m", "jelito")],
    ["Darm 3 Meter", line("3", "m", "Darm")],
  ])("reads %s", (text, expected) => {
    expect(read(text)).toEqual(expected);
  });

  it.each([
    ["kiełbasa 5 dag", line("50", "g", "kiełbasa")],
    ["2,5 dkg drożdży", line("25", "g", "drożdży")],
    ["rum 2 cl", line("20", "ml", "rum")],
    ["1,25 dl mleka", line("125", "ml", "mleka")],
  ])("counts %s in a unit of the catalogue", (text, expected) => {
    expect(read(text)).toEqual(expected);
  });

  it.each([
    ["sól", "amountAndUnit"],
    ["szczypta soli", "amount"],
    ["sól 0 g", "amount"],
    ["jajka 3", "unit"],
    ["3 jajka", "unit"],
    ["ziele angielskie 3 gx", "unit"],
    ["3 g", "name"],
    ["mąka 1/2 kg", "oneNumber"],
    ["mąka 1 1/2 kg", "oneNumber"],
    ["sól 2-3 g", "oneNumber"],
    ["sól 2 - 3 g", "oneNumber"],
    ["½ kg mąki", "oneNumber"],
    ["mąka 1 500 g", "oneNumber"],
    ["jajka 2 x 500 g", "oneNumber"],
    ["mąka 1 kg 500 g", "twoAmounts"],
  ])("asks about %s", (text, problem) => {
    expect(read(text)).toMatchObject({ ok: false, problem });
  });

  it("names a unit this catalogue does not have", () => {
    expect(read("mleko 2 szklanki")).toMatchObject({
      ok: false,
      problem: "unknownUnit",
      word: "szklanki",
    });
  });

  it("reads a unit by the label the screen shows", () => {
    const labelled = buildUnitWords(UOMS, (key, options) =>
      key === "common:units.pack"
        ? "пачка"
        : String(options?.defaultValue ?? ""),
    );
    expect(readIngredientLine("соль 1 пачка", labelled)).toEqual(
      line("1", "pack", "соль"),
    );
  });

  it("leaves a known name whole when only the amount is written around it", () => {
    expect(read("2 pcs Mleko 1 l", "Mleko 1 l")).toEqual(
      line("2", "pcs", "Mleko 1 l"),
    );
    expect(read("500 g Omega 3", "Omega 3")).toEqual(
      line("500", "g", "Omega 3"),
    );
  });

  it("reads a thousands mark as the reader's language writes it", async () => {
    await i18next.changeLanguage("de");
    expect(read("Mehl 1.500,5 g")).toEqual(line("1500.5", "g", "Mehl"));

    await i18next.changeLanguage("en");
    expect(read("flour 1,500 g")).toMatchObject({ problem: "oneNumber" });
    expect(read("flour 1,5 kg")).toEqual(line("1.5", "kg", "flour"));
  });
});
