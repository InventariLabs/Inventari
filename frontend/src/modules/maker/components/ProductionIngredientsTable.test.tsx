import { describe, it, expect, vi } from "vitest";
import { productionOrderLine } from "@/test/factories/maker";
import type { ReactElement } from "react";
import {
  render as renderPlain,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { serveLocations } from "@/test/serveLocations";
import type {
  CostBreakdownEntry,
  ShortageEntry,
  ProductionOrderLine,
} from "@/modules/maker/types/maker";
import { ProductionIngredientsTable } from "./ProductionIngredientsTable";

const entry: CostBreakdownEntry = {
  child_template_id: "tpl-wax",
  child_template_name: "Soy wax",
  consumed_qty: "200",
  unit: "kg",
  unit_cost: "45",
  cost: "9000",
  percentage_of_total: "100",
  cost_source: "avco",
};

const line: ProductionOrderLine = {
  id: "line-1",
  child_template_id: "tpl-wax",
  child_template_name: "Soy wax",
  consumed_qty: "200",
  unit: "kg",
  source_location_id: null,
  source_location_name: null,
  unit_cost_snapshot: "45",
  cost_source: "avco",
} as unknown as ProductionOrderLine;

function short(over: string | null): ShortageEntry {
  return {
    child_template_id: "tpl-wax",
    child_template_name: "Soy wax",
    needed: "200",
    available: "6",
    shortage: over,
    uom_symbol: "kg",
    convertible: true,
    available_uom_symbol: "kg",
  };
}

const t = (key: string, opts?: Record<string, unknown>) => {
  if (key.startsWith("detail.plannedShortageHint"))
    return `Planned consumption exceeds stock — ${opts?.count}`;
  if (key === "detail.line.shortLabel") return "short";
  if (key === "detail.line.unmeasurableShort")
    return "short — units cannot be compared with stock";
  if (key === "maker:shortage.held") return `on hold: ${opts?.quantity}`;
  if (key === "detail.line.estimated") return `Est. ${opts?.amount}`;
  if (key === "detail.line.priceEffect") return `from price ${opts?.amount}`;
  if (key === "detail.line.qtyEffect") return `from quantity ${opts?.amount}`;
  // Unit symbols resolve through common:units.<symbol> with the symbol as
  // the default; a stub that echoed the key would corrupt every quantity.
  if (key.startsWith("common:units.")) return String(opts?.defaultValue ?? key);
  if (key === "common:priceForAmount.perUnit")
    return `${opts?.price} / ${opts?.unit}`;
  return key;
};

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t, i18n: { language: "en" } }),
}));
vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "USD",
}));

// The places are named by looking their ids up, so the table needs a client.
// The mocked translator above stands in for the whole i18n provider, which is
// why this does not use the shared render.
const render = (ui: ReactElement) =>
  renderPlain(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {ui}
    </QueryClientProvider>,
  );

const UNIT_HEADER = "detail.line.unitCost";
const LINE_HEADER = "detail.line.lineCost";

describe("ProductionIngredientsTable — a phone reads each ingredient as a card", () => {
  it("gives the name a line of its own and labels every figure", () => {
    const longName =
      "A very long ingredient name that would overflow on narrow screens";
    const line: ProductionOrderLine = {
      id: "l1",
      production_order_id: "order-1",
      child_template_id: "t1",
      child_template_name: longName,
      consumed_qty: "1000",
      unit: "kg",
      unit_cost_snapshot: "12.50",
      cost_source: "avco",
      source_location_id: null,
      source_location_name: null,
    };
    render(<ProductionIngredientsTable lines={[line]} />);
    const row = screen.getByTestId("maker-ingredient-row");
    // Four columns on 390 px clipped the name to one letter: on a phone it
    // spans the card and wraps, and only from sm up does it become a column.
    const name = within(row).getByText(longName);
    expect(name).toHaveClass("col-span-3", "break-words", "sm:col-span-1");
    expect(name).not.toHaveClass("truncate");
    // Three equal columns are narrower than a rate with its unit, and none
    // is narrower than an amount with its currency.
    expect(row.className).toContain("minmax(min-content,5fr)");
    // The header row is a desktop thing, so each figure names itself there.
    for (const key of ["detail.line.qty", UNIT_HEADER, LINE_HEADER]) {
      expect(within(row).getByText(t(key))).toHaveClass("sm:hidden");
    }
  });
});

