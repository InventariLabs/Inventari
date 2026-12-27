import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/utils";
import { StockMovesTable } from "./StockMovesTable";
import { formatDate, formatDateTime } from "@/utils/formatters";
import type { StockMoveRow } from "@/lib/api/stockMoves";

vi.mock("@/contexts/ModulesContext", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/contexts/ModulesContext")>();
  return {
    ...actual,
    useModules: () => ({ isModuleEnabled: () => true }),
  };
});

vi.mock("@/modules/inventory/moveSourceLink", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/modules/inventory/moveSourceLink")>();
  return {
    ...actual,
    useMoveSourceLink: () => (move: { reference_id?: string | null }) =>
      move.reference_id ? `/warehouse/documents/${move.reference_id}` : null,
  };
});

// The register's answer stands in; what the table does with it is the
// behavior under test.
const registerAnswer: {
  data: Record<string, { number: string; document_date?: string }> | undefined;
} = {
  data: {},
};
vi.mock("@/modules/inventory/hooks/useDocumentNumbers", () => ({
  useDocumentNumbers: () => registerAnswer,
}));

const move = (over: Partial<StockMoveRow>): StockMoveRow =>
  ({
    id: "m-1",
    product_name: "Rye flour",
    quantity: "2",
    uom_symbol: "kg",
    from_location_name: null,
    to_location_name: "Aisle 1",
    lot_name: "L-1",
    user_name: "Keeper",
    completed_at: "2026-09-01T08:00:00Z",
    created_at: "2026-09-01T08:00:00Z",
    reference_type: "document",
    reference_id: "doc-1",
    ...over,
  }) as StockMoveRow;

describe("the SOURCE column names the source, not only its kind", () => {
  it("names a document source with its number", () => {
    registerAnswer.data = { "doc-1": { number: "PZ/2026/001" } };
    renderWithProviders(<StockMovesTable moves={[move({})]} />);

    expect(screen.getByText("PZ/2026/001")).toBeInTheDocument();
    expect(screen.queryByText("Document")).not.toBeInTheDocument();
    // The document link measured 79x20 on a phone. The badge inside it is
    // not the target — the anchor around it is, and that is what carries
    // the floor: 44 below `md`, 32 with a pointer.
    const link = screen.getByText("PZ/2026/001").closest("a");
    expect(link?.className).toContain("min-h-touch");
    expect(link?.className).toContain("md:min-h-8");
  });

  it("leads from the product's name to where it stands", () => {
    registerAnswer.data = {};
    renderWithProviders(
      <StockMovesTable moves={[move({ product_template_id: "p-1" })]} />,
    );

    expect(screen.getByRole("link", { name: "Rye flour" })).toHaveAttribute(
      "href",
      "/inventory/stock?template=p-1",
    );
  });

  it("shows a source with a page as a link, not as a status label", () => {
    registerAnswer.data = { "doc-1": { number: "PZ/2026/001" } };
    renderWithProviders(<StockMovesTable moves={[move({})]} />);

    expect(
      screen.getByRole("link", { name: "Document PZ/2026/001" }),
    ).toHaveClass("text-on-primary");
  });

  it("keeps the kind word when the register has not answered", () => {
    registerAnswer.data = {};
    renderWithProviders(<StockMovesTable moves={[move({})]} />);

    expect(screen.getByText("Document")).toBeInTheDocument();
  });

  it("names other kinds as it always did", () => {
    registerAnswer.data = {};
    renderWithProviders(
      <StockMovesTable
        moves={[move({ reference_type: "adjustment", reference_id: "st-1" })]}
      />,
    );

    expect(screen.getByText("Stock take")).toBeInTheDocument();
  });
});

describe("a correction names the shelf and the removal names its reason", () => {
  it("reads a quantity correction without an outside end", () => {
    registerAnswer.data = {};
    renderWithProviders(
      <StockMovesTable
        moves={[
          move({
            reference_type: "correction",
            reference_id: "item-1",
            from_location_id: null,
            from_location_name: null,
            to_location_id: "aisle",
            reason: "USED",
          }),
        ]}
      />,
    );

    expect(screen.getByText("Correction")).toBeInTheDocument();
    expect(screen.getByText("Consumed")).toBeInTheDocument();
    expect(screen.queryByText("outside")).not.toBeInTheDocument();
    expect(screen.getByRole("cell", { name: /^\+/ })).toBeInTheDocument();
  });

  it("keeps reading an imported correction as one, under its import", () => {
    registerAnswer.data = {};
    renderWithProviders(
      <StockMovesTable
        moves={[
          move({
            reference_type: "import",
            reference_id: "item-1",
            from_location_id: null,
            from_location_name: null,
            to_location_id: "aisle",
            reason: "correction",
          }),
        ]}
      />,
    );

    expect(screen.getByText("Import")).toBeInTheDocument();
    expect(screen.getByText("Correction")).toBeInTheDocument();
    expect(screen.queryByText("outside")).not.toBeInTheDocument();
  });

  it("signs a correction downwards with a minus", () => {
    registerAnswer.data = {};
    renderWithProviders(
      <StockMovesTable
        moves={[
          move({
            reference_type: "correction",
            reference_id: "item-1",
            from_location_id: "aisle",
            from_location_name: "Aisle 1",
            to_location_id: null,
            to_location_name: null,
          }),
        ]}
      />,
    );

    expect(screen.getByRole("cell", { name: /^−/ })).toBeInTheDocument();
  });

  it("tells a use from a disposal beside the source", () => {
    registerAnswer.data = {};
    renderWithProviders(
      <StockMovesTable
        moves={[
          move({
            id: "used",
            reference_type: "item",
            reference_id: "item-1",
            from_location_id: "aisle",
            from_location_name: "Aisle 1",
            to_location_id: null,
            to_location_name: null,
            reason: "USED",
          }),
          move({
            id: "disposed",
            product_name: "Yoghurt",
            reference_type: "item",
            reference_id: "item-2",
            from_location_id: "aisle",
            from_location_name: "Aisle 1",
            to_location_id: null,
            to_location_name: null,
            reason: "DISPOSED",
          }),
        ]}
      />,
    );

    expect(screen.getByText("Consumed")).toBeInTheDocument();
    expect(screen.getByText("Disposed")).toBeInTheDocument();
  });
});

