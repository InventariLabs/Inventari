import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@/test/utils";
import { POLinesCard } from "./POLinesCard";
import { tFor, withLanguage } from "@/test/mocks/i18n";
import { formatMoney } from "@/utils/formatters";

/** toHaveTextContent folds the non-breaking spaces Intl writes; fold ours too. */
const pln = (value: number) =>
  formatMoney(value, "PLN", "pl").replace(/\s+/g, " ");
import type {
  POLine,
  POStatus,
} from "@/modules/purchase_orders/types/purchase-orders";

function line(over: Partial<POLine> = {}): POLine {
  return {
    id: "line-1",
    purchase_order_id: "po-1",
    product_template_id: null,
    name: "Dell Latitude 5540",
    quantity_ordered: "4.000",
    quantity_received: "0.000",
    unit_price: "4200.00",
    uom_id: null,
    uom_symbol: "pcs",
    tax_rate: "23.00",
    line_number: 1,
    notes: null,
    ...over,
  };
}

function renderCard(lines: POLine[], status: POStatus = "CONFIRMED") {
  return render(
    <POLinesCard
      lines={lines}
      poNet={16800}
      poTax={3864}
      poTotal={20664}
      currency="PLN"
      locale="pl"
      status={status}
      t={tFor("purchase_orders")}
    />,
  );
}

/**
 * The line's tax rate is read off the wire and was printed as JavaScript
 * writes numbers — a fractional rate showed a dot on a Polish screen, in the
 * same parentheses as the amounts that already used the reader's mark.
 */
describe("POLinesCard — the tax rate speaks the reader's mark", () => {
  it("writes the rate with the language's decimal mark", async () => {
    await withLanguage("pl", () => {
      renderCard([line({ tax_rate: "23.50" })]);

      expect(screen.getByText(/23,5%/)).toBeInTheDocument();
      expect(screen.queryByText(/23\.5%/)).not.toBeInTheDocument();
    });
  });

  it("rounds no fraction of the rate away", async () => {
    await withLanguage("pl", () => {
      renderCard([line({ tax_rate: "7.70" })]);

      expect(screen.getByText(/7,7%/)).toBeInTheDocument();
    });
  });

  /**
   * The rate on an order line is a number somebody checks against the
   * invoice. formatPercentLocale fixed its decimal count to the one the call
   * site named, so the wire's 20.75 read "20,8%" — a rate nobody put there.
   */
  it("keeps every digit of a fractional rate", async () => {
    await withLanguage("pl", () => {
      renderCard([line({ tax_rate: "20.75" })]);

      expect(screen.getByText(/20,75%/)).toBeInTheDocument();
      expect(screen.queryByText(/20,8%/)).not.toBeInTheDocument();
    });
  });
});

/**
 * The quantity and its unit, as the reader's language writes them.
 *
 * The card printed both as they arrive: "4.000 pcs" — three decimals on a
 * unit that has none, an English symbol beside a list that says "szt.", and
 * an English decimal point next to "14,00 USD" in the same row.
 */
describe("POLinesCard — the quantity and the unit read as one row", () => {
  it("writes four pieces as the reader counts them", async () => {
    await withLanguage("pl", () => {
      renderCard([line({ quantity_ordered: "4.000", uom_symbol: "pcs" })]);

      expect(screen.getByText(/^4$/)).toBeInTheDocument();
      expect(screen.getAllByText("szt.").length).toBeGreaterThan(0);
      expect(screen.queryByText("4.000")).not.toBeInTheDocument();
      expect(screen.queryByText("pcs")).not.toBeInTheDocument();
    });
  });
});

/**
 * A product kept in grams stores its price per gram, and 0,0789 zł/g is not
 * a figure a buyer checks against a quote; 78,90 zł/kg is. The line keeps its
 * stored rate and its gross, and reads in the unit the price is quoted in.
 */
