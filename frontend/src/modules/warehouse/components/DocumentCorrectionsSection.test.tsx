import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/utils";
import { DocumentCorrectionsSection } from "./DocumentCorrectionsSection";

describe("DocumentCorrectionsSection", () => {
  it("pads its title like the document's other cards", () => {
    renderWithProviders(
      <DocumentCorrectionsSection
        corrections={[]}
        documentType="IN"
        onNewCorrection={vi.fn()}
        correctionsTitle="Corrections"
        correctionsNewText="New correction"
        correctionsNoneText="No corrections"
        formatReason={(code) => code}
        formatDate={() => "2026-12-17"}
      />,
    );

    const heading = screen.getByRole("heading", { level: 2 });
    const card = heading.closest("div.rounded-xl");
    expect(card?.className).toContain("p-4");
    expect(card?.className).toContain("sm:p-6");
  });

  it("shows what each correction changed, with its quantity", () => {
    renderWithProviders(
      <DocumentCorrectionsSection
        corrections={[
          {
            id: "c-1",
            number: "COR/2026/001",
            type: "CORRECTION",
            status: "COMPLETED",
            created_at: "2026-09-01T16:40:00Z",
            reason_code: "WRONG_QUANTITY",
            lines: [
              {
                name: "UHT Milk 3.2%",
                quantity: "-24.000",
                uom: {
                  id: "uom-1",
                  symbol: "pcs",
                  name: "Piece",
                  rounding: "1",
                },
              },
            ],
          },
        ]}
        documentType="IN"
        onNewCorrection={vi.fn()}
        correctionsTitle="Corrections"
        correctionsNewText="New correction"
        correctionsNoneText="No corrections"
        formatReason={() => "Wrong quantity"}
        formatDate={() => "2026-09-01 16:40"}
      />,
    );

    expect(screen.getByText("UHT Milk 3.2%: -24 pcs.")).toBeInTheDocument();
  });
});
