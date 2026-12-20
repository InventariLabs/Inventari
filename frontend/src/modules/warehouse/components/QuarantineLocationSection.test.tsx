import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@/test/utils";
import { QuarantineLocationSection } from "./QuarantineLocationSection";

vi.mock("@/modules/warehouse/components/LocationField", () => ({
  LocationField: () => null,
}));

function renderSection(quarantineLocationId: string) {
  render(
    <QuarantineLocationSection
      quarantineLocationId={quarantineLocationId}
      onQuarantineLocationIdChange={vi.fn()}
      titleClassName=""
      descriptionClassName=""
    />,
  );
}

describe("QuarantineLocationSection", () => {
  it("says what cannot be received while no location is chosen", () => {
    renderSection("");

    expect(screen.getByRole("status")).toHaveTextContent(
      /cannot be completed now/,
    );
  });

  it("says nothing once one is", () => {
    renderSection("loc-1");

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
