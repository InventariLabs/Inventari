// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  missingSpecimens,
  specimensIn,
  variantsOf,
} from "./check-component-catalogue.mjs";

const BUTTON = `const buttonVariants = cva("base", {
  variants: {
    variant: { default: "bg-a", primary: "bg-a", ghost: "bg-b" },
    size: { default: "h-1", md: "h-1", icon: "p-2" },
  },
  compoundVariants: [
    { size: "icon", variant: ["default", "primary"], className: "w-1" },
  ],
  defaultVariants: { variant: "default", size: "default" },
});`;

const ALL = `<>
  <S id="a"><Button>Save</Button></S>
  <S id="b"><Button size="icon" variant="ghost" /></S>
</>;`;

describe("missingSpecimens", () => {
  it("takes a specimen without an attribute as the default one", () => {
    expect(missingSpecimens("Button", BUTTON, [ALL])).toEqual([]);
  });

  it("reports a new variant and a new size", () => {
    const grown = BUTTON.replace('ghost: "bg-b"', '$&, loud: "bg-c"').replace(
      'icon: "p-2"',
      '$&, xl: "h-9"',
    );

    expect(missingSpecimens("Button", grown, [ALL])).toEqual([
      "Button variant loud",
      "Button size xl",
    ]);
  });

  it("reports a new name even when it looks like a shown one", () => {
    const grown = BUTTON.replace('ghost: "bg-b"', '$&, plain: "bg-b"');

    expect(missingSpecimens("Button", grown, [ALL])).toEqual([
      "Button variant plain",
    ]);
  });

  it("reports a second name once its look moves away", () => {
    const changed = BUTTON.replace('md: "h-1"', 'md: "h-2"').replace(
      '["default", "primary"]',
      '["default"]',
    );

    expect(missingSpecimens("Button", changed, [ALL])).toEqual([
      "Button variant primary",
      "Button size md",
    ]);
  });

  it("does not count a button outside a specimen", () => {
    const loose = `<><Button /><Sheet><Button variant="ghost" /></Sheet></>;`;

    expect(specimensIn(loose, "Button")).toEqual([]);
  });

  it("refuses a component whose variants it cannot find", () => {
    expect(() => variantsOf("export const Button = () => null;")).toThrow(
      /cva/,
    );
  });
});
