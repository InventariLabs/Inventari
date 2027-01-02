import { describe, it, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { NeedsTable } from "./NeedsTable";
import { mockPhoneViewport } from "@/test/viewport";
import type { NeedsView } from "@/modules/maker/types/maker";

const nextWeek = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);

const row = {
  template_id: "t-1",
  name: "Flour",
  uom_symbol: "kg",
  needed: "12",
  in_stock: "4",
  on_order: "3" as string | null,
  expected: [
    {
      purchase_order_id: "po-1",
      number: "PO-1",
      expected_date: nextWeek,
      quantity: "3",
    },
  ],
  missing: "5",
  planned: "0",
  action: "buy" as const,
};

const view = (over: Partial<NeedsView>): NeedsView => ({
  rows: [row],
  purchasing: true,
  run_count: 2,
  unmeasured: [],
  ...over,
});

describe("NeedsTable", () => {
  it("shows what is on order, with the order and its date", () => {
    render(<NeedsTable view={view({})} />);
    expect(
      screen.getByRole("columnheader", { name: "On order" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/PO-1/)).toBeInTheDocument();
  });

  it("has no on-order column at all while purchasing is off", () => {
    render(
      <NeedsTable
        view={view({
          purchasing: false,
          rows: [{ ...row, on_order: null, expected: [] }],
        })}
      />,
    );
    expect(
      screen.queryByRole("columnheader", { name: "On order" }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByRole("columnheader")).toHaveLength(4);
  });

  it("marks an ingredient that has a recipe of its own as one to make", () => {
    render(
      <NeedsTable
        view={view({ rows: [{ ...row, name: "Dough", action: "make" }] })}
      />,
    );
    expect(screen.getByText("Make")).toBeInTheDocument();
  });

  it.each(["a computer", "a phone"])(
    "says on %s what of a missing ingredient is on hold",
    (screenSize) => {
      const realMatchMedia = window.matchMedia;
      if (screenSize === "a phone") mockPhoneViewport("(max-width: 639px)");
      try {
        render(
          <NeedsTable
            view={view({
              rows: [
                { ...row, name: "Dough", action: "make", held: "8" },
                { ...row, template_id: "t-2", missing: "0", held: "9" },
              ],
            })}
          />,
        );
        expect(screen.getByText("on hold: 8 kg")).toBeInTheDocument();
        expect(screen.queryByText("on hold: 9 kg")).not.toBeInTheDocument();
      } finally {
        window.matchMedia = realMatchMedia;
      }
    },
  );

  it("says how much of a sub-assembly is already planned, and nothing otherwise", () => {
    render(
      <NeedsTable
        view={view({
          rows: [
            { ...row, name: "Dough", action: "make", planned: "5" },
            { ...row, template_id: "t-2", name: "Salt" },
          ],
        })}
      />,
    );
    expect(screen.getAllByText(/Planned:/)).toHaveLength(1);
    expect(screen.getByText("Planned: 5 kg")).toBeInTheDocument();
  });

  it("shows a phone each ingredient as a card, with the missing amount labelled", () => {
    const realMatchMedia = window.matchMedia;
    mockPhoneViewport("(max-width: 639px)");
    try {
      const longName =
        "Smoked pork belly with juniper berries and garlic, dry-cured";
      render(
        <NeedsTable view={view({ rows: [{ ...row, name: longName }] })} />,
      );

      const card = screen.getByTestId("needs-card");
      expect(within(card).getByText(longName)).toBeInTheDocument();
      expect(within(card).getByText("Needed")).toBeInTheDocument();
      expect(within(card).getByText("In stock")).toBeInTheDocument();
      expect(within(card).getByText("On order")).toBeInTheDocument();
      expect(within(card).getByText("Missing")).toBeInTheDocument();
      // The plan says how much is missing, in the unit the ingredient is kept in.
      expect(screen.getByTestId("needs-card-missing")).toHaveTextContent(
        "5 kg",
      );
      // The phone reads cards, not a table cut at its right edge.
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    } finally {
      window.matchMedia = realMatchMedia;
    }
  });
});
