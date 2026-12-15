import { describe, expect, it } from "vitest";
import { documentScanTarget } from "@/lib/scan/scanSubject";
import type { LabelScanView } from "@/types";

function scannedDraft(type: string): LabelScanView {
  return {
    status: "document",
    label_code: "COR/1",
    action: "open_document",
    document: { id: "d1", number: "DRAFT-1", status: "DRAFT", type },
    document_mode: "continue",
  };
}

describe("scanning a correction draft", () => {
  it("opens its page without the edit form the server refuses", () => {
    expect(documentScanTarget(scannedDraft("CORRECTION"))).toBe(
      "/warehouse/documents/d1",
    );
  });

  it("still continues an ordinary draft into its edit form", () => {
    expect(documentScanTarget(scannedDraft("IN"))).toBe(
      "/warehouse/documents/d1#edit",
    );
  });
});
