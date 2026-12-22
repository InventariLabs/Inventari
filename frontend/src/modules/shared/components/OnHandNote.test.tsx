import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@/test/utils";
import { OnHandNote, type OnHand } from "./OnHandNote";

vi.mock("@/modules/shared/hooks/useUoms", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/shared/hooks/useUoms")>()),
  useFlatUoms: () => ({
    data: [
      { id: "kg", factor: "1" },
      { id: "g", factor: "0.001" },
    ],
  }),
}));

const kilograms: OnHand = { quantity: 8, uom_id: "kg", uom_symbol: "kg" };

function renderNote(quantity: number, uomId: string) {
  render(<OnHandNote onHand={kilograms} quantity={quantity} uomId={uomId} />);
}

describe("OnHandNote", () => {
  it("compares a line counted in another unit after converting it", () => {
    renderNote(9000, "g");

    expect(screen.getByRole("status")).toHaveTextContent(
      "More than the 8 kg in stock",
    );
  });

  it("only states the figure while the line fits in it", () => {
    renderNote(500, "g");

    expect(screen.getByText("In stock: 8 kg")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("names the place the picked stock stands on", () => {
    render(
      <OnHandNote
        onHand={{ ...kilograms, location_name: "Fridge B" }}
        quantity={1}
        uomId="kg"
      />,
    );

    expect(screen.getByText("In stock at Fridge B: 8 kg")).toBeInTheDocument();
  });
});
