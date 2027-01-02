import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@/test/utils";
import { BatchRecordSheet } from "@/modules/maker/components/BatchRecordSheet";
import type { BatchRecord } from "@/modules/maker/types/maker";

vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "PLN",
}));

const record: BatchRecord = {
  order_id: "ord-1",
  number: "PR/2026/0007",
  status: "COMPLETED",
  output_template_name: "Rye bread",
  recipe_name: "Sourdough loaf",
  output_uom_symbol: "pcs",
  planned_qty: "2",
  actual_qty: "2",
  output_lot_name: "20261103-1",
  production_date: "2026-11-03",
  best_before: "2026-11-10",
  output_location_name: "Bakery shelf",
  uncosted_ingredients: 0,
  ingredients: [
    {
      template_id: "flour",
      template_name: "Rye flour",
      unit: "kg",
      consumed_qty: "1",
      cost: "2.00",
      unit_cost: "2",
      batches: [
        {
          lot_id: "f-07",
          lot_name: "F-07",
          expiry_date: "2026-03-01",
          quantity: "1",
        },
      ],
    },
  ],
  material_cost: "2.00",
  total_cost: "2.00",
  created_by_name: "Ada Baker",
  created_at: "2026-11-03T06:00:00Z",
  completed_by_name: "Ada Baker",
  completed_at: "2026-11-03T09:00:00Z",
  notes: "Proofed overnight",
  attachments: [
    {
      id: "att-1",
      production_order_id: "ord-1",
      original_name: "loaves.jpg",
      content_type: "image/jpeg",
      size_bytes: 1200,
      url: "/uploads/x",
      created_at: "2026-11-03T09:05:00Z",
    },
  ],
};

describe("BatchRecordSheet for a run filled in portions", () => {
  it("names every batch the output was filed under, with its best-before", () => {
    render(
      <BatchRecordSheet
        record={{
          ...record,
          output_lot_name: "WA",
          output_batches: [
            {
              lot_id: "a",
              lot_name: "WA",
              status: "active",
              best_before: "2026-11-10",
              quantity: "4",
            },
            {
              lot_id: "b",
              lot_name: "WB",
              status: "quarantined",
              status_reason: "Cloudy",
              best_before: "2026-11-09",
              quantity: "3",
            },
          ],
        }}
      />,
    );

    // A recall reader can say how much of which batch exists.
    const batches = screen.getByTestId("maker-record-batches");
    expect(batches).toHaveTextContent(/WA — 4/);
    expect(batches).toHaveTextContent(/WB — 3/);
    // Each batch keeps its own date: WB does not borrow WA's.
    expect(screen.getAllByText(/WB/).length).toBeGreaterThanOrEqual(2);
    // The hold and its reason are on the record.
    expect(screen.getByTestId("maker-batch-hold-note")).toHaveTextContent(
      "WB — On hold: Cloudy",
    );
  });
});