describe("POLinesCard — a gram line's price reads per kilogram", () => {
  it("shows the stored rate per kilogram and keeps the line's gross", async () => {
    await withLanguage("pl", async () => {
      renderCard([
        line({
          quantity_ordered: "4.000",
          unit_price: "0.0789",
          uom_id: "1",
          uom_symbol: "g",
          tax_rate: "0",
        }),
      ]);

      expect(await screen.findByText(/78,90\s*zł/)).toBeInTheDocument();
      expect(screen.getByText(/\/\s*kg/)).toBeInTheDocument();
      // The line still sums from the gram rate: 4 g × 0,0789 zł.
      expect(screen.getAllByText(pln(0.32)).length).toBeGreaterThan(0);
    });
  });

  it("shows 0,125 a gram as 125,00 zł a kilogram", async () => {
    await withLanguage("pl", async () => {
      renderCard([
        line({
          quantity_ordered: "4.000",
          unit_price: "0.125",
          uom_id: "1",
          uom_symbol: "g",
          tax_rate: "0",
        }),
      ]);

      expect(await screen.findByText(/125,00\s*zł/)).toBeInTheDocument();
      expect(screen.getByText(/\/\s*kg/)).toBeInTheDocument();
    });
  });
});

/**
 * The receipt progress was gated by `line.quantity_received <
 * line.quantity_ordered` — text against text, so "3.000" < "10.000" was
 * false. A line received three of ten drew neither the bar nor the pair of
 * numbers, while three of four drew both, and the reader of a partly received
 * large line saw no trace that anything had arrived. The quantities travel as
 * text; this gate was the one place in the card that forgot to read them as
 * numbers before comparing.
 */
describe("POLinesCard — a line received three of ten says so", () => {
  it("draws one meter per partly received line, whatever the magnitudes", async () => {
    await withLanguage("pl", () => {
      renderCard([
        line({
          id: "large",
          quantity_ordered: "10.000",
          quantity_received: "3.000",
        }),
        line({
          id: "small",
          quantity_ordered: "4.000",
          quantity_received: "3.000",
        }),
      ]);

      expect(screen.getAllByRole("meter")).toHaveLength(2);
    });
  });

  it("names both numbers the large line compares", async () => {
    await withLanguage("pl", () => {
      renderCard([
        line({
          id: "large",
          quantity_ordered: "10.000",
          quantity_received: "3.000",
        }),
      ]);

      expect(screen.getByText("3/10")).toBeInTheDocument();
    });
  });

  /**
   * The meter's label interpolated the wire's own strings, so a screen
   * reader was told "Przyjęto 3.000 z 10.000" — three thousand received of
   * ten thousand — about a line where three of ten had arrived.
   */
  it("writes the two numbers the meter names the reader's way", async () => {
    await withLanguage("pl", () => {
      renderCard([
        line({
          quantity_ordered: "10.000",
          quantity_received: "3.000",
        }),
      ]);

      expect(screen.getByRole("meter")).toHaveAttribute(
        "aria-label",
        "Przyjęto 3 z 10",
      );
    });
  });
});

/**
 * The line is a row of columns: the name at the left edge, and every amount in
 * a column of its own, the way the document detail lays out its lines. A
 * sentence such as "4 200,00 zł / szt. = 20 664,00 zł (Netto: …)" would read as
 * if the net plus the rate came to the tax.
 */
describe("POLinesCard — the lines read as columns", () => {
  const cellUnder = (header: string) => {
    const table = screen.getByRole("table");
    const headers = within(table)
      .getAllByRole("columnheader")
      .map((h) => h.textContent?.trim());
    const column = headers.indexOf(header);
    expect(column, `no "${header}" column in ${headers.join(", ")}`).not.toBe(
      -1,
    );
    const [, firstLine] = within(table).getAllByRole("row");
    return within(firstLine).getAllByRole("cell")[column];
  };

  it("gives the net, the tax and the total a column each", async () => {
    await withLanguage("pl", () => {
      renderCard([line()]);

      expect(cellUnder("Netto")).toHaveTextContent(pln(16800));
      const tax = cellUnder("VAT");
      expect(tax).toHaveTextContent(pln(3864));
      expect(tax).toHaveTextContent("23%");
      expect(cellUnder("Suma")).toHaveTextContent(pln(20664));
      expect(cellUnder("Cena netto")).toHaveTextContent(pln(4200));
    });
  });

  it("writes no sum that reads as net plus a rate", async () => {
    await withLanguage("pl", () => {
      renderCard([line()]);

      expect(screen.queryByText(/\+\s*23,0%\s*=/)).not.toBeInTheDocument();
    });
  });

  it("shows how much arrived only once something could have", async () => {
    await withLanguage("pl", () => {
      renderCard([line()], "DRAFT");

      const headers = within(screen.getByRole("table"))
        .getAllByRole("columnheader")
        .map((h) => h.textContent?.trim());
      expect(headers).not.toContain("Przyjęto");
    });
  });
});

