// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  exampleReceiptNumber,
  numberingSeriesWouldChange,
} from "./exampleNumber";

describe("exampleReceiptNumber — the preview follows the profile", () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");

  it("uses the receipt label the profile names under {TYPE_LABEL}", () => {
    expect(
      exampleReceiptNumber({
        numberingFormat: "{TYPE_LABEL}/{YEAR}/{SEQ:04d}",
        numberPadding: 4,
        receiptLabel: "PZ",
      }),
    ).toBe(`PZ/${year}/0001`);
  });

  it("uses the short code when the label is blank", () => {
    expect(
      exampleReceiptNumber({
        numberingFormat: "{TYPE_LABEL}/{YEAR}/{MONTH}/{SEQ:04d}",
        numberPadding: 4,
        receiptLabel: "  ",
      }),
    ).toBe(`IN/${year}/${month}/0001`);
  });

  it("writes the short code under {TYPE} even when a label is set", () => {
    expect(
      exampleReceiptNumber({
        numberingFormat: "{TYPE}/{YEAR}/{SEQ:03d}",
        numberPadding: 3,
        receiptLabel: "PZ",
      }),
    ).toBe(`IN/${year}/001`);
  });
});

describe("numberingSeriesWouldChange", () => {
  const saved = {
    numberingFormat: "{TYPE_LABEL}/{YEAR}/{SEQ:04d}",
    typeLabels: { IN: "PZ", OUT: "WZ" },
  };

  it("reports a label change under {TYPE_LABEL} as a new series", () => {
    expect(
      numberingSeriesWouldChange(saved, {
        numberingFormat: "{TYPE_LABEL}/{YEAR}/{SEQ:04d}",
        typeLabels: { IN: "PZ", OUT: "WZ2" },
      }),
    ).toBe(true);
  });

  it("reports clearing a label that the format writes as a new series", () => {
    expect(
      numberingSeriesWouldChange(saved, {
        numberingFormat: "{TYPE_LABEL}/{YEAR}/{SEQ:04d}",
        typeLabels: { OUT: "WZ" },
      }),
    ).toBe(true);
  });

  it("keeps quiet for a label the format does not write", () => {
    expect(
      numberingSeriesWouldChange(
        {
          numberingFormat: "{TYPE}/{YEAR}/{SEQ:03d}",
          typeLabels: { IN: "PZ" },
        },
        {
          numberingFormat: "{TYPE}/{YEAR}/{SEQ:03d}",
          typeLabels: { IN: "PZ2" },
        },
      ),
    ).toBe(false);
  });

  it("keeps quiet for a padding rewrite of the same shape", () => {
    expect(
      numberingSeriesWouldChange(
        {
          numberingFormat: "{TYPE_LABEL}/{YEAR}/{SEQ:04d}",
          typeLabels: { IN: "PZ" },
        },
        {
          numberingFormat: "{TYPE_LABEL}/{YEAR}/{SEQ:06d}",
          typeLabels: { IN: "PZ" },
        },
      ),
    ).toBe(false);
  });

  it("reports a format change that reaches a prefix", () => {
    expect(
      numberingSeriesWouldChange(
        {
          numberingFormat: "{TYPE}/{YEAR}/{SEQ:03d}",
          typeLabels: { IN: "PZ" },
        },
        {
          numberingFormat: "{TYPE_LABEL}/{YEAR}/{SEQ:03d}",
          typeLabels: { IN: "PZ" },
        },
      ),
    ).toBe(true);
  });

  it("compares the prefix as a template, not only today's date", () => {
    expect(
      numberingSeriesWouldChange(
        { numberingFormat: "{TYPE}/{YEAR}/{SEQ:03d}", typeLabels: null },
        {
          numberingFormat: `{TYPE}/${new Date().getFullYear()}/{SEQ:03d}`,
          typeLabels: null,
        },
      ),
    ).toBe(true);
  });

  it("keeps quiet when labels are only re-trimmed", () => {
    expect(
      numberingSeriesWouldChange(
        {
          numberingFormat: "{TYPE_LABEL}/{YEAR}/{SEQ:04d}",
          typeLabels: { IN: "PZ" },
        },
        {
          numberingFormat: "{TYPE_LABEL}/{YEAR}/{SEQ:04d}",
          typeLabels: { IN: " PZ " },
        },
      ),
    ).toBe(false);
  });
});