describe("the batch column carries the date of the goods that left", () => {
  it("writes the date as the column of when does, and keeps a name whole", () => {
    registerAnswer.data = {};
    renderWithProviders(
      <StockMovesTable
        moves={[
          move({ expiry_date: "2026-10-25", user_name: "Ada Many Admin" }),
        ]}
      />,
    );

    expect(
      screen.getByText(`Expires ${formatDate("2026-10-25")}`),
    ).toBeInTheDocument();
    expect(screen.getByText("Ada Many Admin")).toHaveClass("whitespace-nowrap");
  });

  it("shows the date under the batch", () => {
    registerAnswer.data = {};
    renderWithProviders(
      <StockMovesTable moves={[move({ expiry_date: "2026-10-25" })]} />,
    );

    expect(screen.getByText("Expires Oct 25, 2026")).toBeInTheDocument();
  });

  it("shows no date for a move without one", () => {
    registerAnswer.data = {};
    renderWithProviders(<StockMovesTable moves={[move({})]} />);

    expect(screen.queryByText(/Expires/)).not.toBeInTheDocument();
  });
});

describe("a location carried with its stock reads as where it went", () => {
  it("routes the row from the path it left to the path it reached", () => {
    registerAnswer.data = {};
    renderWithProviders(
      <StockMovesTable
        moves={[
          move({
            from_location_id: "shelf-a",
            from_location_name: "Shelf A",
            to_location_id: "shelf-a",
            to_location_name: "Shelf A",
            reference_type: "location_relocation",
            reference_id: "reloc-1",
            relocated_location_name: "Cold Storage",
            relocated_from_path: "Main Warehouse",
            relocated_to_path: "Pantry Building",
          }),
        ]}
      />,
    );

    // The shelf is the same on both ends — the location kept its id — so
    // naming it twice would say nothing moved. The location carried is
    // named at the end of both paths, not only the parents it left and
    // reached.
    expect(screen.queryByText("Shelf A")).not.toBeInTheDocument();
    expect(
      screen.getByText("Main Warehouse › Cold Storage"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Pantry Building › Cold Storage"),
    ).toBeInTheDocument();
    expect(screen.getByText("Moved with Cold Storage")).toBeInTheDocument();
  });

  it("names a location moved from the top level by its name alone", () => {
    registerAnswer.data = {};
    renderWithProviders(
      <StockMovesTable
        moves={[
          move({
            from_location_id: "shelf-a",
            to_location_id: "shelf-a",
            reference_type: "location_relocation",
            reference_id: "reloc-1",
            relocated_location_name: "Cold Storage",
            relocated_from_path: null,
            relocated_to_path: "Pantry Building",
          }),
        ]}
      />,
    );

    expect(screen.getByText("Cold Storage")).toBeInTheDocument();
    expect(
      screen.getByText("Pantry Building › Cold Storage"),
    ).toBeInTheDocument();
  });

  it("names a movement made before the move by the path the shelf had then", () => {
    registerAnswer.data = {};
    renderWithProviders(
      <StockMovesTable
        moves={[
          move({
            from_location_id: null,
            to_location_id: "shelf-a",
            to_location_name: "Shelf A",
            to_location_path: "Main Warehouse › Cold Storage › Shelf A",
          }),
        ]}
      />,
    );

    expect(
      screen.getByText("Main Warehouse › Cold Storage › Shelf A"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Shelf A")).not.toBeInTheDocument();
  });
});

describe("the date of a movement its document files under another day", () => {
  it("names both the moment and the document date", () => {
    registerAnswer.data = {
      "doc-1": { number: "PZ/2026/001", document_date: "2026-08-02" },
    };
    renderWithProviders(<StockMovesTable moves={[move({})]} />);

    expect(
      screen.getByText(`Done: ${formatDateTime("2026-09-01T08:00:00Z")}`),
    ).toBeInTheDocument();
    expect(
      screen.getByText(`Document date: ${formatDate("2026-08-02")}`),
    ).toBeInTheDocument();
  });

  it("says one date where the two fall on one day", () => {
    registerAnswer.data = {
      "doc-1": { number: "PZ/2026/001", document_date: "2026-09-01" },
    };
    renderWithProviders(<StockMovesTable moves={[move({})]} />);

    expect(
      screen.getByText(formatDateTime("2026-09-01T08:00:00Z")),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Document date/)).not.toBeInTheDocument();
  });
});

describe("a movement an API key made", () => {
  it("names the key under its owner, with the words given for it", () => {
    renderWithProviders(
      <StockMovesTable
        moves={[
          move({ api_key_name: "Pantry assistant", note: "Two jars broke" }),
        ]}
      />,
    );

    expect(screen.getByText("Pantry assistant")).toBeInTheDocument();
    expect(screen.getByText('„Two jars broke"')).toBeInTheDocument();
  });
});