describe("ProductionIngredientsTable — source lines on a phone", () => {
  it("gives the location and cost source full-width rows that wrap", async () => {
    serveLocations([
      { id: "room-a", name: "Workshop" },
      { id: "shelf-a", name: "Shelf 1", parent_id: "room-a" },
    ]);
    const located = {
      ...line,
      source_location_id: "shelf-a",
      source_location_name: "Shelf 1",
      cost_source: "last_purchase",
    } as ProductionOrderLine;
    render(<ProductionIngredientsTable lines={[located]} isPlanned={false} />);

    const location = await screen.findByText(/Workshop.*Shelf 1/);
    expect(location.className).toContain("break-words");
    expect(location.className).not.toContain("truncate");
    expect(location.parentElement?.className).toContain("col-span-3");
    expect(location.parentElement?.className).not.toContain("truncate");

    const source = screen.getByText(t("costSource.last_purchase"));
    expect(source).toHaveClass("col-span-3", "break-words");
  });
});

describe("ProductionIngredientsTable — a short ingredient on hold", () => {
  it("says so under the shortage", () => {
    render(
      <ProductionIngredientsTable
        lines={[]}
        isPlanned
        planned={[entry]}
        shortages={new Map([["tpl-wax", { ...short("194"), held: "300" }]])}
      />,
    );

    expect(screen.getByText("on hold: 300 kg")).toBeInTheDocument();
  });
});

describe("ProductionIngredientsTable — an ingredient priced from the past", () => {
  it("says a planned figure comes from the last purchase", () => {
    render(
      <ProductionIngredientsTable
        lines={[]}
        isPlanned
        planned={[
          {
            child_template_id: "t1",
            child_template_name: "Plums",
            consumed_qty: "2",
            unit: "kg",
            unit_cost: "5",
            cost: "10",
            percentage_of_total: "100",
            cost_source: "last_purchase",
          },
        ]}
      />,
    );

    expect(screen.getByText(t("costSource.last_purchase"))).toBeInTheDocument();
  });
});

