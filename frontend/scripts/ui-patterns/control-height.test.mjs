// @vitest-environment node
import { describe, expect, it } from "vitest";
import detector from "./control-height.mjs";

const run = (text, path = "modules/things/ThingForm.tsx") =>
  detector.run([{ path, text }]).findings;

describe("control-height", () => {
  it.each([
    ["on the element", `<button className="h-11 md:h-10" />`, "h-11"],
    ["as a floor", `<label className="flex min-h-[44px]" />`, "min-h-[44px]"],
    [
      "under a finger only",
      `<a className="touch:min-h-11" />`,
      "touch:min-h-11",
    ],
    ["in a branch", `<p className={on ? "h-9" : "p-2"} />`, "h-9"],
    ["in cn()", `<Link className={cn("flex h-12", x)} />`, "h-12"],
    ["in a template", "<p className={`h-10 ${x}`} />", "h-10"],
    ["in a constant", `const CHIP = "rounded-full h-8.5 h-10";`, "h-10"],
    ["as a square button", `<Button className="h-10 w-10" />`, "h-10"],
    [
      "as a square with a handler",
      `<div onClick={f} className="size-10" />`,
      "size-10",
    ],
  ])("reports a hand-written height %s", (_, text, found) => {
    expect(run(text)).toEqual([`modules/things/ThingForm.tsx:1  ${found}`]);
  });

  it.each([
    ["the names", `<button className="h-control min-h-touch md:h-10" />`],
    ["a step for a desktop", `<button className="h-control lg:h-9" />`],
    ["a picture nobody presses", `<img className="h-10 w-10" />`],
    ["a picture inside cn()", `<div className={cn("h-12 w-12", x)} />`],
    ["a size no control has", `<div className="h-6 h-48 min-h-0 max-h-10" />`],
    [
      "words that only look like one",
      `const a = "step-h-10x"; t("h-10.title");`,
    ],
  ])("lets %s through", (_, text) => {
    expect(run(text)).toEqual([]);
  });

  it("takes a marker with its reason, and refuses one without", () => {
    const marked = (reason) =>
      `<>\n{/* ui-patterns: allow control-height —${reason} */}\n<div className="h-12 w-full" />\n</>`;

    expect(run(marked(" a strip for a missing photo"))).toEqual([]);
    expect(run(marked(""))).toHaveLength(1);
  });

  it("leaves the shared components to state the sizes", () => {
    expect(run(`<button className="h-11" />`, "components/ui/New.tsx")).toEqual(
      [],
    );
  });
});
