import { act, type ReactNode } from "react";
import "@/modules/shopping_lists/module";
import "@/modules/nutrition/module";
import "@/modules/announcements/module";
import { screen, waitFor, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, it, expect } from "vitest";
import { render } from "@/test/utils";
import { signInWith } from "@/test/auth";
import { tFor, withLanguage } from "@/test/mocks/i18n";
import { DocumentDetailLinesCard } from "./DocumentDetailLinesCard";
import { userEvent } from "@testing-library/user-event";
import { vi } from "vitest";
import type {
  DocumentLine,
  WarehouseDocument,
} from "@/modules/warehouse/types";
import { documentLine, warehouseDocument } from "@/test/factories/documents";
import * as modulesCtx from "@/contexts/ModulesContext";
import "@/modules/stock_takes/module";
import { formatDate } from "@/utils/formatters";
import { moduleRegistry, slotComponent } from "@/lib/moduleRegistry";
import type { SlotDataMap } from "@/lib/moduleRegistry";
import { api } from "@/lib/api/client";
import { serveLocations } from "@/test/serveLocations";
import type { UomCategory } from "@/types";

// Both layouts at once: these tests hold the table and the cards to the
// same content, and each screen shows one of the two.
vi.mock("@/components/ui/TableOrCards", () => ({
  TableOrCards: (p: { table: ReactNode; cards: ReactNode }) => (
    <>
      {p.cards}
      {p.table}
    </>
  ),
}));

// The weight and volume units a price is read in, so a gram or millilitre
// rate is shown as the kilogram or litre figure a buyer knows.
const uomCatalogue = vi.hoisted<UomCategory[]>(() => [
  {
    id: "weight",
    name: "Weight",
    uoms: [
      {
        id: "1",
        category_id: "weight",
        name: "Gram",
        symbol: "g",
        factor: "1",
        is_reference: true,
        is_system: true,
        rounding: "0.001",
      },
      {
        id: "2",
        category_id: "weight",
        name: "Kilogram",
        symbol: "kg",
        factor: "1000",
        is_reference: false,
        is_system: true,
        rounding: "0.001",
      },
    ],
  },
  {
    id: "volume",
    name: "Volume",
    uoms: [
      {
        id: "3",
        category_id: "volume",
        name: "Millilitre",
        symbol: "ml",
        factor: "1",
        is_reference: true,
        is_system: true,
        rounding: "0.001",
      },
      {
        id: "4",
        category_id: "volume",
        name: "Litre",
        symbol: "l",
        factor: "1000",
        is_reference: false,
        is_system: true,
        rounding: "0.001",
      },
    ],
  },
]);
vi.mock("@/modules/shared/hooks/useUoms", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/shared/hooks/useUoms")>()),
  useUoms: () => ({
    data: uomCatalogue,
    isError: false,
  }),
}));

// The price columns follow the profile as well as the document type, so the
// profile is the test's to state.
let valueTracking = true;
vi.mock("@/modules/warehouse/hooks/useDocumentProfile", () => ({
  useDocumentProfile: () => ({
    data: { value_tracking_enabled: valueTracking },
  }),
}));

function line(overrides: Partial<DocumentLine>): DocumentLine {
  return documentLine({
    id: "l1",
    document_id: "d1",
    item_id: null,
    product_template_id: null,
    name: "Bolts M8",
    brand: null,
    barcode: null,
    quantity: "10",
    expected_quantity: "10",
    done_quantity: "0",
    uom: null,
    batch_number: null,
    expiry_date: null,
    notes: null,
    line_number: 1,
    ...overrides,
  });
}

function doc(
  lines: DocumentLine[],
  overrides: Partial<WarehouseDocument> = {},
): WarehouseDocument {
  return warehouseDocument({
    id: "d1",
    organization_id: "o1",
    type: "IN",
    number: "IN/2026/008",
    status: "CONFIRMED",
    partner_id: null,
    source_location_id: null,
    target_location_id: null,
    scheduled_date: null,
    notes: null,
    external_reference: null,
    lines,
    created_by: "u1",
    confirmed_by: null,
    created_at: "2026-08-01T10:00:00Z",
    updated_at: "2026-08-01T10:00:00Z",
    confirmed_at: null,
    completed_at: null,
    ...overrides,
  });
}

function renderCard(
  lines: DocumentLine[],
  overrides: Partial<WarehouseDocument> = {},
  cardOverrides: Partial<Parameters<typeof DocumentDetailLinesCard>[0]> = {},
) {
  return render(
    <DocumentDetailLinesCard
      document={doc(lines, overrides)}
      formatQuantity={(v) => String(v)}
      {...cardOverrides}
    />,
  );
}

// The counting module puts a lazily loaded slot on every line. Left to finish
// on its own it lands inside whichever test happens to run next, and the
// console gate fails that one with "a suspended resource finished loading
// inside a test" — so which test failed depended on how fast the machine
// was. Render one card here, outside act, and wait for the import to settle.
beforeAll(async () => {
  const { unmount } = renderCard([line({})]);
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  unmount();
});