describe("ProductionIngredientsTable — one header, one meaning", () => {
  // The shortage is the ingredient's, over both its rows: beside each of them
  // it would read as twice as much missing.
  it("states an ingredient's shortage once, where its last row runs out", () => {
    render(
      <ProductionIngredientsTable
        lines={[]}
        isPlanned
        planned={[entry, { ...entry, consumed_qty: "7" }]}
        shortages={new Map([["tpl-wax", short("194")]])}
      />,
    );

    const [first, second] = screen.getAllByTestId("maker-ingredient-row");
    expect(within(first).queryByTestId("maker-planned-short")).toBeNull();
    expect(within(second).getByTestId("maker-planned-short")).toHaveTextContent(
      "194",
    );
  });

  // One ingredient on its own line and inside a sub-recipe is two rows of a
  // draft; rows sharing a key are left behind when the closed run replaces them.
  it("keys each planned row of one ingredient apart", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});

    render(
      <ProductionIngredientsTable
        lines={[]}
        isPlanned
        planned={[entry, { ...entry }]}
        shortages={new Map()}
      />,
    );

    expect(screen.getAllByTestId("maker-ingredient-row")).toHaveLength(2);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it("shows rate and line amount under their own named columns in a draft", () => {
    render(
      <ProductionIngredientsTable
        lines={[]}
        isPlanned
        planned={[entry]}
        shortages={new Map()}
      />,
    );
    // The rate and the amount are both present and both named.
    expect(screen.getAllByText(t(UNIT_HEADER))[0]).toBeInTheDocument();
    expect(screen.getAllByText(t(LINE_HEADER))[0]).toBeInTheDocument();
    expect(screen.getByText("$45.00 / kg")).toBeInTheDocument();
    expect(screen.getByText("$9,000.00")).toBeInTheDocument();
  });

  it("gives a closed run the same two named columns from its lines", () => {
    render(<ProductionIngredientsTable lines={[line]} isPlanned={false} />);
    expect(screen.getAllByText(t(UNIT_HEADER))[0]).toBeInTheDocument();
    expect(screen.getAllByText(t(LINE_HEADER))[0]).toBeInTheDocument();
    expect(screen.getByText("$45.00 / kg")).toBeInTheDocument();
    // 200 kg at $45 — the line amount, not a rate in its place.
    expect(screen.getByText("$9,000.00")).toBeInTheDocument();
  });

  // A word under every rate about how it was averaged says nothing a cook
  // can act on: only a rate that is not the stock's own cost is explained.
  it.each(["avco", "fifo"])("puts no word under a %s rate", (source) => {
    const priced = { ...line, cost_source: source } as ProductionOrderLine;
    render(<ProductionIngredientsTable lines={[priced]} isPlanned={false} />);
    const row = screen.getByTestId("maker-ingredient-row");
    expect(row.textContent).not.toMatch(/avco|fifo|costSource/i);
  });

  it("never prints the raw cost-source word for a line with no cost", () => {
    const unpriced = {
      ...line,
      unit_cost_snapshot: null,
      cost_source: "none",
    } as unknown as ProductionOrderLine;
    render(<ProductionIngredientsTable lines={[unpriced]} isPlanned={false} />);
    expect(screen.queryByText("none")).not.toBeInTheDocument();
    expect(screen.getByText(t("costSource.none"))).toBeInTheDocument();
  });

  it("keeps column meanings consistent between DRAFT and COMPLETED", () => {
    // Same numbers, two states: the draft prints the rate under "UNIT COST", as
    // the closed run does, so closing the run changes no unit price on screen.
    const draft = render(
      <ProductionIngredientsTable
        lines={[]}
        isPlanned
        planned={[entry]}
        shortages={new Map()}
      />,
    );
    const draftHead = screen.getAllByText(t(UNIT_HEADER))[0].textContent;
    const draftValues = [
      screen.getByText("$45.00 / kg"),
      screen.getByText("$9,000.00"),
    ];
    draft.unmount();

    render(<ProductionIngredientsTable lines={[line]} isPlanned={false} />);
    // Same headers, same values under them.
    expect(screen.getAllByText(t(UNIT_HEADER))[0].textContent).toBe(draftHead);
    expect(screen.getByText("$45.00 / kg").textContent).toBe(
      draftValues[0].textContent,
    );
    expect(screen.getByText("$9,000.00").textContent).toBe(
      draftValues[1].textContent,
    );
  });

  it("names the shortage next to the number instead of staying silent", () => {
    render(
      <ProductionIngredientsTable
        lines={[]}
        isPlanned
        planned={[entry]}
        shortages={new Map([["tpl-wax", short("194")]])}
      />,
    );
    const note = screen.getByTestId("maker-planned-short");
    expect(note).toHaveTextContent("short 194 kg");
    // On the card's own full-width line, not inside the narrow quantity column.
    expect(note.parentElement).toHaveClass("col-span-3");
    expect(
      screen.getByText(/planned consumption exceeds stock/i),
    ).toBeInTheDocument();
  });

  it.each([
    ["2.4", "2400", "short 2,400 g"],
    ["0.018", "18", "short 18 g"],
  ])(
    "reads a shortage in the recipe line's unit: %s kg in stock",
    (kilograms, grams, expected) => {
      // The line is written in grams; the stock unit is only how the shelf
      // counts it.
      render(
        <ProductionIngredientsTable
          lines={[]}
          isPlanned
          planned={[{ ...entry, consumed_qty: kilograms }]}
          shortages={
            new Map([
              [
                "tpl-wax",
                {
                  ...short(grams),
                  uom_symbol: "g",
                  in_stock_unit: {
                    uom_symbol: "kg",
                    needed: kilograms,
                    available: "0",
                    shortage: kilograms,
                  },
                },
              ],
            ])
          }
        />,
      );
      expect(screen.getByTestId("maker-planned-short")).toHaveTextContent(
        expected,
      );
    },
  );

  it("says so when the units cannot be compared", () => {
    render(
      <ProductionIngredientsTable
        lines={[]}
        isPlanned
        planned={[entry]}
        shortages={new Map([["tpl-wax", short(null)]])}
      />,
    );
    expect(screen.getByTestId("maker-planned-short")).toHaveTextContent(
      /cannot be compared/i,
    );
  });

  it("keeps the plain forecast when everything is covered", () => {
    render(
      <ProductionIngredientsTable
        lines={[]}
        isPlanned
        planned={[entry]}
        shortages={new Map()}
      />,
    );
    expect(screen.queryByTestId("maker-planned-short")).not.toBeInTheDocument();
    expect(
      screen.queryByText(/planned consumption exceeds stock/i),
    ).not.toBeInTheDocument();
  });
});

