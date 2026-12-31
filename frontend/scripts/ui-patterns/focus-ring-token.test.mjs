import { describe, expect, it } from "vitest";
import focusRingToken from "./focus-ring-token.mjs";

const findings = (classes) =>
  focusRingToken.run([
    { path: "Fixture.tsx", text: `<a className="${classes}" />` },
  ]).findings;

describe("focus-ring-token", () => {
  it.each([
    ["a step", "focus-visible:ring-2 focus-visible:ring-primary-500"],
    ["a step on a field's border", "focus:border-primary-500"],
    ["a step on the outline", "focus-visible:outline-accent-500"],
    [
      "a step on a stretched link",
      "focus-visible:after:ring-2 focus-visible:after:ring-primary-500",
    ],
    [
      "a step beside a hidden input",
      "peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500",
    ],
    ["a step around a box", "focus-within:border-primary-400"],
    ["a faint ring alone", "focus-visible:ring-2 focus-visible:ring-ring/40"],
    ["a width without a colour", "focus-visible:ring-2 rounded-full"],
  ])("reports %s", (_name, classes) => {
    expect(findings(classes)).toEqual(["Fixture.tsx:1"]);
  });

  it.each([
    ["the token", "focus-visible:ring-2 focus-visible:ring-ring"],
    [
      "the token on a stretched link",
      "focus-visible:after:ring-2 focus-visible:after:ring-ring",
    ],
    [
      "a field's border with its glow",
      "focus:ring-2 focus:ring-ring/20 focus:border-ring",
    ],
    [
      "a field in error",
      "border-red-500 focus:ring-red-500/20 focus:border-red-500",
    ],
    ["the ring moved inside", "focus-visible:ring-inset"],
    ["a selected frame, which is not focus", "ring-2 ring-primary-500"],
  ])("leaves %s", (_name, classes) => {
    expect(findings(classes)).toEqual([]);
  });

  it("reads a class list a helper returns", () => {
    const text = `export const FIELD =\n  "border focus:border-primary-500";`;
    expect(focusRingToken.run([{ path: "field.ts", text }]).findings).toEqual([
      "field.ts:2",
    ]);
  });
});
