/**
 * Reads one typed ingredient line, "ziele angielskie 3 g", into an amount, a
 * unit and a name. The amount may stand before or after the name.
 *
 * It never guesses: a line it cannot read one way only comes back with the
 * question to ask.
 */

import { unitLabel } from "@/lib/i18nHelpers";
import type { Uom } from "@/types";
import { typedDecimal } from "@/utils/formatters";
import { SCALED_UNITS, UNIT_ALIASES } from "./unitWords";

export type LineProblem =
  | "amountAndUnit"
  | "amount"
  | "unit"
  | "name"
  | "oneNumber"
  | "twoAmounts"
  | "unknownUnit";

export type LineReading =
  | { ok: true; amount: string; uomId: string; name: string }
  | { ok: false; problem: LineProblem; word?: string };

/** What a written unit word stands for; no id when the catalogue lacks it. */
interface UnitWord {
  uomId: string | null;
  shift: number;
}

export type UnitWords = ReadonlyMap<string, UnitWord>;

type Translate = Parameters<typeof unitLabel>[0];

/** The longest unit is three words: "c à soupe", "colher de sopa". */
const LONGEST_UNIT = 3;
/** The counts whose label differs in some language: one, few, many, part. */
const LABEL_COUNTS = [1, 2, 5, 1.5];

