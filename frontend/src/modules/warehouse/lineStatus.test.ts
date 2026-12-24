import { describe, expect, it } from "vitest";
import type { DocumentLineStatus } from "@/modules/warehouse/types";
import { documentLine, warehouseDocument } from "@/test/factories/documents";
import type { TranslateFn } from "@/types/i18n";
import { getDocumentLineStatus, linesProgress } from "./lineStatus";

describe("getDocumentLineStatus", () => {
  it("reads wire quantities numerically, not lexicographically", () => {
    // The API ships decimal strings, and for lines without the backend's
    // own line_status this function decides: "3.000" >= "10.000" is true
    // read as text, which crowned a line done 3 of 10 as DONE.
    const line = {
      quantity: "10.000",
      expected_quantity: "10.000",
      done_quantity: "3.000",
    } as unknown as Parameters<typeof getDocumentLineStatus>[0];

    expect(getDocumentLineStatus(line, "COMPLETED")).toBe("PARTIAL");
  });

  it("calls a fully executed line done", () => {
    const line = {
      quantity: "10.000",
      expected_quantity: "10.000",
      done_quantity: "10.000",
    } as unknown as Parameters<typeof getDocumentLineStatus>[0];

    expect(getDocumentLineStatus(line, "COMPLETED")).toBe("DONE");
  });
});

describe("linesProgress", () => {
  const t: TranslateFn = (key, options) => `${key} ${JSON.stringify(options)}`;
  const receipt = (...statuses: DocumentLineStatus[]) =>
    warehouseDocument({
      type: "IN",
      status: "COMPLETED",
      lines: statuses.map((line_status) => documentLine({ line_status })),
    });

  it("counts what was received while nothing has a discrepancy", () => {
    expect(linesProgress(t, receipt("DONE", "PENDING"))).toBe(
      'warehouse:detail.linesReceived {"count":1,"total":2}',
    );
  });

  it("counts a line closed with a discrepancy as handled, not received", () => {
    const progress = linesProgress(t, receipt("EXCEPTION", "EXCEPTION"));
    expect(progress).toContain(
      'executionSummaryLines {"handledLines":2,"totalLines":2}',
    );
    expect(progress).toContain('summaryExceptions {"count":2}');
    expect(progress).not.toContain("linesReceived");
  });
});