describe("POLinesCard — the lines add up to the footer", () => {
  it("prints each line's rounded gross and the footer it sums to", async () => {
    await withLanguage("pl", () => {
      render(
        <POLinesCard
          lines={[
            line({
              id: "ethiopia",
              name: "Ethiopia",
              quantity_ordered: "5.000",
              unit_price: "78.90",
              line_number: 1,
            }),
            line({
              id: "colombia",
              name: "Colombia",
              quantity_ordered: "3.000",
              unit_price: "64.50",
              line_number: 2,
            }),
            line({
              id: "syrup",
              name: "Syrup",
              quantity_ordered: "6.000",
              unit_price: "23.50",
              line_number: 3,
            }),
            line({
              id: "filters",
              name: "Filters",
              quantity_ordered: "500.000",
              unit_price: "0.09",
              line_number: 4,
            }),
          ]}
          poNet={774}
          poTax={178.03}
          poTotal={952.03}
          currency="PLN"
          locale="pl"
          status="CONFIRMED"
          t={tFor("purchase_orders")}
        />,
      );

      const table = screen.getByRole("table");
      const headers = within(table)
        .getAllByRole("columnheader")
        .map((h) => h.textContent?.trim());
      const column = headers.indexOf("Suma");
      expect(column).not.toBe(-1);
      const grosses = within(table)
        .getAllByRole("row")
        .slice(1)
        .map((row) => within(row).getAllByRole("cell")[column]);

      expect(grosses).toHaveLength(4);
      expect(grosses[0]).toHaveTextContent(pln(485.24));
      expect(grosses[1]).toHaveTextContent(pln(238.01));
      expect(grosses[2]).toHaveTextContent(pln(173.43));
      expect(grosses[3]).toHaveTextContent(pln(55.35));
      expect(screen.getByText(pln(952.03))).toBeInTheDocument();
    });
  });
});

describe("POLinesCard — a line with no price", () => {
  it("says the total is not known instead of printing a sum", () => {
    render(
      <POLinesCard
        lines={[line({ unit_price: null })]}
        poNet={0}
        poTax={0}
        poTotal={0}
        totalKnown={false}
        currency="PLN"
        locale="pl"
        status="DRAFT"
        t={tFor("purchase_orders")}
      />,
    );

    expect(screen.getByText("No price yet")).toBeInTheDocument();
    expect(screen.queryByText(/^Net.*:$/)).not.toBeInTheDocument();
    // Nor does the line itself claim to be worth nothing.
    expect(screen.queryByText(/0,00/)).not.toBeInTheDocument();
  });
});

describe("POLinesCard — on a phone", () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("max-width"),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it("lists the lines instead of squeezing seven columns into 390 px", async () => {
    await withLanguage("pl", () => {
      renderCard([line()]);

      expect(screen.queryByRole("table")).not.toBeInTheDocument();
      const [only] = screen.getAllByRole("listitem");
      expect(only).toHaveTextContent("Dell Latitude 5540");
      expect(only).toHaveTextContent(pln(20664));
    });
  });
});

/**
 * The card title, the line numbers and the totals all sit on the same left
 * edge, and the totals' right edge matches the sum column: one gutter inside
 * the card, not a card padding plus a second inset.
 */
describe("POLinesCard — one gutter for title, rows and totals", () => {
  it("sets the card padding and the table cells on one inset", () => {
    const original = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation(() => ({
      matches: false,
      media: "",
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    try {
      const { container } = renderCard([line()]);

      expect(container.querySelector(".rounded-xl")).toHaveClass("p-0");
      const cells = container.querySelectorAll("th, td");
      expect(cells.length).toBeGreaterThan(0);
      for (const cell of cells) {
        expect(cell.className).toContain("sm:px-6");
      }
    } finally {
      window.matchMedia = original;
    }
  });
});

describe("POLinesCard — goods that arrived damaged or on hold", () => {
  it("names the held part beside what was received", () => {
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    renderCard([
      line({ quantity_received: "4.000", quantity_held: "2.000" }),
      line({ id: "line-2", line_number: 2, quantity_held: "0" }),
    ]);

    expect(
      screen.getAllByText("Damaged or on hold on arrival: 2 pcs."),
    ).toHaveLength(1);
  });
});