/**
 * A closed run's consumption is stored twice: on the line at numeric(12,4)
 * and in the moves ledger at numeric(12,3). The order page prints both, one
 * above the other, so a reader saw "3.2288 kg" and "3.229 kg" for the same
 * event with nothing saying which to trust. The ledger is what the reader
 * compares against, so the table reads at the ledger's own scale.
 */
describe("ProductionIngredientsTable — the consumption reads like the move it wrote", () => {
  const fractionalLine = {
    ...line,
    consumed_qty: "3.2288",
  } as ProductionOrderLine;
  const fractionalEntry = { ...entry, consumed_qty: "3.2288" };

  it("a closed run's line reads at the move's scale (3.229, not 3.2288)", () => {
    render(
      <ProductionIngredientsTable lines={[fractionalLine]} isPlanned={false} />,
    );
    expect(screen.getByText("3.229 kg")).toBeInTheDocument();
    expect(screen.queryByText("3.2288 kg")).not.toBeInTheDocument();
  });

  it("a draft's planned consumption reads at the same scale", () => {
    render(
      <ProductionIngredientsTable
        lines={[]}
        isPlanned
        planned={[fractionalEntry]}
        shortages={new Map()}
      />,
    );
    expect(screen.getByText("3.229 kg")).toBeInTheDocument();
  });

  it("values under three decimals are not padded", () => {
    const twoDecimals = {
      ...line,
      consumed_qty: "2.5",
    } as ProductionOrderLine;
    render(
      <ProductionIngredientsTable lines={[twoDecimals]} isPlanned={false} />,
    );
    expect(screen.getByText("2.5 kg")).toBeInTheDocument();
  });
});

describe("ProductionIngredientsTable — a run recorded after the fact", () => {
  it("names what the records did not hold on the line", () => {
    render(
      <ProductionIngredientsTable
        lines={[{ ...line, shortfall_qty: "4.0000" }]}
        isPlanned={false}
      />,
    );
    expect(screen.getByTestId("maker-line-shortfall")).toHaveTextContent(
      "detail.line.shortfall",
    );
  });

  it("says nothing on a line drawn in full", () => {
    render(<ProductionIngredientsTable lines={[line]} isPlanned={false} />);
    expect(
      screen.queryByTestId("maker-line-shortfall"),
    ).not.toBeInTheDocument();
  });
});

describe("ProductionIngredientsTable — the estimate beside each ingredient", () => {
  it("says whether the difference came from a price or from a quantity", () => {
    const estimated: ProductionOrderLine = {
      id: "line-est",
      production_order_id: "order-1",
      child_template_id: "tpl-wax",
      child_template_name: "Soy wax",
      consumed_qty: "10",
      unit: "kg",
      unit_cost_snapshot: "5",
      cost_source: "fifo",
      estimated_qty: "8",
      estimated_unit_cost_snapshot: "2",
    } as unknown as ProductionOrderLine;

    render(<ProductionIngredientsTable lines={[estimated]} />);

    const cell = screen.getByTestId("maker-line-estimate");
    // 8 standard kg at 2.00 estimated, against 10 kg at 5.00 actually paid.
    expect(cell.textContent).toContain("Est. $16.00");
    expect(screen.getByTestId("maker-line-price-effect").textContent).toContain(
      "from price +$30.00",
    );
    expect(screen.getByTestId("maker-line-qty-effect").textContent).toContain(
      "from quantity +$4.00",
    );
  });

  it("repeats no planned figure that is the cost itself", () => {
    const asPlanned = productionOrderLine({
      id: "line-same",
      production_order_id: "order-1",
      child_template_id: "tpl-wax",
      child_template_name: "Soy wax",
      consumed_qty: "10",
      unit: "kg",
      unit_cost_snapshot: "5",
      cost_source: "fifo",
      estimated_qty: "10",
      estimated_unit_cost_snapshot: "5",
    });

    render(<ProductionIngredientsTable lines={[asPlanned]} />);

    expect(screen.queryByTestId("maker-line-estimate")).not.toBeInTheDocument();
  });

  it.each([
    // 27.998 x 3.4 is 95.1932, and the stock drawn added up to 95.20.
    { planned: "27.998", shown: false },
    // Two groszy are a price that moved.
    { planned: "27.994", shown: true },
  ])(
    "tells rounding from a price when the planned amount went in ($planned)",
    ({ planned, shown }) => {
      const belly = productionOrderLine({
        consumed_qty: "3.4",
        unit_cost_snapshot: "28",
        cost_source: "fifo",
        estimated_qty: "3.4",
        estimated_unit_cost_snapshot: planned,
      });

      render(<ProductionIngredientsTable lines={[belly]} />);

      expect(screen.queryAllByTestId("maker-line-estimate")).toHaveLength(
        shown ? 1 : 0,
      );
    },
  );

  it("does not call a sub-milligram difference a quantity variance", () => {
    // The standard is 2.3004 kg and the draw 2.3000: the ledger keeps three
    // places, so the same amount written twice is no difference to charge.
    const estimated: ProductionOrderLine = {
      ...line,
      id: "line-est",
      production_order_id: "order-1",
      child_template_id: "tpl-pork",
      child_template_name: "Pork",
      consumed_qty: "2.3000",
      unit_cost_snapshot: "300",
      estimated_qty: "2.3004",
      estimated_unit_cost_snapshot: "300",
    };

    render(<ProductionIngredientsTable lines={[estimated]} />);

    expect(screen.getByTestId("maker-line-estimate")).toBeInTheDocument();
    expect(
      screen.queryByTestId("maker-line-qty-effect"),
    ).not.toBeInTheDocument();
  });

  it("shows no estimate on a run that closed before one was kept", () => {
    render(<ProductionIngredientsTable lines={[line]} />);
    expect(screen.queryByTestId("maker-line-estimate")).not.toBeInTheDocument();
  });
});

