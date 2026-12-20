import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import WmsReceivingSummary from "./WmsReceivingSummary";
import type { WmsReceiveLine } from "@/modules/warehouse/api/documents_receiving";
import { render } from "@/test/utils";

/**
 * The summary is the screen a stockkeeper reads to decide whether to file
 * a claim. It lists every line, received, short and skipped, since the
 * denominator counts them all, so a skipped line's ten units are listed too.
 */

const lines: WmsReceiveLine[] = [
  {
    id: "line-1",
    document_line_id: "dl-1",
    from_order: false,
    expected_is_count: false,
    pick_order: 1,
    status: "received",
    received_quantity: 8,
    product_name: "Olive oil 1L",
    lot_name: null,
    parts: [],
    expected_quantity: 10,
    uom_symbol: "pcs",
  },
  {
    id: "line-2",
    document_line_id: "dl-2",
    from_order: false,
    expected_is_count: false,
    pick_order: 2,
    status: "skipped",
    received_quantity: 0,
    product_name: "Flour 1kg",
    lot_name: null,
    parts: [],
    expected_quantity: 10,
    uom_symbol: "pcs",
  },
  {
    id: "line-3",
    document_line_id: "dl-3",
    from_order: false,
    expected_is_count: false,
    pick_order: 3,
    status: "received",
    received_quantity: 10,
    product_name: "Sugar 1kg",
    lot_name: null,
    parts: [],
    expected_quantity: 10,
    uom_symbol: "pcs",
  },
];

function renderSummary(rows: WmsReceiveLine[] = lines) {
  return render(
    <WmsReceivingSummary lines={rows} onClose={vi.fn()} onShown={vi.fn()} />,
  );
}

describe("a product name without spaces", () => {
  it("wraps in the summary instead of being cut", () => {
    const name =
      "Supercalifragilisticexpialidociousproductnamewithoutspaces123456";
    renderSummary([{ ...lines[0], product_name: name }]);

    const el = screen.getByText(name);
    expect(el).toHaveClass("[overflow-wrap:anywhere]");
    expect(el).not.toHaveClass("truncate");
  });
});

