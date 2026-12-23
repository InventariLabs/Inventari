import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { render, screen } from "@/test/utils";
import WmsPickingSummary from "./WmsPickingSummary";
import type {
  WmsPickLine,
  WmsPickSession,
} from "@/modules/warehouse/api/documents";

const picked: WmsPickLine = {
  id: "line-1",
  document_line_id: "doc-line-1",
  pick_order: 1,
  status: "picked",
  picked_quantity: 5,
  unscanned_quantity: 0,
  product_name: "Widget",
  lot_name: null,
  bin_location: "A-01",
  expected_quantity: 5,
  uom_symbol: "pcs",
};

const session: WmsPickSession = {
  id: "session-1",
  document_id: "doc-1",
  status: "completed",
  lines: [picked],
  documents: [],
  total_lines: 1,
  picked_lines: 1,
  pending_lines: 0,
  shelf_scan_required: false,
};

describe("WmsPickingSummary", () => {
  it("says before the tap that closing books the stock, only when it does", () => {
    const props = { session, lines: [picked], onClose: vi.fn() };
    const { rerender } = render(<WmsPickingSummary {...props} />);
    expect(screen.queryByText(/books the stock/i)).not.toBeInTheDocument();

    rerender(<WmsPickingSummary {...props} completesDocument />);
    expect(screen.getByText(/books the stock/i)).toBeInTheDocument();
  });
  it("marks what was not scanned, and says why a line is short and where the rest goes", () => {
    const lines: WmsPickLine[] = [
      { ...picked, unscanned_quantity: 3 },
      {
        ...picked,
        id: "line-2",
        product_name: "Yoghurt",
        status: "short",
        picked_quantity: 1,
        expected_quantity: 4,
        discrepancy_code: "OTHER",
        discrepancy_reason: "Lid torn",
        remainder: "order",
      },
    ];
    render(
      <WmsPickingSummary
        session={{ ...session, lines }}
        lines={lines}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText(/^Widget/)).toHaveTextContent(
      "Not scanned: 3 pcs.",
    );
    const short = screen.getByText(/^Yoghurt/);
    expect(short).toHaveTextContent("Other – Lid torn");
    expect(short).toHaveTextContent("Missing: 3 pcs. – stays on the order");
    expect(short).not.toHaveTextContent("Not scanned");
  });

  it("lets a product name without spaces wrap in every list of the summary", () => {
    const name =
      "Supercalifragilisticexpialidociousproductnamewithoutspaces123456";
    const lines: WmsPickLine[] = [
      { ...picked, id: "a", product_name: `${name}-picked` },
      {
        ...picked,
        id: "b",
        status: "short",
        picked_quantity: 2,
        product_name: `${name}-short`,
      },
      {
        ...picked,
        id: "c",
        status: "skipped",
        picked_quantity: 0,
        product_name: `${name}-skipped`,
      },
    ];
    render(
      <WmsPickingSummary
        session={{ ...session, lines }}
        lines={lines}
        onClose={vi.fn()}
      />,
    );

    for (const kind of ["picked", "short", "skipped"]) {
      expect(screen.getByText(new RegExp(`${name}-${kind}`))).toHaveClass(
        "[overflow-wrap:anywhere]",
      );
    }
  });

  it("books only from the button that says so: Escape leaves the document as picked", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onLeave = vi.fn();
    render(
      <WmsPickingSummary
        session={session}
        lines={[picked]}
        completesDocument
        onClose={onClose}
        onLeave={onLeave}
        onPack={vi.fn()}
      />,
    );

    await user.keyboard("{Escape}");

    expect(onClose).not.toHaveBeenCalled();
    expect(onLeave).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Complete and post stock" }),
    );
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("lets a dispatch go to packing instead of completing it", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onPack = vi.fn();
    render(
      <WmsPickingSummary
        session={session}
        lines={[picked]}
        onClose={onClose}
        onPack={onPack}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Pack" }));

    expect(onPack).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("takes the carrier already typed along to packing", async () => {
    const user = userEvent.setup();
    const onPack = vi.fn();
    render(
      <WmsPickingSummary
        session={session}
        lines={[picked]}
        onClose={vi.fn()}
        onPack={onPack}
      />,
    );

    await user.type(screen.getByLabelText("Carrier"), "InPost");
    await user.click(screen.getByRole("button", { name: "Pack" }));

    expect(onPack).toHaveBeenCalledWith({
      carrier: "InPost",
      trackingNumber: "",
    });
  });

  it("asks an internal issue for no carrier, and still offers to pack it", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <WmsPickingSummary
        session={session}
        lines={[picked]}
        onClose={onClose}
        onPack={vi.fn()}
        withoutCarrier
      />,
    );

    expect(screen.queryByLabelText("Carrier")).toBeNull();
    expect(screen.getByRole("button", { name: "Pack" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledWith(undefined);
  });

  it("opens without raising the keyboard on the optional carrier", () => {
    render(
      <WmsPickingSummary
        session={session}
        lines={[picked]}
        onClose={vi.fn()}
        onPack={vi.fn()}
      />,
    );

    const carrier = screen.getByLabelText("Carrier");
    expect(carrier).not.toHaveFocus();
    expect(document.activeElement?.tagName).not.toBe("INPUT");
    expect(screen.getByText("Picking complete")).toHaveFocus();
  });

  it("offers no packing where nothing is packed", () => {
    render(
      <WmsPickingSummary
        session={session}
        lines={[picked]}
        onClose={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: "Pack" })).toBeNull();
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  describe("over several documents", () => {
    const shortLine: WmsPickLine = {
      ...picked,
      id: "line-2",
      document_id: "doc-2",
      status: "short",
      picked_quantity: 2,
    };
    const first: WmsPickLine = { ...picked, document_id: "doc-1" };
    const several: WmsPickSession = {
      ...session,
      documents: [
        { document_id: "doc-1", document_number: "OUT/2026/001" },
        { document_id: "doc-2", document_number: "OUT/2026/002" },
      ],
    } as WmsPickSession;

    it("calls each document picked, not completed, and links to it", () => {
      render(
        <WmsPickingSummary
          session={several}
          lines={[first, shortLine]}
          onClose={vi.fn()}
        />,
      );

      expect(screen.getByText("Picked")).toBeInTheDocument();
      expect(screen.getByText("Picked with shortages")).toBeInTheDocument();
      expect(screen.queryByText(/completed/i)).toBeNull();
      expect(
        screen.getByRole("link", { name: "OUT/2026/002" }),
      ).toHaveAttribute("href", "/warehouse/documents/doc-2");
    });

    it("does not call a document with a skipped line picked", () => {
      render(
        <WmsPickingSummary
          session={several}
          lines={[
            first,
            { ...shortLine, status: "skipped", picked_quantity: 0 },
          ]}
          onClose={vi.fn()}
        />,
      );

      expect(screen.getByText("Picked")).toBeInTheDocument();
      expect(screen.getByText("Picked with shortages")).toBeInTheDocument();
    });

    it("offers no carrier and no Pack for only the page's document", async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();
      render(
        <WmsPickingSummary
          session={several}
          lines={[first, shortLine]}
          onClose={onClose}
          onPack={vi.fn()}
        />,
      );

      expect(screen.queryByRole("group", { name: "Shipping" })).toBeNull();
      expect(screen.queryByLabelText("Carrier")).toBeNull();
      expect(screen.queryByRole("button", { name: "Pack" })).toBeNull();
      await user.click(screen.getByRole("button", { name: "Close" }));
      expect(onClose).toHaveBeenCalledWith(undefined);
    });

    it("says each document is packed and completed from its own page", () => {
      render(
        <WmsPickingSummary
          session={several}
          lines={[first, shortLine]}
          onClose={vi.fn()}
        />,
      );

      expect(
        screen.getByText(/open each one to pack and complete it/i),
      ).toBeInTheDocument();
    });
  });

  it("adds no such note over a single document", () => {
    render(
      <WmsPickingSummary
        session={session}
        lines={[picked]}
        onClose={vi.fn()}
      />,
    );

    expect(screen.queryByText(/open each one/i)).toBeNull();
  });

  describe("with a skipped line", () => {
    const skippedLine: WmsPickLine = {
      ...picked,
      id: "line-3",
      document_line_id: "doc-line-3",
      status: "skipped",
      picked_quantity: 0,
      unscanned_quantity: 0,
      product_name: "Butter",
      expected_quantity: 4,
    };
    const props = {
      session,
      lines: [picked, skippedLine],
      completesDocument: true,
    };

    it("says what a skipped line becomes, in the guide's words", () => {
      render(
        <WmsPickingSummary
          {...props}
          onClose={vi.fn()}
          onUndoSkip={vi.fn()}
          onAnswerSkip={vi.fn()}
        />,
      );

      expect(
        screen.getByText(
          "Skipped is not picked. Undo the skip, or choose: Backorder " +
            "drafts a delivery for it, Not sent closes it.",
        ),
      ).toBeInTheDocument();
    });

    it("takes the skip back from the summary", async () => {
      const user = userEvent.setup();
      const onUndoSkip = vi.fn();
      render(
        <WmsPickingSummary
          {...props}
          onClose={vi.fn()}
          onUndoSkip={onUndoSkip}
          onAnswerSkip={vi.fn()}
        />,
      );

      await user.click(screen.getByRole("button", { name: "Undo skip" }));

      expect(onUndoSkip).toHaveBeenCalledWith(skippedLine);
    });

    it("records the outcome the person chose", async () => {
      const user = userEvent.setup();
      const onAnswerSkip = vi.fn();
      render(
        <WmsPickingSummary
          {...props}
          onClose={vi.fn()}
          onUndoSkip={vi.fn()}
          onAnswerSkip={onAnswerSkip}
        />,
      );

      await user.click(screen.getByRole("button", { name: "Backorder" }));
      await user.click(screen.getByRole("button", { name: "Not sent" }));

      expect(onAnswerSkip).toHaveBeenNthCalledWith(1, skippedLine, "SHORTAGE");
      expect(onAnswerSkip).toHaveBeenNthCalledWith(2, skippedLine, "OTHER");
    });

    it("completes nothing while a skipped line is unanswered", async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();
      const onPack = vi.fn();
      render(
        <WmsPickingSummary
          {...props}
          onClose={onClose}
          onPack={onPack}
          onUndoSkip={vi.fn()}
          onAnswerSkip={vi.fn()}
        />,
      );

      await user.click(
        screen.getByRole("button", { name: "Complete and post stock" }),
      );
      await user.click(screen.getByRole("button", { name: "Pack" }));
      await user.keyboard("{Escape}");

      expect(onClose).not.toHaveBeenCalled();
      expect(onPack).not.toHaveBeenCalled();
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Answer every skipped line first",
      );
    });

    it("names the chosen outcome once the line is answered", async () => {
      const user = userEvent.setup();
      const handlers = {
        onClose: vi.fn(),
        onUndoSkip: vi.fn(),
        onAnswerSkip: vi.fn(),
      };
      const { rerender } = render(
        <WmsPickingSummary {...props} {...handlers} />,
      );

      await user.click(screen.getByRole("button", { name: "Backorder" }));
      // What the server answers: the line short by all of it.
      rerender(
        <WmsPickingSummary
          {...props}
          {...handlers}
          lines={[
            picked,
            {
              ...skippedLine,
              status: "short",
              discrepancy_code: "SHORTAGE",
              remainder: "backorder",
            },
          ]}
        />,
      );

      const butter = screen.getByText(/^Butter — 0\/4/);
      expect(butter).toHaveTextContent("Shortage");
      expect(butter).toHaveTextContent(/Missing: 4 .* – goes on a backorder$/);
      expect(screen.queryByRole("button", { name: "Undo skip" })).toBeNull();
    });
  });
});
