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
});
