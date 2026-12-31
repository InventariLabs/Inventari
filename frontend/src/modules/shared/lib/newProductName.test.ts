import { describe, expect, it } from "vitest";
import { GS1_SEPARATOR } from "@/module-sdk";
import { isNewProductName } from "./newProductName";

const found = [{ name: "Peklosól", sku: "PS-1", barcode: "20012345" }];

describe("isNewProductName", () => {
  it.each(["Sól", " Sól ", "501", "7 Up", "Box 12345678"])(
    "takes %j for a name of its own",
    (typed) => expect(isNewProductName(typed, found)).toBe(true),
  );

  it.each([
    ["nothing", "  "],
    ["a listed name in another case", " PEKLOSÓL "],
    ["a listed SKU", "ps-1"],
    ["a listed barcode", "20012345"],
    ["a barcode", "5901234123457"],
    ["a hyphenated ISBN", "978-83-7578-063-5"],
    ["an ISBN-10 ending in X", "0-8044-2957-X"],
    ["a supplier's code", `10LOT${GS1_SEPARATOR}17`],
  ])("does not take %s for one", (_what, typed) =>
    expect(isNewProductName(typed, found)).toBe(false),
  );
});
