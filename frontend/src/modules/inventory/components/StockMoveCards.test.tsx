import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@/test/utils";
import { StockMoveCards } from "./StockMoveCards";
import { formatDate, formatDateTime } from "@/utils/formatters";
import type { StockMoveRow } from "@/lib/api/stockMoves";

// The register's answer for a document source.
vi.mock("@/modules/inventory/hooks/useDocumentNumbers", () => ({
  useDocumentNumbers: () => ({
    data: {
      "doc-1": { number: "OUT/2026/001", document_date: "2026-05-04" },
    },
  }),
}));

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

  it("keeps reading an imported correction as one, under its import", () => {
    render(
      <StockMoveCards
        moves={[
          {
            ...issue,
            reference_type: "import",
            reference_id: "item-1",
            from_location_id: null,
            from_location_name: null,
            to_location_id: "l1",
            to_location_name: "Aisle 1",
            reason: "correction",
          },
        ]}
      />,
    );

    expect(screen.getByText("Import")).toBeInTheDocument();
    expect(screen.getByText("Correction")).toBeInTheDocument();
    expect(screen.queryByText("outside")).not.toBeInTheDocument();
  });

  it.each([true, false])(
    "names both dates of a movement filed under another day (product %s)",
    (showProduct) => {
      render(
        <StockMoveCards
          showProduct={showProduct}
          moves={[
            { ...issue, reference_type: "document", reference_id: "doc-1" },
          ]}
        />,
      );

      const done = `Done: ${formatDateTime("2026-06-20T10:00:00Z")}`;
      const filed = `Document date: ${formatDate("2026-05-04")}`;
      expect(screen.getByText(done, { exact: false })).toBeInTheDocument();
      expect(screen.getByText(filed, { exact: false })).toBeInTheDocument();
    },
  );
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
