import { describe, expect, it } from "vitest";

import i18n from "@/i18n/config";
import { documentRow, warehouseDocument } from "@/test/factories/documents";
import { formatDateTime } from "@/utils/formatters";

import { exportDocumentsCsv } from "./csvExport";

const correction = documentRow(
  warehouseDocument({
    number: "KOR/2026/001",
    type: "CORRECTION",
    status: "COMPLETED",
    partner_snapshot: null,
    created_at: "2026-12-01T09:30:00Z",
    total_net: "-68.05",
    total_gross: "-83.70",
    currency: "PLN",
  }),
);

describe("exportDocumentsCsv", () => {
  it("writes the file in the reader's words and numbers", async () => {
    await i18n.changeLanguage("pl");

    const [header, row] = exportDocumentsCsv(
      [correction],
      i18n.t.bind(i18n),
    ).split("\n");

    expect(header.split(",").at(-1)).toBe("Waluta");
    expect(row).toContain("Korekta (KOR),Zakończone");
    expect(row).toContain(`"${formatDateTime(correction.created_at)}"`);
    expect(row).toContain(`"-83,70",PLN`);
    await i18n.changeLanguage("en");
  });
});