function unitKey(word: string): string {
  return word
    .normalize("NFC")
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildUnitWords(uoms: Uom[], t: Translate): UnitWords {
  const words = new Map<string, UnitWord>();
  const bySymbol = new Map(uoms.map((uom) => [uom.symbol, uom.id]));
  const add = (word: string, unit: UnitWord) => {
    const key = unitKey(word);
    if (key) words.set(key, unit);
  };
  const addAll = (list: string, symbol: string, shift: number) => {
    const unit = { uomId: bySymbol.get(symbol) ?? null, shift };
    for (const word of list.split("|")) add(word, unit);
  };
  for (const [symbol, list] of Object.entries(UNIT_ALIASES)) {
    addAll(list, symbol, 0);
  }
  for (const { words: list, symbol, shift } of SCALED_UNITS) {
    addAll(list, symbol, shift);
  }
  // The catalogue's own words come last: they win over an alias.
  for (const uom of uoms) {
    const unit = { uomId: uom.id, shift: 0 };
    add(uom.symbol, unit);
    add(uom.name, unit);
    for (const count of LABEL_COUNTS) {
      add(unitLabel(t, uom.symbol, count), unit);
    }
  }
  return words;
}

const NUMBER = /^\d+(?:[.,]\d+)*$/;
const FRACTION_OR_RANGE = /^\d+(?:[.,]\d+)?[/\-–—]\d+(?:[.,]\d+)?$|[½¼¾⅓⅔⅛]/;
const DASH = /^[-–—]$/;
const TIMES = /^[x×*]$/i;
/** "1 500": the first part of a number written with a space. */
const LEADING_GROUP = /^[1-9]\d?$/;
const FOLLOWING_GROUP = /^\d{3}(?:[.,]\d+)?$/;
const EDGE_MARKS = /^[,;:]+|[,;:]+$/g;
const GLUED = /^(\d+(?:[.,]\d+)?)(\D.*)$/;
const OF = /^(?:of |de la |de l['’]|de |du |des |d['’])/i;

function tokens(text: string, words: UnitWords): string[] {
  const out: string[] = [];
  for (const raw of text.normalize("NFC").split(/\s+/)) {
    const token = raw.replace(EDGE_MARKS, "");
    if (!token) continue;
    const glued = GLUED.exec(token);
    if (glued && words.has(unitKey(glued[2] ?? ""))) {
      out.push(glued[1] ?? "", glued[2] ?? "");
    } else {
      out.push(token);
    }
  }
  return out;
}

/** Whether the numbers around this token say more than one amount. */
function joinsNumbers(all: string[], at: number): boolean {
  const token = all[at] ?? "";
  if (!DASH.test(token) && !TIMES.test(token)) return false;
  return NUMBER.test(all[at - 1] ?? "") && NUMBER.test(all[at + 1] ?? "");
}

interface Pair {
  start: number;
  end: number;
  number: string;
  word: string;
  unit: UnitWord;
}

/** The unit written from `from` on, taking the longest one that fits. */
function unitAt(all: string[], from: number, words: UnitWords) {
  for (let length = LONGEST_UNIT; length > 0; length -= 1) {
    const written = all.slice(from, from + length);
    if (written.length < length) continue;
    const word = written.join(" ");
    const unit = words.get(unitKey(word));
    if (unit) return { word, unit, length };
  }
  return null;
}

function pairs(all: string[], words: UnitWords): Pair[] {
  const found: Pair[] = [];
  all.forEach((token, start) => {
    if (!NUMBER.test(token)) return;
    const unit = unitAt(all, start + 1, words);
    if (!unit) return;
    found.push({
      start,
      end: start + 1 + unit.length,
      number: token,
      word: unit.word,
      unit: unit.unit,
    });
  });
  return found;
}

/** The amount with a point for its decimals, or null when it reads two ways. */
function readAmount(written: string): string | null {
  const typed = typedDecimal(written);
  if (/^[1-9]\d{0,2},\d{3}$/.test(typed)) return null;
  const plain = typed.replace(",", ".");
  return /^\d+(?:\.\d+)?$/.test(plain) ? plain : null;
}

/** `amount` times ten to the `places`, without floating-point rounding. */
function shifted(amount: string, places: number): string {
  const [whole = "", part = ""] = amount.split(".");
  const digits = whole + part.padEnd(places, "0");
  const point = whole.length + places;
  const left = digits.slice(0, point).replace(/^0+(?=\d)/, "");
  const right = digits.slice(point);
  return right ? `${left}.${right}` : left;
}

function nameFrom(words: string[]): string {
  return words
    .filter((word) => !DASH.test(word))
    .join(" ")
    .trim();
}

function whyNoPair(all: string[], words: UnitWords): LineReading {
  if (all.some((token) => NUMBER.test(token))) {
    return { ok: false, problem: "unit" };
  }
  const hasUnit = all.some((token) => words.has(unitKey(token)));
  return { ok: false, problem: hasUnit ? "amount" : "amountAndUnit" };
}

/** A line whose name is already known: only what is around it is read. */
function around(
  text: string,
  knownName: string,
): { rest: string; name: string } | null {
  const line = text.trim();
  if (line.endsWith(` ${knownName}`)) {
    return { rest: line.slice(0, -knownName.length), name: knownName };
  }
  if (line.startsWith(`${knownName} `)) {
    return { rest: line.slice(knownName.length), name: knownName };
  }
  return null;
}

export function readIngredientLine(
  text: string,
  words: UnitWords,
  knownName?: string,
): LineReading {
  const known = knownName ? around(text, knownName) : null;
  const all = tokens(known ? known.rest : text, words);
  const found = pairs(all, words);
  const [pair, second] = found;
  const splitNumber =
    all.some((_, at) => joinsNumbers(all, at)) ||
    (!pair && all.some((token) => FRACTION_OR_RANGE.test(token))) ||
    (pair !== undefined &&
      FOLLOWING_GROUP.test(pair.number) &&
      LEADING_GROUP.test(all[pair.start - 1] ?? ""));
  if (splitNumber) return { ok: false, problem: "oneNumber" };
  if (!pair) return whyNoPair(all, words);
  if (second) return { ok: false, problem: "twoAmounts" };

  const amount = readAmount(pair.number);
  if (amount === null) return { ok: false, problem: "oneNumber" };
  if (!(Number(amount) > 0)) return { ok: false, problem: "amount" };
  if (!pair.unit.uomId) {
    return { ok: false, problem: "unknownUnit", word: pair.word };
  }
  const before = nameFrom(all.slice(0, pair.start));
  const after = nameFrom(all.slice(pair.end));
  const name =
    known?.name ??
    (before ? nameFrom([before, after]) : after.replace(OF, "").trim());
  if (!name) return { ok: false, problem: "name" };
  return {
    ok: true,
    amount: shifted(amount, pair.unit.shift),
    uomId: pair.unit.uomId,
    name,
  };
}
