// @vitest-environment node
import { describe, expect, it } from "vitest";
import { foldHyphens, scannedCode } from "./scannedCode";

describe("scannedCode", () => {
  it.each([
    "https://wh.example.test/labels/scan/A-02-01",
    "https://wh.example.test/s/A-02-01",
    "https://wh.example.test/scan?code=A-02-01",
    "  A-02-01\n",
  ])("reads %s as the shelf code", (raw) => {
    expect(scannedCode(raw)).toBe("A-02-01");
  });

  it("decodes a code that was quoted in the address", () => {
    expect(scannedCode("https://wh.example.test/s/IN/2026/0001")).toBe(
      "IN/2026/0001",
    );
    expect(scannedCode("https://wh.example.test/s/A%20B%231")).toBe("A B#1");
  });

  it.each([
    "5901234123457",
    "https://elsewhere.example/docs/page",
    "https://wh.example.test/s/",
    "http://[wh/s/STM-K9XP",
  ])("leaves %s as it was read", (raw) => {
    expect(scannedCode(raw)).toBe(raw);
  });
});

describe("foldHyphens", () => {
  it.each(["978-83-7578-063-5", "978-8375780635", "978 - 83 - 7578 - 063 - 5"])(
    "reads the printed ISBN %s as its barcode",
    (printed) => {
      expect(foldHyphens(printed)).toBe("9788375780635");
    },
  );

  it.each([
    "LOT-2026-A",
    "12-345-678",
    // Thirteen digits with a wrong check digit.
    "978-83-7578-063-4",
    "83-7578-063-5",
    "9788375780635",
    "978 83 7578 063 5",
  ])("leaves %s as typed", (code) => {
    expect(foldHyphens(code)).toBe(code);
  });
});