describe("a type's own format", () => {
  const year = new Date().getFullYear();

  it("numbers the example ahead of the profile's format, with its own digits", () => {
    expect(
      exampleReceiptNumber({
        numberingFormat: "{TYPE}/{YEAR}/{SEQ:03d}",
        numberPadding: 3,
        receiptLabel: "PZ",
        receiptSequenceFormat: "{TYPE_LABEL}/{YEAR}/{SEQ:04d}",
      }),
    ).toBe(`PZ/${year}/0001`);
  });

  it("makes a label change a new series when the type's format writes the label", () => {
    expect(
      numberingSeriesWouldChange(
        {
          numberingFormat: "{TYPE}/{YEAR}/{SEQ:03d}",
          typeLabels: { IN: "PZ" },
          sequenceFormats: { IN: "{TYPE_LABEL}/{YEAR}/{SEQ:04d}" },
        },
        {
          numberingFormat: "{TYPE}/{YEAR}/{SEQ:03d}",
          typeLabels: { IN: "PZ2" },
          sequenceFormats: { IN: "{TYPE_LABEL}/{YEAR}/{SEQ:04d}" },
        },
      ),
    ).toBe(true);
  });

  it("says nothing when the type's format ignores what the global one writes", () => {
    expect(
      numberingSeriesWouldChange(
        {
          numberingFormat: "{TYPE_LABEL}/{YEAR}/{SEQ:03d}",
          typeLabels: { IN: "PZ" },
          sequenceFormats: { IN: "{TYPE}/{YEAR}/{SEQ:04d}" },
        },
        {
          numberingFormat: "{TYPE_LABEL}/{YEAR}/{SEQ:03d}",
          typeLabels: { IN: "PZ2" },
          sequenceFormats: { IN: "{TYPE}/{YEAR}/{SEQ:04d}" },
        },
      ),
    ).toBe(false);
  });
});

describe("while a type's own format cannot be seen", () => {
  const global = "{TYPE}/{YEAR}/{SEQ:03d}";

  it("counts a label edit, since the type's own format may write the label", () => {
    expect(
      numberingSeriesWouldChange(
        { numberingFormat: global, typeLabels: { IN: "PZ" } },
        {
          numberingFormat: global,
          typeLabels: { IN: "PZ2" },
          sequenceFormatsUnknown: true,
        },
      ),
    ).toBe(true);
  });

  it("counts a change of the profile's format beyond its digits", () => {
    expect(
      numberingSeriesWouldChange(
        { numberingFormat: global },
        {
          numberingFormat: "{TYPE}-{YEAR}-{SEQ:03d}",
          sequenceFormatsUnknown: true,
        },
      ),
    ).toBe(true);
  });

  it("counts a format change that drops a saved label from the prefix", () => {
    expect(
      numberingSeriesWouldChange(
        {
          numberingFormat: "{TYPE_LABEL}/{YEAR}/{SEQ:03d}",
          typeLabels: { IN: "PZ" },
        },
        {
          numberingFormat: global,
          typeLabels: { IN: "PZ" },
          sequenceFormatsUnknown: true,
        },
      ),
    ).toBe(true);
  });

  it("says nothing about a padding rewrite or an untouched table", () => {
    expect(
      numberingSeriesWouldChange(
        { numberingFormat: global, typeLabels: { IN: "PZ" } },
        {
          numberingFormat: "{TYPE}/{YEAR}/{SEQ:05d}",
          typeLabels: { IN: "PZ" },
          sequenceFormatsUnknown: true,
        },
      ),
    ).toBe(false);
  });
});