describe("DocumentDetailLinesCard — a line's product", () => {
  it("leads to where the product stands", () => {
    renderCard([line({ product_template_id: "p1" })]);

    const links = screen.getAllByRole("link", { name: "Bolts M8" });
    expect(links[0]).toHaveAttribute("href", "/inventory/stock?template=p1");
  });

  it("stays text on a line written by hand", () => {
    renderCard([line({})]);

    expect(screen.queryByRole("link", { name: "Bolts M8" })).toBeNull();
  });
});

describe("DocumentDetailLinesCard — a correction's line", () => {
  it("reads in stock terms, like the summary above it", () => {
    // Less issued puts goods back: the line said "-1" under "+1 / −0".
    renderCard([line({ quantity: "-1", expected_quantity: "-1" })], {
      type: "CORRECTION",
      corrects_document_type: "OUT",
    });
    expect(screen.getAllByText("+1").length).toBeGreaterThan(0);
    expect(screen.getAllByText("added to stock").length).toBeGreaterThan(0);
  });

  it("takes goods off stock when a receipt is corrected downwards", () => {
    renderCard([line({ quantity: "-2", expected_quantity: "-2" })], {
      type: "CORRECTION",
      corrects_document_type: "IN",
    });
    expect(screen.getAllByText("-2").length).toBeGreaterThan(0);
    expect(screen.getAllByText("removed from stock").length).toBeGreaterThan(0);
  });
});

describe("DocumentDetailLinesCard — a corrected line", () => {
  it("shows the corrected quantity, the change and the mark on both layouts", () => {
    renderCard(
      [
        line({
          expected_quantity: "50",
          quantity: "50",
          done_quantity: "50",
          correction_delta: "-45",
          corrected_quantity: "5",
          uom: {
            id: "u1",
            symbol: "pcs",
            name: "pieces",
            rounding: "1",
          } as NonNullable<DocumentLine["uom"]>,
        }),
      ],
      { status: "COMPLETED" },
    );

    expect(
      screen.getAllByText(/done 5 \/ planned 50/i).length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      screen.getAllByText("Change: -45 pcs.").length,
    ).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("Corrected").length).toBeGreaterThanOrEqual(2);
  });
});