describe("WmsReceivingSummary — the list accounts for every expected unit", () => {
  it("keeps the skipped line on the list the claim is filed from", () => {
    renderSummary();

    expect(screen.getByText("Olive oil 1L")).toBeInTheDocument();
    expect(screen.getByText("Flour 1kg")).toBeInTheDocument();
    expect(screen.getByText("Sugar 1kg")).toBeInTheDocument();
  });

  it("marks the skipped line instead of letting it pass as received", () => {
    renderSummary();

    expect(screen.getByText("Skipped")).toBeInTheDocument();
    expect(screen.getByText("0/10 pcs.")).toBeInTheDocument();
  });

  it("totals a unit several products share, saying how many products it adds up", () => {
    // 8/10, 0/10 and 10/10 pieces is a total of three products, so it says so
    // rather than passing as one product's own; the handled positions stand
    // beside it: the short count and the skipped line are not handled, so
    // only the clean, fully received line counts.
    renderSummary();

    expect(screen.getByText("Lines handled 1/3")).toBeInTheDocument();
    expect(
      screen.getByText("18 of 30 pcs. received (3 products)"),
    ).toBeInTheDocument();
  });

  it("keeps one product's sum when its two lines share a unit", () => {
    // Two batches of one product are still that product's own quantity:
    // 3 and 5 pieces are eight pieces of it, not two finished positions.
    renderSummary([
      {
        ...lines[0],
        id: "milk-1",
        product_name: "Milk 3.2% 1L",
        expected_quantity: 3,
        received_quantity: 0,
        status: "pending",
      },
      {
        ...lines[0],
        id: "milk-2",
        product_name: "Milk 3.2% 1L",
        expected_quantity: 5,
        received_quantity: 0,
        status: "pending",
      },
    ]);

    expect(screen.getByText("0 of 8 pcs. received")).toBeInTheDocument();
    expect(screen.queryByText(/Lines/)).not.toBeInTheDocument();
  });

  it("keeps a one-product unit's quantity beside a mixed unit's positions", () => {
    // Pieces hold two products and say so beside their sum; kilograms hold
    // one and name it, as the owner asked ("units stay grouped").
    renderSummary([
      {
        ...lines[0],
        id: "pcs-a",
        product_name: "Bolts",
        expected_quantity: 4,
        received_quantity: 4,
      },
      {
        ...lines[0],
        id: "pcs-b",
        product_name: "Washers",
        expected_quantity: 6,
        received_quantity: 2,
      },
      {
        ...lines[0],
        id: "kg-a",
        product_name: "Grease",
        expected_quantity: 5,
        received_quantity: 0,
        uom_symbol: "kg",
      },
    ]);

    expect(screen.getByText("Lines handled 1/3")).toBeInTheDocument();
    expect(screen.getByText("0 of 5 kg received (Grease)")).toBeInTheDocument();
    expect(
      screen.getByText("6 of 10 pcs. received (2 products)"),
    ).toBeInTheDocument();
  });

  it("counts a line closed short as handled and names its exception", () => {
    // The session has nothing left to scan: a line closed short is handled,
    // and its discrepancy is named beside the count instead of leaving it out.
    renderSummary([
      {
        ...lines[0],
        id: "full",
        product_name: "Bolts",
        expected_quantity: 10,
        received_quantity: 10,
        status: "received",
      },
      {
        ...lines[0],
        id: "short",
        product_name: "Washers",
        expected_quantity: 6,
        received_quantity: 2,
        status: "short",
      },
    ]);

    expect(
      screen.getByText("Lines handled 2/2 · Exception: 1"),
    ).toBeInTheDocument();
  });

  it("counts a line closed short and a damaged line as handled, naming the exceptions", () => {
    renderSummary([
      {
        ...lines[0],
        id: "short",
        product_name: "Milk 3.2%",
        expected_quantity: 12,
        received_quantity: 9,
        status: "short",
        discrepancy_code: "SHORTAGE",
      },
      {
        ...lines[0],
        id: "held",
        product_name: "Ground Coffee",
        expected_quantity: 20,
        received_quantity: 20,
        status: "received",
        discrepancy_code: "DAMAGE",
        held_quantity: 2,
      },
      {
        ...lines[0],
        id: "clean",
        product_name: "Strawberries",
        expected_quantity: 5.5,
        received_quantity: 5.5,
        status: "received",
        uom_symbol: "kg",
      },
    ]);

    expect(
      screen.getByText("Lines handled 3/3 · Exceptions: 2"),
    ).toBeInTheDocument();
    // Pieces of two products are totalled with their product count, beside
    // the kilograms of the third.
    expect(
      screen.getByText("29 of 32 pcs. received (2 products)"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("5.5 of 5.5 kg received (Strawberries)"),
    ).toBeInTheDocument();
  });

  it("prints a raised typed count as what arrived, never as X of Y expected", () => {
    renderSummary([
      {
        ...lines[2],
        expected_is_count: true,
        expected_quantity: 1,
        received_quantity: 2,
      },
    ]);

    expect(screen.getByText("2 of 2 pcs. received")).toBeInTheDocument();
    expect(screen.getByText("2 pcs.")).toBeInTheDocument();
    expect(screen.queryByText("2/1 pcs.")).not.toBeInTheDocument();
  });

  it("keeps the pair for a typed count that was not raised", () => {
    renderSummary([
      {
        ...lines[2],
        expected_is_count: true,
        expected_quantity: 10,
        received_quantity: 8,
      },
    ]);

    expect(screen.getByText("8/10 pcs.")).toBeInTheDocument();
  });

  it("counts each unit on its own when the lines disagree on the unit", () => {
    const mixed: WmsReceiveLine[] = [
      { ...lines[0], uom_symbol: "pcs" },
      { ...lines[1], uom_symbol: "kg", expected_quantity: 2.5 },
    ];
    renderSummary(mixed);

    // 8 pieces and 0 kilograms, never "8 of 12.5 units".
    expect(screen.getByText("8 of 10 pcs. received")).toBeInTheDocument();
    expect(screen.getByText("0 of 2.5 kg received")).toBeInTheDocument();
    expect(screen.queryByText(/12\.5/)).not.toBeInTheDocument();
  });

  it("says how much of a received line is held back before the stock is booked", () => {
    renderSummary([{ ...lines[2], held_quantity: 10 }]);

    // The count alone reads as ten good pieces. The summary is the last
    // screen before completion, so it has to say that none of them is usable.
    expect(screen.getByText("Quarantined: 10 pcs.")).toBeInTheDocument();
  });

  it("keeps lines with no unit out of a named unit's count", () => {
    const partlyUnitless: WmsReceiveLine[] = [
      lines[0],
      { ...lines[2], uom_symbol: null },
    ];
    renderSummary(partlyUnitless);

    expect(screen.getByText("8 of 10 pcs. received")).toBeInTheDocument();
    expect(screen.getByText("10 of 10 units received")).toBeInTheDocument();
  });
});

describe("WmsReceivingSummary — one exit, and it says what it does", () => {
  // Closing the summary completes the document and books the stock, so the
  // only control that reaches that handler is the one that says it posts stock.
  it("has no close control but the one that says it posts stock", () => {
    const onClose = vi.fn();
    render(<WmsReceivingSummary lines={lines} onClose={onClose} />);

    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /post stock/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("WmsReceivingSummary — a skipped line waits for an answer", () => {
  function renderAnswering() {
    const onClose = vi.fn();
    const onUndoSkip = vi.fn();
    const onAnswerSkip = vi.fn();
    render(
      <WmsReceivingSummary
        lines={lines}
        onClose={onClose}
        onUndoSkip={onUndoSkip}
        onAnswerSkip={onAnswerSkip}
      />,
    );
    return { onClose, onUndoSkip, onAnswerSkip };
  }

  it("will not complete the document while the skipped line has no answer", () => {
    const { onClose } = renderAnswering();

    fireEvent.click(screen.getByRole("button", { name: /post stock/i }));

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Answer every skipped line first",
    );
  });

  it("takes the skip back, or says the missing goods are owed or not coming", () => {
    const { onUndoSkip, onAnswerSkip } = renderAnswering();

    fireEvent.click(screen.getByRole("button", { name: "Undo skip" }));
    fireEvent.click(screen.getByRole("button", { name: "Backorder" }));
    fireEvent.click(screen.getByRole("button", { name: "Not coming" }));

    expect(onUndoSkip).toHaveBeenCalledWith(lines[1]);
    expect(onAnswerSkip).toHaveBeenNthCalledWith(1, lines[1], "SHORTAGE");
    expect(onAnswerSkip).toHaveBeenNthCalledWith(2, lines[1], "OTHER");
  });

  it("completes once no line is left skipped", () => {
    const onClose = vi.fn();
    render(
      <WmsReceivingSummary
        lines={lines.map((ln) =>
          ln.status === "skipped" ? { ...ln, status: "short" } : ln,
        )}
        onClose={onClose}
        onUndoSkip={vi.fn()}
        onAnswerSkip={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: "Undo skip" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /post stock/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("WmsReceivingSummary — an answer says what completion does", () => {
  function renderSkipped(rows: WmsReceiveLine[]) {
    render(
      <WmsReceivingSummary
        lines={rows}
        onClose={vi.fn()}
        onUndoSkip={vi.fn()}
        onAnswerSkip={vi.fn()}
      />,
    );
  }

  it("says the order keeps the quantity and no backorder draft is made", () => {
    renderSkipped([{ ...lines[1], from_order: true }]);

    expect(
      screen.getByText(/keeps expecting it either way/),
    ).toBeInTheDocument();
    expect(screen.getByText(/order keeps expecting it/)).toBeInTheDocument();
    expect(screen.queryByText(/Not coming closes it/)).not.toBeInTheDocument();
  });

  it("keeps the draft and closed-gap wording for a line with no order", () => {
    renderSkipped([{ ...lines[1], from_order: false }]);

    expect(screen.getByText(/Backorder drafts a delivery/)).toBeInTheDocument();
    expect(screen.getByText(/Not coming closes it/)).toBeInTheDocument();
    expect(
      screen.queryByText(/order keeps expecting it/),
    ).not.toBeInTheDocument();
  });

  it("explains a mixed summary line by line", () => {
    renderSkipped([
      {
        ...lines[1],
        id: "ordered",
        product_name: "Ordered flour",
        from_order: true,
      },
      {
        ...lines[1],
        id: "unordered",
        product_name: "Bought flour",
        from_order: false,
      },
    ]);

    expect(
      screen.getByText(/keeps expecting it either way/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Backorder drafts a delivery/)).toBeInTheDocument();
  });
});