describe("ProductionIngredientsTable — a line cost landing on half a grosz", () => {
  it("rounds the line and its estimate up, as the run's own total does", () => {
    // Estimate and cost are the same here, so the table says the cost once;
    // an estimate rounded down would differ by a grosz and show up as $1.21.
    const gramLine: ProductionOrderLine = {
      id: "line-salt",
      production_order_id: "order-1",
      child_template_id: "tpl-salt",
      child_template_name: "Salt",
      consumed_qty: "67.5",
      unit: "g",
      source_location_id: null,
      unit_cost_snapshot: "0.018",
      cost_source: "fifo",
      estimated_qty: "67.5",
      estimated_unit_cost_snapshot: "0.018",
    };

    render(<ProductionIngredientsTable lines={[gramLine]} />);

    // 67.5 g at 0.018 is exactly 1.215, which the server rounds to 1.22 —
    // the figure the run's header, estimate tile and batch record show. In
    // floats the product is 1.2149999…, and the table printed 1.21 beside
    // that header.
    const row = screen.getByTestId("maker-ingredient-row");
    expect(within(row).getByText("$1.22")).toBeInTheDocument();
    expect(screen.queryByTestId("maker-line-estimate")).not.toBeInTheDocument();
    expect(screen.queryByText(/1\.21/)).not.toBeInTheDocument();
  });
});

describe("ProductionIngredientsTable — where an ingredient came from", () => {
  it("names the shelf by its path, so two shelves of one name tell apart", async () => {
    serveLocations([
      { id: "room-a", name: "Workshop" },
      { id: "shelf-a", name: "Shelf 1", parent_id: "room-a" },
    ]);
    const located = {
      ...line,
      source_location_id: "shelf-a",
      source_location_name: "Shelf 1",
    } as ProductionOrderLine;
    render(<ProductionIngredientsTable lines={[located]} isPlanned={false} />);

    await waitFor(() =>
      expect(screen.getByText(/Workshop.*Shelf 1/)).toBeInTheDocument(),
    );
  });

  it("names a draft's planned draws by path too", async () => {
    serveLocations([
      { id: "room-a", name: "Workshop" },
      { id: "shelf-a", name: "Shelf 1", parent_id: "room-a" },
    ]);
    const drafted: CostBreakdownEntry = {
      ...entry,
      planned_draws: [
        { location_id: "shelf-a", location_name: "Shelf 1", quantity: "5" },
      ],
    } as unknown as CostBreakdownEntry;
    render(
      <ProductionIngredientsTable
        lines={[]}
        isPlanned
        planned={[drafted]}
        shortages={new Map()}
      />,
    );

    await waitFor(() =>
      expect(screen.getByText(/Workshop.*Shelf 1/)).toBeInTheDocument(),
    );
  });
});