describe("DocumentDetailLinesCard — quantity column", () => {
  it("shows no bar under the quantity when nothing is executed", () => {
    // A grey track under every number in a read-only table reads as an
    // underlined input: the view looked like a form.
    renderCard([line({ done_quantity: "0" })]);
    expect(screen.queryByRole("meter")).not.toBeInTheDocument();
  });

  it("shows no bar when the line is fully executed", () => {
    // A full bar repeats what the status says.
    renderCard([line({ done_quantity: "10" })]);
    expect(screen.queryByRole("meter")).not.toBeInTheDocument();
  });

  it("shows a labelled meter while the line is part-done", () => {
    renderCard([line({ done_quantity: "4" })]);
    const meter = screen.getByRole("meter");
    expect(meter).toHaveAttribute("aria-valuenow", "4");
    expect(meter).toHaveAttribute("aria-valuemax", "10");
  });

  it("prints the received number next to the planned one while part-done", () => {
    // The done number is printed beside the planned one, not only in a title
    // attribute, which is invisible on touch, in print and in copied text.
    // The Quantity column alone would show the planned figure.
    renderCard([line({ done_quantity: "4" })]);
    // The mobile card variant prints it, and so must the desktop table, which
    // does not hide the number in a title attribute. Both variants print it.
    expect(
      screen.getAllByText(/done 4 \/ planned 10/i).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("names the shortage a lot's line carries beside its plan", () => {
    // A delivery short of its total keeps the whole shortfall on the first
    // lot's line, so that line's plan alone read as a plan for the lot. The
    // shortage belongs to the lot the line names, and the label says so.
    renderCard(
      [
        line({
          id: "l1",
          name: "Jars",
          quantity: "25",
          expected_quantity: "25",
          done_quantity: "10",
          batch_number: "A",
          discrepancy_code: "SHORTAGE",
        }),
        line({
          id: "l2",
          line_number: 2,
          name: "Jars",
          quantity: "15",
          expected_quantity: "15",
          done_quantity: "15",
          batch_number: "B",
        }),
      ],
      { status: "COMPLETED" },
    );

    // Once in the table and once in the card.
    expect(
      screen.getAllByText("Done 10 / planned 25 · shortage on this lot: 15"),
    ).toHaveLength(2);
  });

  it("names what arrived and what is missing on a short line", () => {
    renderCard(
      [
        line({
          name: "UHT Milk 3.2%",
          uom: { id: "u-pcs", symbol: "pcs", name: "pieces", rounding: "1" },
          quantity: "12",
          expected_quantity: "12",
          done_quantity: "9",
          discrepancy_code: "SHORTAGE",
        }),
      ],
      { status: "COMPLETED" },
    );

    expect(screen.getAllByText("Done 9 / planned 12")).toHaveLength(2);
    expect(screen.getAllByText("Shortage: 3 pcs.")).toHaveLength(2);
    expect(screen.queryByText("Brak ilości")).not.toBeInTheDocument();
  });

  it("names what is missing beside what a short line holds back", () => {
    const short = line({
      name: "UHT Milk 3.2%",
      uom: { id: "u-pcs", symbol: "pcs", name: "pieces", rounding: "1" },
      quantity: "10",
      expected_quantity: "10",
      done_quantity: "7",
      held_quantity: "2",
      discrepancy_code: "DAMAGE",
    });
    renderCard([short], { status: "COMPLETED" });

    // The reason is of the two held pieces, not of the three that never came.
    expect(screen.getAllByText("Quarantined: 2 pcs.")).toHaveLength(2);
    expect(screen.getAllByText("Shortage: 3 pcs.")).toHaveLength(2);
  });

  it("labels a short line in Polish with what arrived and what is missing", async () => {
    await withLanguage("pl", async () => {
      renderCard(
        [
          line({
            name: "UHT Milk 3.2%",
            uom: { id: "u-pcs", symbol: "pcs", name: "pieces", rounding: "1" },
            quantity: "12",
            expected_quantity: "12",
            done_quantity: "9",
            discrepancy_code: "SHORTAGE",
          }),
        ],
        { status: "COMPLETED" },
      );

      expect(screen.getAllByText("Wykonano 9 / Plan 12")).toHaveLength(2);
      expect(screen.getAllByText("Niedobór: 3 szt.")).toHaveLength(2);
      expect(screen.queryByText("Brak ilości")).not.toBeInTheDocument();
    });
  });

  it("marks the pieces of a line that nobody scanned", () => {
    renderCard(
      [
        line({
          name: "UHT Milk 3.2%",
          uom: { id: "u-pcs", symbol: "pcs", name: "pieces", rounding: "1" },
          quantity: "5",
          expected_quantity: "5",
          done_quantity: "5",
          unscanned_quantity: "3.000",
        }),
      ],
      { status: "COMPLETED" },
    );

    // Once in the table and once in the card.
    expect(screen.getAllByText("Not scanned: 3 pcs.")).toHaveLength(2);
  });

  it("does not call a lot short while the receipt is still being worked", () => {
    // While a receipt is in progress, done < planned is work left, not a
    // shortage: neither the lot nor the document has said anything is short.
    renderCard([
      line({
        id: "l1",
        name: "Jars",
        quantity: "10",
        expected_quantity: "10",
        done_quantity: "3",
        batch_number: "A",
      }),
    ]);

    expect(
      screen.getAllByText(/done 3 \/ planned 10/i).length,
    ).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/shortage on this lot/i)).not.toBeInTheDocument();
  });

  it("names a declared shortage on a lot before the document completes", () => {
    // A receiver recorded the shortage on the line, so the missing rest is a
    // fact to name even while the rest of the document is still being worked.
    renderCard([
      line({
        id: "l1",
        name: "Jars",
        quantity: "10",
        expected_quantity: "10",
        done_quantity: "3",
        batch_number: "A",
        discrepancy_code: "SHORTAGE",
      }),
    ]);

    expect(
      screen.getAllByText("Done 3 / planned 10 · shortage on this lot: 7"),
    ).toHaveLength(2);
  });

  it("prints done 0 for an untouched line while its neighbours have moved", () => {
    // On a part-done receipt an untouched line printed the planned number
    // alone - the same contradiction as the tooltip: the column said 3,
    // nothing said nothing arrived. Next to neighbours counting their
    // deliveries, the planned number reads as arrived.
    renderCard([
      line({
        id: "l1",
        line_number: 1,
        expected_quantity: "4",
        done_quantity: "3",
      }),
      line({
        id: "l2",
        line_number: 2,
        name: "Nuts M6",
        expected_quantity: "3",
        done_quantity: "0",
      }),
    ]);
    // Twice: the table and the card variant both print it.
    expect(
      screen.getAllByText(/done 0 \/ planned 3/i).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("prints done 0 on a completed receipt where nothing arrived", () => {
    // A completed document's zeros are a result, not the absence of one:
    // the run happened, and "3" alone read as three pieces received.
    renderCard(
      [
        line({
          id: "l1",
          line_number: 1,
          name: "Nuts M6",
          expected_quantity: "3",
          done_quantity: "0",
        }),
        line({
          id: "l2",
          line_number: 2,
          name: "Washers M8",
          expected_quantity: "2",
          done_quantity: "0",
        }),
      ],
      { status: "COMPLETED" },
    );
    expect(
      screen.getAllByText(/done 0 \/ planned 3/i).length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      screen.getAllByText(/done 0 \/ planned 2/i).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("prints the received number as the line's quantity when it exceeds the plan", () => {
    // A receipt without an order raised from 1 to 5 on the phone sheet: the
    // line printed the plan (1) and only the summary knew 5 entered stock.
    const { container } = renderCard(
      [line({ quantity: "1", expected_quantity: "1", done_quantity: "5" })],
      { status: "COMPLETED" },
    );
    const cell = container.querySelector("table tbody td.font-mono");
    expect(cell?.querySelector(".font-semibold")).toHaveTextContent(/^5$/);
    const card = container.querySelector("ul li .font-semibold");
    expect(card).toHaveTextContent(/^5$/);
    expect(screen.getAllByText(/done 5 \/ planned 1/i).length).toBe(2);
  });

  it("does not call a typed count planned once it was raised", () => {
    // The 1 was typed on the receive sheet to get a row; nobody planned it,
    // so "planned 1" beside the 5 that arrived has no author.
    const { container } = renderCard(
      [
        line({
          quantity: "1",
          expected_quantity: "1",
          done_quantity: "5",
          expected_is_count: true,
        }),
      ],
      { status: "COMPLETED" },
    );
    const card = container.querySelector("ul li .font-semibold");
    expect(card).toHaveTextContent(/^5$/);
    expect(screen.queryByText(/planned/i)).not.toBeInTheDocument();
  });

  it("compares wire quantities numerically, not lexicographically", () => {
    // The API ships quantities as decimal strings, and "3.000" < "10.000"
    // is false read as text — a line done 3 of 10 then printed its plan
    // alone, silently disagreeing with the list's 3/10.
    // The hand-written type says `number`, but the wire ships decimal
    // strings — the fixture carries the wire's shape, cast to fit the type
    // until the module's quantity types tell the truth.
    renderCard(
      [
        line({
          id: "l1",
          line_number: 1,
          name: "Nuts M6",
          expected_quantity: "10.000",
          done_quantity: "3.000",
        } as unknown as Partial<DocumentLine>),
      ],
      { status: "COMPLETED" },
    );
    // The sentence carries the wire's raw scale ("3.000"); the point is
    // that it appears at all and in both variants.
    expect(
      screen.getAllByText(/done 3(\.000)? \/ planned 10(\.000)?/i).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("gates the progress bar on wire quantities numerically, for every line", () => {
    // The bar's visibility gate was the one comparison this file's earlier
    // wire test did not cover: read as text, "3.000" < "10.000" is false
    // (the "3" outranks the "1"), so a line done 3 of 10 got no bar while
    // a line done 3 of 4 did — on the same document. Both bars now show.
    renderCard(
      [
        line({
          id: "l1",
          line_number: 1,
          name: "Nuts M6",
          quantity: "10.000",
          expected_quantity: "10.000",
          done_quantity: "3.000",
        } as unknown as Partial<DocumentLine>),
        line({
          id: "l2",
          line_number: 2,
          name: "Washers M8",
          quantity: "4.000",
          expected_quantity: "4.000",
          done_quantity: "3.000",
        } as unknown as Partial<DocumentLine>),
      ],
      { status: "CONFIRMED" },
    );
    // The desktop table draws one bar per part-done line; both of these
    // lines are part-done, so both get one.
    expect(screen.getAllByRole("meter")).toHaveLength(2);
    expect(screen.getAllByRole("meter")[0]).toHaveAttribute(
      "aria-valuemax",
      "10",
    );
  });

  it("stays quiet while nothing on the document has moved", () => {
    // With no delivery at all, a column of "done 0" under every number is
    // noise the status badge already covers.
    renderCard([
      line({ expected_quantity: "4", done_quantity: "0" }),
      line({
        id: "l2",
        line_number: 2,
        name: "Nuts M6",
        expected_quantity: "3",
        done_quantity: "0",
      }),
    ]);
    expect(screen.queryByText(/done 0/i)).not.toBeInTheDocument();
  });
});

describe("DocumentDetailLinesCard — heading level", () => {
  it("puts the section title one level under the page title", () => {
    renderCard([line({})]);
    expect(screen.getByRole("heading", { level: 2 })).toBeInTheDocument();
  });

  it("starts the title at the card's own gutter, not a second padding", () => {
    renderCard([line({})]);
    const heading = screen.getByRole("heading", { level: 2 });
    const card = heading.closest("div.rounded-xl");
    // The header already pads by px-4 sm:px-6; the card itself must not add
    // p-6 on top, or the title sat 24 px right of the other card titles.
    expect(card?.className).toContain("p-0");
    expect(card?.className).not.toContain("p-6");
  });
});

describe("DocumentDetailLinesCard — where the goods went", () => {
  it("names the shelf when a putaway rule sent the line elsewhere", () => {
    // The header says Floor 2, the rule sent the delivery to Floor 1, and
    // the document names that difference.
    renderCard(
      [
        line({
          executed_location_id: "l-floor1",
          executed_location_name: "Floor 1 - Row A",
        }),
      ],
      { target_location_id: "l-floor2" },
    );
    // Twice: the table for a desktop and the cards for a phone are both in
    // the document, and CSS picks between them.
    expect(screen.getAllByText(/Put away at Floor 1 - Row A/)).toHaveLength(2);
  });

  it("stays quiet when the goods landed where the document asked", () => {
    renderCard(
      [
        line({
          executed_location_id: "l-floor2",
          executed_location_name: "Floor 2 - Row A",
        }),
      ],
      { target_location_id: "l-floor2" },
    );
    expect(screen.queryByText(/Floor 2 - Row A/)).not.toBeInTheDocument();
  });

  it("stays quiet on a document nobody executed yet", () => {
    renderCard([line({})], { target_location_id: "l-floor2" });
    expect(screen.queryByText(/Put away at/)).not.toBeInTheDocument();
  });
});

describe("DocumentDetailLinesCard — planned putaway", () => {
  it("says where a matching rule will put the line, and by what match", () => {
    // The rule decides up front: before execution the line names the shelf
    // the rule chose, rather than reporting "landed elsewhere" after booking.
    renderCard([
      line({
        planned_location_id: "loc-1",
        planned_location_name: "Paint Shelf",
        planned_source: "rule",
        planned_rule_id: "r1",
        planned_rule_match_key: "category",
        planned_rule_match_name: "Paints",
      }),
    ]);
    // Both responsive variants render (jsdom keeps the hidden one alive),
    // so the sentence has to be found per variant.
    expect(
      screen.getAllByText(/→ Paint Shelf · rule: category Paints/i).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("says a line of a two-step warehouse lands in its receiving area", () => {
    renderCard([
      line({
        planned_location_id: "area-1",
        planned_location_name: "Receiving",
        planned_source: "receiving",
      }),
    ]);
    expect(
      screen.getAllByText(/→ Receiving · receiving area, put away later/)
        .length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("names an over-full shelf with its numbers", () => {
    // All the rule's shelves are full: the plan still names the first one,
    // but in amber with the arithmetic — the reader can hand the line to
    // another shelf instead of discovering the overflow after booking.
    renderCard([
      line({
        planned_location_id: "loc-1",
        planned_location_name: "Paint Shelf",
        planned_source: "rule",
        planned_rule_id: "r1",
        planned_over_capacity: true,
        planned_capacity_used: "190",
        planned_capacity_max: "200",
      }),
    ]);
    expect(
      screen.getAllByText(/Paint Shelf is full \(190\/200\)/).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("names a shelf other products share by its whole fill", () => {
    // Rice's own 20/40 looks roomy on a shelf plums already fill: the
    // sentence gives the sum of every product's share instead.
    renderCard([
      line({
        planned_location_id: "loc-1",
        planned_location_name: "Mixed Shelf",
        planned_source: "rule",
        planned_rule_id: "r1",
        planned_over_capacity: true,
        planned_capacity_used: "20",
        planned_capacity_max: "40",
        planned_shelf_fill: 110,
      }),
    ]);
    expect(
      screen.getAllByText(
        /Mixed Shelf is 110% full with every product on it counted/,
      ).length,
    ).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/20\/40/)).not.toBeInTheDocument();
  });

  it("says when a matched rule had to step aside for an archived target", () => {
    // The rule matched, but its shelf is gone from the lists: the line fell
    // back to the document's target, and the amber sentence says why —
    // otherwise the fallback would read as if no rule had ever fired.
    renderCard([
      line({
        planned_location_id: "loc-2",
        planned_location_name: "Receiving Dock",
        planned_source: "document",
        planned_rule_id: "r1",
        planned_rule_match_key: "category",
        planned_rule_match_name: "Paints",
        planned_rule_warning: "archived",
      }),
    ]);
    expect(
      screen.getAllByText(/A matching rule points at an archived location/)
        .length,
    ).toBeGreaterThanOrEqual(2);
    // And it says where the goods go instead, so the reader learns the one
    // thing they opened the line to find out, not only why the rule lost.
    expect(
      screen.getAllByText(/the line goes to Receiving Dock/).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("says when a module ruled out every location of the matched rule", () => {
    // A module's putaway criterion turned the rule's locations down for
    // these goods: the same fallback as an archived target, for a reason
    // the locations' own state does not show.
    renderCard([
      line({
        planned_location_id: "loc-2",
        planned_location_name: "Receiving Dock",
        planned_source: "document",
        planned_rule_id: "r1",
        planned_rule_match_key: "category",
        planned_rule_match_name: "Chilled",
        planned_rule_warning: "refused",
      }),
    ]);
    expect(
      screen.getAllByText(
        /A module ruled out every location of a matching rule \(Chilled\).*the line goes to Receiving Dock/,
      ).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("stays silent while the plan is the document's own target", () => {
    // The header already says where the document is going; a per-line repeat
    // of the same shelf is noise, not information.
    renderCard([
      line({
        planned_location_id: "loc-2",
        planned_location_name: "Receiving Dock",
        planned_source: "document",
      }),
    ]);
    expect(screen.queryByText(/→ Receiving Dock/i)).not.toBeInTheDocument();
  });

  it("stops speaking once the line has executed", () => {
    // After booking, the executed shelf and landedElsewhere own the story; a
    // plan computed past that point would be a second, older answer.
    renderCard([
      line({
        executed_location_id: "loc-1",
        planned_location_id: "loc-1",
        planned_location_name: "Paint Shelf",
        planned_source: "rule",
        planned_rule_id: "r1",
        planned_rule_match_key: "category",
        planned_rule_match_name: "Paints",
      }),
    ]);
    expect(screen.queryByText(/→ Paint Shelf/i)).not.toBeInTheDocument();
  });
});

describe("DocumentDetailLinesCard — line target picker", () => {
  beforeEach(() => {
    signInWith(["warehouse:read", "warehouse:write"]);
    serveLocations([
      { id: "wh", name: "Warehouse" },
      { id: "loc-a", name: "A-12", parent_id: "wh" },
      { id: "loc-b", name: "A-13", parent_id: "wh" },
    ]);
  });

  it("offers the line its own shelf, empty meaning the plan", async () => {
    const onLineTargetChange = vi.fn();
    renderCard(
      [line({ planned_location_id: "loc-a", planned_source: "rule" })],
      { type: "IN", status: "CONFIRMED" },
      { onLineTargetChange },
    );
    const pickers = screen.getAllByRole("combobox", {
      name: /line location/i,
    });
    // Both responsive variants carry the picker.
    expect(pickers.length).toBeGreaterThanOrEqual(2);
    // Unset, the control says where the live plan sends the goods.
    await waitFor(() =>
      expect(pickers[0]).toHaveTextContent(/^Automatic: A-12$/),
    );

    await userEvent.click(pickers[0]);
    await userEvent.click(await screen.findByRole("option", { name: /A-13/ }));
    expect(onLineTargetChange).toHaveBeenCalledWith("l1", "loc-b");
  });

  it("shows the chosen shelf and can give the say back to the plan", async () => {
    const onLineTargetChange = vi.fn();
    renderCard(
      [line({ target_location_id: "loc-b" })],
      { type: "IN", status: "CONFIRMED" },
      { onLineTargetChange },
    );
    const pickers = screen.getAllByRole("combobox", {
      name: /line location/i,
    });
    await waitFor(() => expect(pickers[0]).toHaveTextContent("A-13"));

    await userEvent.click(pickers[0]);
    await userEvent.click(
      await screen.findByRole("option", { name: /^Automatic/ }),
    );
    expect(onLineTargetChange).toHaveBeenCalledWith("l1", null);
  });

  it("leaves a reader the sentence about the shelf and no picker", () => {
    signInWith(["warehouse:read"]);

    renderCard(
      [
        line({
          target_location_id: "loc-b",
          planned_location_id: "loc-b",
          planned_location_name: "A-13",
          planned_source: "line",
        }),
      ],
      { type: "IN", status: "CONFIRMED" },
      { onLineTargetChange: vi.fn() },
    );

    expect(screen.getAllByText(/A-13/).length).toBeGreaterThanOrEqual(2);
    expect(
      screen.queryByRole("combobox", { name: /line location/i }),
    ).not.toBeInTheDocument();
  });

  it("stays out of a completed document", () => {
    renderCard(
      [line({})],
      { type: "IN", status: "COMPLETED" },
      { onLineTargetChange: vi.fn() },
    );
    expect(
      screen.queryByRole("combobox", { name: /line location/i }),
    ).not.toBeInTheDocument();
  });
});

describe("DocumentDetailLinesCard — the shelf a zone's line takes from", () => {
  it("names the shelf below the zone each line leaves from", () => {
    // A dispatch from a zone splits its lines over the shelves below; each
    // line has to say which one, or the picker reads only the zone.
    renderCard(
      [
        line({
          source_location_id: "bin-b2",
          source_location_name: "Bin B2",
        }),
      ],
      { type: "OUT", source_location_id: "zone" },
    );
    expect(
      screen.getAllByText("Taken from Bin B2").length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("does not call the shelf goods left from a shelf they were put away at", () => {
    // Completion records the pinned shelf as where the line's goods went,
    // so a correction lands there; for a dispatch that is where they left.
    renderCard(
      [
        line({
          source_location_id: "bin-b2",
          source_location_name: "Bin B2",
          executed_location_id: "bin-b2",
          executed_location_name: "Bin B2",
          done_quantity: "10",
        }),
      ],
      { type: "OUT", status: "COMPLETED", source_location_id: "zone" },
    );
    expect(screen.queryByText(/Put away at/)).not.toBeInTheDocument();
    expect(
      screen.getAllByText("Taken from Bin B2").length,
    ).toBeGreaterThanOrEqual(2);
  });
});

describe("DocumentDetailLinesCard — price and VAT columns", () => {
  beforeEach(() => {
    valueTracking = true;
  });

  it("shows the columns on a receipt whose lines carry a price", () => {
    renderCard([line({ unit_price: "10.00", line_gross: "12.30" })]);

    expect(screen.getByText("Unit price")).toBeInTheDocument();
    expect(screen.getByText("Gross value")).toBeInTheDocument();
  });

  it("calls the amount a short line prints the plan's", () => {
    // Until the document is posted its lines are worth what they plan, while
    // the quantity column prints what was picked: 75.60 beside 500 g read as
    // the value of the 500 g. The table and the phone's cards both say which
    // figure the amount is.
    renderCard(
      [
        line({
          expected_quantity: "800",
          done_quantity: "500",
          unit_price: "0.09",
          line_value: "72.00",
          line_tax: "3.60",
          line_gross: "75.60",
        }),
      ],
      { status: "CONFIRMED" },
    );

    expect(screen.getAllByText("Planned value")).toHaveLength(2);
  });

  it("stops calling the amount planned once the document is posted", () => {
    // Posting recomputes the value from what was done, so 500 g is worth
    // 45.00 and the label would name a figure this document has left behind.
    renderCard(
      [
        line({
          expected_quantity: "800",
          done_quantity: "500",
          unit_price: "0.09",
          line_value: "45.00",
          line_tax: "2.25",
          line_gross: "47.25",
        }),
      ],
      { status: "COMPLETED" },
    );

    expect(screen.queryByText("Planned value")).not.toBeInTheDocument();
  });

  it("leaves a line that matched its plan unlabelled", () => {
    // The planned amount of a full line is the value of the quantity beside
    // it; calling it planned would raise a doubt that is not there.
    renderCard([
      line({ done_quantity: "10", unit_price: "10.00", line_gross: "12.30" }),
    ]);

    expect(screen.queryByText("Planned value")).not.toBeInTheDocument();
  });

  it("shows nothing of price or VAT on a transfer, whatever it holds", () => {
    // A move between shelves asks for no price, so nothing here quotes one
    // — the stored figures stay in the register, untouched.
    renderCard([line({ unit_price: "10.00", line_gross: "12.30" })], {
      type: "INT",
      number: "INT/2026/004",
      source_location_id: "loc-1",
      target_location_id: "loc-2",
    });

    expect(screen.queryByText("Unit price")).not.toBeInTheDocument();
    expect(screen.queryByText("Gross value")).not.toBeInTheDocument();
    expect(screen.queryByText(/10\.00/)).not.toBeInTheDocument();
  });

  it("shows nothing of price or VAT while value is not tracked", () => {
    valueTracking = false;

    renderCard([line({ unit_price: "10.00", line_gross: "12.30" })]);

    expect(screen.queryByText("Unit price")).not.toBeInTheDocument();
    expect(screen.queryByText(/10\.00/)).not.toBeInTheDocument();
  });

  it("shows a gram line's rate as the price of a kilogram", async () => {
    await withLanguage("pl", async () => {
      renderCard(
        [
          line({
            unit_price: "0.0789",
            uom_id: "1",
            uom: {
              id: "1",
              symbol: "g",
              name: "Gram",
              rounding: "0.001",
            },
          }),
        ],
        { type: "IN", status: "CONFIRMED", currency: "PLN" },
      );

      expect((await screen.findAllByText(/78,90\s*zł/)).length).toBeGreaterThan(
        0,
      );
      expect(screen.getAllByText(/\/\s*kg/).length).toBeGreaterThan(0);
    });
  });

  it("shows the exact gram and millilitre rates a document saved", async () => {
    await withLanguage("pl", async () => {
      renderCard(
        [
          line({
            id: "l1",
            line_number: 1,
            unit_price: "0.125",
            uom_id: "1",
            uom: { id: "1", symbol: "g", name: "Gram", rounding: "0.001" },
          }),
          line({
            id: "l2",
            line_number: 2,
            name: "Rose Water",
            unit_price: "0.01998",
            uom_id: "3",
            uom: {
              id: "3",
              symbol: "ml",
              name: "Millilitre",
              rounding: "0.001",
            },
          }),
        ],
        { type: "IN", status: "CONFIRMED", currency: "PLN" },
      );

      // 0,125 a gram reads as 125,00 a kilogram; 0,01998 a millilitre as
      // 19,98 a litre, in the reader's number format.
      expect(
        (await screen.findAllByText(/125,00\s*zł/)).length,
      ).toBeGreaterThan(0);
      expect(screen.getAllByText(/\/\s*kg/).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/19,98\s*zł/).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/\/\s*l/).length).toBeGreaterThan(0);
    });
  });
});

describe("DocumentDetailLinesCard — what another module says about a line", () => {
  it("offers every line to the module, in the table and in the phone's cards", () => {
    function Certificate({
      data,
    }: {
      data: SlotDataMap["document_detail_line_extra"];
    }) {
      return (
        <p>
          Certificate for {data.line.name} #{data.line.lineNumber} of{" "}
          {data.documentId} ({data.documentStatus}):{" "}
          {String(data.line.metaData.slot_probe?.number ?? "none")}
        </p>
      );
    }
    moduleRegistry.register({
      name: "slot-probe",
      routes: [],
      slots: [
        {
          slot: "document_detail_line_extra",
          component: slotComponent(Certificate),
        },
      ],
    });
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: ["warehouse", "slot-probe"],
      isModuleEnabled: () => true,
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    } as unknown as ReturnType<typeof modulesCtx.useModules>);

    renderCard([
      line({
        id: "l1",
        name: "Bolts M8",
        line_number: 1,
        meta_data: { slot_probe: { number: "C-1" } },
      }),
      line({ id: "l2", name: "Nuts M8", line_number: 2 }),
    ]);

    // Once in the table and once in the card, for each of the two lines.
    expect(
      screen.getAllByText("Certificate for Bolts M8 #1 of d1 (CONFIRMED): C-1"),
    ).toHaveLength(2);
    expect(
      screen.getAllByText("Certificate for Nuts M8 #2 of d1 (CONFIRMED): none"),
    ).toHaveLength(2);
  });
  it("lets the module fill its field on a line of the saved document", async () => {
    const put = vi.spyOn(api, "put").mockResolvedValue({ data: {} });
    function CertificateButton({
      data,
    }: {
      data: SlotDataMap["document_detail_line_extra"];
    }) {
      return (
        <button
          type="button"
          onClick={() =>
            void data.saveMetaData("slot_probe", { number: "C-9" })
          }
        >
          Save certificate for {data.line.name}
        </button>
      );
    }
    moduleRegistry.register({
      name: "slot-probe",
      routes: [],
      slots: [
        {
          slot: "document_detail_line_extra",
          component: slotComponent(CertificateButton),
        },
      ],
    });
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: ["warehouse", "slot-probe"],
      isModuleEnabled: () => true,
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    } as unknown as ReturnType<typeof modulesCtx.useModules>);
    renderCard([line({ id: "l1", name: "Bolts M8", line_number: 1 })]);

    await userEvent.click(
      screen.getAllByRole("button", {
        name: "Save certificate for Bolts M8",
      })[0],
    );

    expect(put).toHaveBeenCalledWith(
      "/warehouse/documents/d1/lines/l1/meta-data/slot_probe",
      { number: "C-9" },
    );
    put.mockRestore();
  });
});

describe("DocumentDetailLinesCard — an adjustment's lines", () => {
  beforeEach(() => {
    serveLocations([{ id: "cold", name: "Cold room" }]);
  });

  it("tells each line's shelf and expiry date apart", async () => {
    renderCard(
      [
        line({
          target_location_id: "cold",
          expiry_date: "2026-12-12",
          quantity: "-1",
          expected_quantity: "-1",
        }),
      ],
      { type: "ADJUSTMENT", status: "COMPLETED" },
    );

    // Once in the table and once in the card.
    expect(await screen.findAllByText("Location: Cold room")).toHaveLength(2);
    expect(
      screen.getAllByText(new RegExp(formatDate("2026-12-12"))),
    ).toHaveLength(2);
    expect(screen.queryByText(/2026-12-12/)).not.toBeInTheDocument();
  });

  it("names the reason picked at the count, from the stock take module", async () => {
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: ["warehouse", "stock_takes"],
      isModuleEnabled: () => true,
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    });

    renderCard(
      [
        line({
          meta_data: {
            stock_takes: { discrepancy_reason_code: "DAMAGE" },
          },
        }),
      ],
      { type: "ADJUSTMENT", status: "COMPLETED" },
    );

    expect(
      await screen.findAllByText("Reason for the difference: Damaged"),
    ).toHaveLength(2);
  });
});

describe("DocumentDetailLinesCard — a cancelled document", () => {
  it("calls none of its lines done", () => {
    renderCard(
      [
        line({
          quantity: "7",
          expected_quantity: "7",
          done_quantity: "7",
          line_status: "DONE",
        }),
      ],
      { status: "CANCELLED" },
    );

    expect(screen.queryByText("Done")).not.toBeInTheDocument();
    expect(screen.queryByText("Status")).not.toBeInTheDocument();
  });
});

describe("DocumentDetailLinesCard — the code to scan", () => {
  it("prints the product's code under its name in the table and on the card", () => {
    renderCard([
      line({ barcode: "5900000000008", product_code: "5901234123457" }),
    ]);

    expect(screen.getAllByText("5901234123457")).toHaveLength(2);
    expect(screen.queryByText("5900000000008")).not.toBeInTheDocument();
  });
});

describe("a receipt an assistant prepared", () => {
  const note = tFor("warehouse")("preparedReceipt.noProduct");
  const lines = [
    documentLine({ id: "l1", name: "Milk", product_template_id: "p1" }),
    documentLine({ id: "l2", name: "Oat drink", product_template_id: null }),
  ];

  it("marks the line it found no product for, in the table and on the card", () => {
    render(
      <DocumentDetailLinesCard
        document={warehouseDocument({ created_by_assistant: true, lines })}
        formatQuantity={String}
      />,
    );
    const marks = screen.getAllByText(note);
    expect(marks).toHaveLength(2);
    for (const mark of marks) {
      expect(mark.closest("tr, li")).toHaveTextContent("Oat drink");
    }
  });

  it("marks nothing on a draft a person typed", () => {
    render(
      <DocumentDetailLinesCard
        document={warehouseDocument({ lines })}
        formatQuantity={String}
      />,
    );
    expect(screen.queryByText(note)).toBeNull();
  });
});

describe("DocumentDetailLinesCard — a line's card on a phone", () => {
  it("says which figure is the net price and which the gross value", () => {
    renderCard([line({ unit_price: "12.50", line_gross: "922.50" })]);

    const card = screen.getByRole("listitem");
    expect(card).toHaveTextContent(/Net price .*12\.50/);
    expect(card).toHaveTextContent(/Gross value .*922\.50/);
  });

  it("labels the place the line goes to", () => {
    signInWith(["warehouse:read", "warehouse:write"]);
    renderCard(
      [line({})],
      { status: "DRAFT" },
      { onLineTargetChange: vi.fn() },
    );

    expect(
      within(screen.getByRole("listitem")).getByText("Line location", {
        selector: "label",
      }),
    ).toBeInTheDocument();
  });
});
