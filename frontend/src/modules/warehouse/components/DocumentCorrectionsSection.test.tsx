import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/utils";
import { DocumentCorrectionsSection } from "./DocumentCorrectionsSection";

describe("DocumentCorrectionsSection", () => {
  it("pads its title like the document's other cards", () => {
    renderWithProviders(
      <DocumentCorrectionsSection
        corrections={[]}
        documentType="IN"
        correctionsTitle="Corrections"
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

  it("names each correction's change and what the line stands at now", () => {
    renderWithProviders(
      <DocumentCorrectionsSection
        corrections={[
          {
            id: "corr-1",
            number: "COR/2026/001",
            type: "CORRECTION",
            status: "COMPLETED",
            created_at: "2026-12-17T10:00:00Z",
            reason_code: "WRONG_QUANTITY",
            lines: [
              {
                line_number: 1,
                name: "Rolled Oats",
                quantity_delta: "-45",
                resulting_quantity: "5",
                uom_symbol: "pcs",
              },
            ],
          },
        ]}
        documentType="IN"
        correctionsTitle="Corrections"
        correctionsNoneText="No corrections"
        formatReason={() => "Wrong quantity"}
        formatDate={() => "2026-12-17"}
      />,
    );

    expect(screen.getByText(/Rolled Oats/)).toHaveTextContent(
      /Rolled Oats: -45 pcs\. · After correction: 5 pcs\./,
    );
  });
});
