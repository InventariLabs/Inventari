import { describe, expect, it } from "vitest";
import { render, screen } from "@/test/utils";
import { StockMoveCards } from "./StockMoveCards";
import type { StockMoveRow } from "@/lib/api/stockMoves";

const issue: StockMoveRow = {
  id: "m1",
  organization_id: "o1",
  state: "DONE",
  product_template_id: "p1",
  product_name: "Rye flour",
  from_location_id: "l1",
  from_location_name: "Aisle 1",
  to_location_id: null,
  to_location_name: null,
  quantity: "8.000",
  uom_symbol: "kg",
  reference_type: null,
  reference_id: null,
  completed_at: "2026-06-20T10:00:00Z",
  created_at: "2026-06-20T10:00:00Z",
};

describe("StockMoveCards", () => {
  // jsdom lays nothing out, so the class that keeps the words on one line
  // beside a long path is what is pinned.
  it("keeps the word for the world outside on one line", () => {
    render(<StockMoveCards moves={[issue]} />);

    expect(screen.getByText("outside")).toHaveClass("whitespace-nowrap");
    expect(screen.getByText("Aisle 1")).not.toHaveClass("whitespace-nowrap");
  });

  it("leads from the product's name to where it stands", () => {
    render(<StockMoveCards moves={[issue]} />);

    expect(screen.getByRole("link", { name: "Rye flour" })).toHaveAttribute(
      "href",
      "/inventory/stock?template=p1",
    );
  });

  it("names a correction by its shelf alone and shows why a removal left", () => {
    render(
      <StockMoveCards
        moves={[
          {
            ...issue,
            reference_type: "correction",
            reference_id: "item-1",
            from_location_id: null,
            from_location_name: null,
            to_location_id: "l1",
            to_location_name: "Aisle 1",
            reason: "USED",
          },
        ]}
      />,
    );

    expect(screen.getByText("Correction")).toBeInTheDocument();
    expect(screen.getByText("Consumed")).toBeInTheDocument();
    expect(screen.getByText("Aisle 1")).toBeInTheDocument();
    expect(screen.queryByText("outside")).not.toBeInTheDocument();
    expect(screen.getByText(/^\+/)).toBeInTheDocument();
  });
});

describe("a movement card an API key made", () => {
  it("names the key, with the words given for it", () => {
    render(
      <StockMoveCards
        moves={[
          {
            ...issue,
            api_key_name: "Pantry assistant",
            note: "Two jars broke",
          },
        ]}
      />,
    );

    expect(screen.getByText("Pantry assistant")).toBeInTheDocument();
    expect(screen.getByText('„Two jars broke"')).toBeInTheDocument();
  });
});
