// @vitest-environment node
import { describe, expect, it } from "vitest";

import { findingsIn, problemsIn } from "./check-headline-figures.mjs";

const count = (text) => findingsIn("x.tsx", text).length;

describe("check-headline-figures", () => {
  it.each([
    ["a plain class list", '<p className="text-xl font-semibold">{n}</p>'],
    ["a prefix", '<dd className="text-base md:text-lg">{n}</dd>'],
    ["a template", "<p className={`mt-1 text-xl ${tone}`}>{n}</p>"],
    [
      "a size past an interpolation",
      "<p className={`${tone} text-xl`}>{n}</p>",
    ],
    ["cn()", '<p className={cn("text-lg", tone)}>{n}</p>'],
    ["a condition", '<p className={big ? "text-2xl" : "text-sm"}>{n}</p>'],
    [
      "a smaller figure",
      '<span className="text-base font-semibold tabular-nums">{n}</span>',
    ],
  ])("fails on a figure drawn with %s", (_, text) => {
    expect(count(text)).toBe(1);
  });

  it("fails on a size kept away from its element", () => {
    expect(count('const SIZE = "text-xl font-semibold";')).toBe(1);
    expect(count('const Tile = ({ size = "text-xl" }) => null;')).toBe(1);
  });

  it("fails on a size given to StatFigure, and on nothing else there", () => {
    expect(count('<StatFigure className="text-sm">{n}</StatFigure>')).toBe(1);
    expect(count('<StatFigure className="mt-1 block">{n}</StatFigure>')).toBe(
      0,
    );
  });

  it("leaves titles, controls and ordinary text alone", () => {
    expect(count('<h2 className="text-lg font-semibold">Sales</h2>')).toBe(0);
    expect(count('<DialogTitle className="text-lg">Sales</DialogTitle>')).toBe(
      0,
    );
    expect(count('<QuantityInput className="text-lg" />')).toBe(0);
    expect(count('<td className="text-sm tabular-nums">{n}</td>')).toBe(0);
    expect(count('<p className="text-base font-medium">{day}</p>')).toBe(0);
  });

  it("judges a figure inside a title's own content by its own element", () => {
    expect(count('<h2><span className="text-xl">{n}</span></h2>')).toBe(1);
  });

  it("allows an exception its number of places, no more and no fewer", () => {
    const file = "modules/rentals/components/PeriodCard.tsx";
    const one = '<div className="text-lg">{day}</div>';
    expect(problemsIn(file, one)).toEqual([]);
    expect(problemsIn(file, `<>${one}${one}</>`)).toHaveLength(2);
    expect(problemsIn(file, "<div />")).toHaveLength(1);
    expect(problemsIn("other.tsx", one)).toHaveLength(1);
  });
});
