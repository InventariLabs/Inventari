import { describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/utils";
import DocumentMovesSlot from "./DocumentMovesSlot";

let enabledModules: string[] = ["warehouse"];
vi.mock("@/contexts/ModulesContext", async () => {
  const actual = await vi.importActual("@/contexts/ModulesContext");
  return { ...actual, useEnabledModulesOptional: () => enabledModules };
});

const listSpy = vi.fn();
let noMoves = false;
vi.mock("@/modules/inventory/hooks/useStockMoves", () => ({
  useStockMoves: (filters: unknown) => {
    listSpy(filters);
    return {
      data: {
        items: noMoves
          ? []
          : [
              {
                id: "m1",
                organization_id: "org",
                product_template_id: "p1",
                from_location_id: "l1",
                to_location_id: null,
                quantity: "8.000",
                lot_id: "lot-1",
                state: "done",
                reference_type: "document",
                reference_id: "doc-1",
                created_by: "u1",
                created_at: "2026-06-20T10:00:00Z",
                updated_at: null,
                completed_at: "2026-06-20T10:00:00Z",
                product_name: "Rye flour",
                uom_symbol: "kg",
                from_location_name: "Aisle 1",
                to_location_name: null,
                lot_name: "L-2026-04",
                user_name: "Hanna Kowal",
              },
            ],
        total: noMoves ? 0 : 1,
        limit: 20,
        offset: 0,
        has_more: false,
      },
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    };
  },
}));

function renderSlot(documentStatus: string, stockAlreadyApplied?: boolean) {
  return renderWithProviders(
    <DocumentMovesSlot
      data={{ documentId: "doc-1", documentStatus, stockAlreadyApplied }}
    />,
  );
}

describe("DocumentMovesSlot", () => {
  it("puts its heading in the same padded card as the document's other sections", () => {
    enabledModules = ["warehouse"];

    renderSlot("COMPLETED");

    const heading = screen.getByRole("heading", { level: 2 });
    const card = heading.closest("div.rounded-xl");
    // On the document page every other section is a Card with p-4 sm:p-6,
    // so its title starts at the same 24px gutter.
    expect(card?.className).toContain("p-4");
    expect(card?.className).toContain("sm:p-6");
    expect(String(heading.className)).not.toContain("px-1");
  });

  it("asks only for the movements this document recorded", () => {
    enabledModules = ["warehouse"];
    listSpy.mockClear();

    renderSlot("COMPLETED");

    expect(listSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        reference_type: "document",
        reference_id: "doc-1",
      }),
    );
    // The lines say how much was done; only this says out of which batch.
    const table = screen.getByRole("table");
    expect(within(table).getByText("L-2026-04")).toBeInTheDocument();
    expect(within(table).getByText("8 kg")).toBeInTheDocument();
  });

  it("stays quiet on a document that cannot have moved anything yet", () => {
    enabledModules = ["warehouse"];

    const { container } = renderSlot("DRAFT");

    // "This document moved nothing" is true of every draft ever written --
    // saying it is noise, not information.
    expect(container).toBeEmptyDOMElement();
  });

  it("speaks for a document still being executed", () => {
    enabledModules = ["warehouse"];

    renderSlot("CONFIRMED");

    // Lines are executed one at a time during receiving: the movements are
    // there long before the document reaches COMPLETED.
    expect(screen.getByRole("table")).toBeInTheDocument();
  });

  it("adds nothing where nothing records movements", () => {
    enabledModules = ["recipes"];

    const { container } = renderSlot("COMPLETED");

    expect(container).toBeEmptyDOMElement();
  });

  describe("with no movement under the document's name", () => {
    it("says nothing was booked under an ordinary completed document", () => {
      enabledModules = ["warehouse"];
      noMoves = true;

      renderSlot("COMPLETED");
      noMoves = false;

      expect(screen.getByText(/booked in or out/i)).toBeInTheDocument();
    });

    it("says the stock still waits while the document is confirmed", () => {
      enabledModules = ["warehouse"];
      noMoves = true;

      renderSlot("CONFIRMED");
      noMoves = false;

      // The lines beside it may already read as done, from picking.
      expect(screen.getByText("Stock has not changed yet")).toBeInTheDocument();
      expect(screen.getByText(/completing the document/i)).toBeInTheDocument();
    });

    it("says another step took the goods on a document that only records it", () => {
      enabledModules = ["warehouse"];
      noMoves = true;

      renderSlot("COMPLETED", true);
      noMoves = false;

      // Beside an execution summary reading "done", "nothing booked" is untrue:
      // the goods left with the step this document records.
      expect(screen.queryByText(/booked in or out/i)).toBeNull();
      expect(screen.getByText(/only records it/i)).toBeInTheDocument();
      // Any writer of the flag lands here — an issue, or a correction that
      // added stock — so the copy names no module.
      expect(screen.queryByText(/recipe/i)).toBeNull();
    });
  });
});