describe("ProductionIngredientsTable — a small amount reads as a cook says it", () => {
  it("writes it in grams, its rate per the unit it is kept in", () => {
    render(
      <ProductionIngredientsTable
        lines={[
          {
            ...line,
            child_template_name: "Salt",
            consumed_qty: "0.0720",
            unit_cost_snapshot: "2",
          },
        ]}
      />,
    );

    expect(screen.getByText("72 g")).toBeInTheDocument();
    expect(screen.getByText(/\$2\.00 \/ kg/)).toBeInTheDocument();
    expect(screen.queryByText(/0[.,]072/)).toBeNull();
  });

  it("keeps a gram-priced ingredient's rate at the places it was stored with", () => {
    // Salt at 0.007 a gram: the currency's two places turned the rate into
    // 0.01, which beside the 67.5 g line and its 0.47 total is a different
    // price from the one the line was costed at.
    render(
      <ProductionIngredientsTable
        lines={[
          {
            ...line,
            child_template_name: "Salt",
            consumed_qty: "67.5",
            unit: "g",
            unit_cost_snapshot: "0.007",
          },
        ]}
      />,
    );

    expect(screen.getByText("$0.007 / g")).toBeInTheDocument();
    expect(screen.getByText("$0.47")).toBeInTheDocument();
    expect(screen.queryByText("$0.01")).toBeNull();
  });

  it("keeps a four-place gram rate from reading as a whole grosz", () => {
    // 600 g of cure at 0.0152 a gram costs 9.12; two places would show 0.02,
    // which reads as 12.00 beside the line's own amount.
    render(
      <ProductionIngredientsTable
        lines={[
          {
            ...line,
            child_template_name: "Cure",
            consumed_qty: "600",
            unit: "g",
            unit_cost_snapshot: "0.0152",
          },
        ]}
      />,
    );

    expect(screen.getByText("$0.0152 / g")).toBeInTheDocument();
    expect(screen.getByText("$9.12")).toBeInTheDocument();
    expect(screen.queryByText("$0.02")).toBeNull();
  });

  it("keeps a planned gram-priced row's rate below a grosz too", () => {
    // The draft's table takes the rate from the breakdown, so the browser
    // shows the same four places the server kept.
    render(
      <ProductionIngredientsTable
        lines={[]}
        isPlanned
        planned={[
          {
            ...entry,
            child_template_name: "Salt",
            consumed_qty: "67.5",
            unit: "g",
            unit_cost: "0.007",
            cost: "0.47",
          },
        ]}
        shortages={new Map()}
      />,
    );

    expect(screen.getByText("$0.007 / g")).toBeInTheDocument();
    expect(screen.getByText("$0.47")).toBeInTheDocument();
    expect(screen.queryByText("$0.01")).toBeNull();
  });
});

describe("ProductionIngredientsTable — one consumption, one figure", () => {
  it("reads a small amount as the stock movement holds it", () => {
    render(
      <ProductionIngredientsTable
        lines={[{ ...line, consumed_qty: "0.9583" }]}
      />,
    );

    expect(screen.getByText("958 g")).toBeInTheDocument();
  });

  it("keeps an amount too small for a movement to show", () => {
    render(
      <ProductionIngredientsTable
        lines={[{ ...line, consumed_qty: "0.0004" }]}
      />,
    );

    expect(screen.getByText("0.4 g")).toBeInTheDocument();
  });
});

describe("ProductionIngredientsTable — the quantity is named for the run's state", () => {
  it.each([
    ["a started run", {}, "detail.line.qty"],
    ["a planned run", { isPlanned: true }, "detail.line.qtyPlanned"],
  ])("heads the column of %s", (_state, props, key) => {
    render(
      <ProductionIngredientsTable
        lines={[line]}
        planned={[entry]}
        {...props}
      />,
    );

    // The desktop header and the phone card's label.
    expect(screen.getAllByText(key)).toHaveLength(2);
  });
});

describe("ProductionIngredientsTable — figures stand under their headers", () => {
  it("lays every row on the header's own columns", () => {
    render(<ProductionIngredientsTable lines={[line]} />);

    // Columns sized row by row would each take their own widths.
    const row = screen.getByTestId("maker-ingredient-row");
    const header = screen.getByText(UNIT_HEADER, {
      selector: "span",
    }).parentElement!;
    for (const part of [header, row]) {
      expect(part).toHaveClass("sm:col-span-4", "sm:grid-cols-subgrid");
    }
    expect(row.parentElement).toHaveClass("sm:grid-cols-[1fr_auto_auto_auto]");
  });
});