describe("BatchRecordSheet", () => {
  it("names every ingredient with the batch and quantity it came from", () => {
    render(<BatchRecordSheet record={record} />);

    const sheet = screen.getByTestId("maker-batch-record");
    expect(within(sheet).getByText("Rye bread")).toBeInTheDocument();
    expect(within(sheet).getByText("Sourdough loaf")).toBeInTheDocument();
    expect(within(sheet).getByText("20261103-1")).toBeInTheDocument();
    expect(within(sheet).getByText("Rye flour")).toBeInTheDocument();
    expect(within(sheet).getByText(/^F-07 — /)).toBeInTheDocument();
    expect(within(sheet).getByText("Proofed overnight")).toBeInTheDocument();
    expect(within(sheet).getByText("loaves.jpg")).toBeInTheDocument();
    expect(within(sheet).getAllByText(/Ada Baker/)).toHaveLength(2);
  });

  it("opens a filed file from its name, and keeps the print plain", () => {
    render(<BatchRecordSheet record={record} />);

    const link = screen.getByRole("link", { name: "loaves.jpg" });
    expect(link).toHaveAttribute("href", "/uploads/x");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveClass("print:text-black", "print:no-underline");
    // A record is read in full: a long name wraps instead of being cut.
    expect(screen.getByText("loaves.jpg")).not.toHaveClass("truncate");
  });

  it("says a spreadsheet downloads, on the screen only", () => {
    const [photo] = record.attachments!;
    render(
      <BatchRecordSheet
        record={{
          ...record,
          attachments: [
            {
              ...photo,
              original_name: "readings.xlsx",
              content_type:
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            },
          ],
        }}
      />,
    );

    expect(
      screen.getByRole("link", { name: "readings.xlsx Download" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Download").closest(".print\\:hidden")).not.toBe(
      null,
    );
  });

  it("links no address off this origin", () => {
    const [photo] = record.attachments!;
    render(
      <BatchRecordSheet
        record={{
          ...record,
          attachments: [{ ...photo, url: "//elsewhere.example/x" }],
        }}
      />,
    );

    expect(screen.getByText("loaves.jpg")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("prints the expiry of a record kept without a batch name", () => {
    render(
      <BatchRecordSheet
        record={{
          ...record,
          ingredients: [
            {
              ...record.ingredients![0],
              batches: [
                {
                  lot_id: null,
                  lot_name: null,
                  expiry_date: "2026-06-01",
                  quantity: "6",
                },
              ],
            },
          ],
        }}
      />,
    );

    expect(screen.getByText(/no batch — 6/i)).toHaveTextContent(/2026/);
  });

  it("says a total leaves out an ingredient drawn with no cost", () => {
    const { rerender } = render(<BatchRecordSheet record={record} />);
    expect(screen.queryByText(/no rate|no cost/i)).toBeNull();

    rerender(
      <BatchRecordSheet record={{ ...record, uncosted_ingredients: 1 }} />,
    );

    expect(
      screen.getByText(/no cost per unit, and the total leaves it out/),
    ).toBeInTheDocument();
  });

  it("reads the unit cost as unknown while no ingredient carried a rate", () => {
    render(
      <BatchRecordSheet
        record={{
          ...record,
          uncosted_ingredients: 1,
          material_cost: "0.00",
          total_cost: "0.00",
          unit_cost: "0.00",
        }}
      />,
    );

    const fact = screen.getByText(/per unit/i).closest("div");
    expect(fact).toHaveTextContent("—");
    expect(fact).not.toHaveTextContent("0.00");
  });

  it("states every cost unknown and names the ingredient when none was priced", () => {
    const flour = record.ingredients?.[0];
    if (!flour) throw new Error("the fixture names one ingredient");
    render(
      <BatchRecordSheet
        record={{
          ...record,
          ingredients: [{ ...flour, unit_cost: null, cost: null }],
          uncosted_ingredients: 1,
          material_cost: "0.00",
          total_cost: "0.00",
          estimated_total_cost: "0.00",
          unit_cost: "0.00",
        }}
      />,
    );

    const costs = screen.getByText("Costs").closest("section")!;
    // Three figures built from an unpriced draw are unknown, not zero, and
    // the one ingredient is named so it can be priced.
    expect(within(costs).queryByText(/0\.00/)).toBeNull();
    expect(within(costs).getAllByText("—").length).toBeGreaterThanOrEqual(3);
    // Both the draw's totals and its estimate leave the flour out, each
    // naming what it is missing.
    expect(
      within(costs).getAllByText("No price yet: Rye flour").length,
    ).toBeGreaterThanOrEqual(1);
  });

  it("gives no cost per unit, and one reason, when one ingredient of two has no price", () => {
    const [flour] = record.ingredients!;
    render(
      <BatchRecordSheet
        record={{
          ...record,
          ingredients: [
            { ...flour, estimated_unit_cost_snapshot: "2" },
            {
              ...flour,
              template_id: "salt",
              template_name: "Salt",
              consumed_qty: "0.018",
              unit_cost: null,
              cost: null,
              batches: [{ lot_id: "s-1", lot_name: "S-1", quantity: "0.018" }],
              shortfall_qty: "0.004",
            },
          ],
          uncosted_ingredients: 1,
          estimated_total_cost: "2.00",
          unit_cost: "1.00",
        }}
      />,
    );

    const costs = screen.getByText("Costs").closest("section")!;
    const perUnit = within(costs).getByText("Per unit").closest("div")!;
    expect(perUnit).toHaveTextContent("—");
    expect(perUnit).not.toHaveTextContent("1.00");
    expect(within(costs).getAllByText(/No price yet: Salt/)).toHaveLength(1);
    // The estimate leaves out the same salt, so the same sentence is its own.
    expect(
      within(costs)
        .getByText("Planned cost")
        .closest("div")!
        .querySelector("[aria-describedby='batch-record-cost-gap']"),
    ).not.toBeNull();

    // Small amounts read as on the batch's page, with a dash for no cost.
    const salt = screen.getByText("Salt").closest("li")!;
    expect(salt).toHaveTextContent("18 g · —");
    expect(salt).toHaveTextContent("S-1 — 18 g");
    expect(salt).toHaveTextContent("4 g");
    expect(salt).not.toHaveTextContent("0.0");
  });

  it("keeps the formula's estimate when the draw carried no rate", () => {
    const flour = record.ingredients?.[0];
    if (!flour) throw new Error("the fixture names one ingredient");
    render(
      <BatchRecordSheet
        record={{
          ...record,
          ingredients: [
            {
              ...flour,
              consumed_qty: "5",
              unit_cost: null,
              cost: null,
              estimated_unit_cost_snapshot: "3",
            },
          ],
          uncosted_ingredients: 1,
          material_cost: "0.00",
          total_cost: "0.00",
          estimated_total_cost: "15.00",
          unit_cost: "0.00",
        }}
      />,
    );

    const costs = screen.getByText("Costs").closest("section")!;
    // The stock had no cost, but the formula priced the flour at 3.00: the
    // estimate is a measurement and is not missing that ingredient.
    const estimate = within(costs).getByText("Planned cost").closest("div")!;
    expect(estimate).toHaveTextContent("15.00");
    expect(estimate).not.toHaveTextContent("—");
    // The draw itself still names the ingredient that needs a cost.
    expect(
      within(costs).getByText("No price yet: Rye flour"),
    ).toBeInTheDocument();
  });

  it("states the estimate unknown when the formula gave an ingredient no rate", () => {
    const flour = record.ingredients?.[0];
    if (!flour) throw new Error("the fixture names one ingredient");
    render(
      <BatchRecordSheet
        record={{
          ...record,
          ingredients: [
            {
              ...flour,
              unit_cost: "2",
              cost: "10.00",
              estimated_unit_cost_snapshot: null,
            },
          ],
          uncosted_ingredients: 0,
          material_cost: "10.00",
          total_cost: "10.00",
          estimated_total_cost: "0.00",
          unit_cost: "5.00",
        }}
      />,
    );

    const costs = screen.getByText("Costs").closest("section")!;
    // The draw cost money, but the estimate never had a rate for it: the
    // zero the sum leaves is no answer, and the ingredient is named.
    const estimate = within(costs).getByText("Planned cost").closest("div")!;
    expect(estimate).toHaveTextContent("—");
    expect(estimate).not.toHaveTextContent("0.00");
    expect(
      within(costs).getByText("No price yet: Rye flour"),
    ).toBeInTheDocument();
  });

  it("keeps a gram run's unit cost at the places it was recorded with", () => {
    render(
      <BatchRecordSheet
        record={{
          ...record,
          output_uom_symbol: "g",
          actual_qty: "675",
          unit_cost: "0.007",
        }}
      />,
    );

    const fact = screen.getByText("Per unit").closest("div");
    expect(fact).toHaveTextContent("PLN 0.007 per g");
    expect(fact).not.toHaveTextContent("PLN 0.01");
  });

  it("says nothing about the expiry of goods that carry none", () => {
    const [flour] = record.ingredients!;
    render(
      <BatchRecordSheet
        record={{
          ...record,
          ingredients: [
            {
              ...flour,
              batches: [{ lot_id: null, lot_name: null, quantity: "1" }],
            },
          ],
        }}
      />,
    );

    expect(screen.getByText(/— 1 kg$/)).toBeInTheDocument();
    expect(screen.queryByText(/\(expires —\)/)).toBeNull();
  });

  it("is the part of the page that prints", () => {
    render(<BatchRecordSheet record={record} />);

    expect(screen.getByTestId("maker-batch-record")).toHaveClass("print:block");
  });
});

describe("BatchRecordSheet for a run with process steps", () => {
  it("lists them with the day each was done, and names the one not ticked", () => {
    render(
      <BatchRecordSheet
        record={{
          ...record,
          steps: [
            { text: "Cure", done_on: "2026-11-03" },
            { text: "Smoke", done_on: null },
          ],
        }}
      />,
    );

    expect(screen.getByRole("heading", { name: "Steps" })).toBeInTheDocument();
    expect(screen.getByTestId("maker-step-0-day")).toHaveTextContent(/2026/);
    expect(screen.getByTestId("maker-step-1-day")).toHaveTextContent(
      "not ticked",
    );
  });

  it("has no steps section for a run without steps", () => {
    render(<BatchRecordSheet record={record} />);

    expect(screen.queryByRole("heading", { name: "Steps" })).toBeNull();
  });
});
