import { describe, expect, it } from "vitest";
import { render, screen, within } from "@/test/utils";
import { DocumentExecutionSection } from "./DocumentExecutionSection";
import { mockPhoneViewport } from "@/test/viewport";
import type {
  DocumentLine,
  WarehouseDocument,
} from "@/modules/warehouse/types";
import { documentLine, warehouseDocument } from "@/test/factories/documents";

function line(overrides: Partial<DocumentLine> = {}): DocumentLine {
  return documentLine({
    id: "line-1",
    document_id: "doc-1",
    item_id: null,
    product_template_id: null,
    name: "Makaron bez karty",
    brand: null,
    barcode: null,
    quantity: "5",
    expected_quantity: "5",
    done_quantity: "0",
    uom_id: null,
    uom: null,
    batch_number: null,
    expiry_date: null,
    notes: null,
    line_number: 1,
    ...overrides,
  });
}

function document_(
  lines: DocumentLine[],
  status: WarehouseDocument["status"] = "CONFIRMED",
  overrides: Partial<WarehouseDocument> = {},
): WarehouseDocument {
  return warehouseDocument({
    id: "doc-1",
    organization_id: "org-1",
    type: "IN",
    number: "IN/2026/005",
    status,
    partner_id: null,
    source_location_id: null,
    target_location_id: "loc-1",
    scheduled_date: null,
    notes: null,
    external_reference: null,
    lines,
    created_by: "user-1",
    confirmed_by: "user-1",
    created_at: "2026-09-20T10:00:00Z",
    updated_at: "2026-09-20T10:00:00Z",
    confirmed_at: "2026-09-20T10:00:00Z",
    completed_at: status === "COMPLETED" ? "2026-09-20T12:00:00Z" : null,
    ...overrides,
  });
}

function correction_(
  lines: DocumentLine[],
  correctsDocumentType: string,
  status: WarehouseDocument["status"] = "CONFIRMED",
): WarehouseDocument {
  return document_(lines, status, {
    type: "CORRECTION",
    corrects_document_id: "original-1",
    corrects_document_type: correctsDocumentType,
  });
}

/** The figure a snapshot tile prints, found by the label it carries. */
function snapshotValue(label: string): string {
  const tile = within(screen.getByTestId("document-operational-snapshot"))
    .getByText(label)
    .closest("div.rounded-xl");
  return tile?.lastElementChild?.textContent ?? "";
}

describe("DocumentExecutionSection on a phone", () => {
  function figure(label: string): Element | null {
    return within(
      screen.getByTestId("document-operational-snapshot"),
    ).getByText(label).nextElementSibling;
  }

  it("shows the line states in the shared strip, exceptions warning above zero", () => {
    mockPhoneViewport();
    const { rerender } = render(
      <DocumentExecutionSection
        document={document_([line()])}
        isCorrection={false}
      />,
    );
    expect(figure("Pending")).toHaveTextContent("1");
    expect(figure("Exception")).toHaveTextContent("0");
    expect(figure("Exception")).not.toHaveClass("text-on-warning");

    rerender(
      <DocumentExecutionSection
        document={document_([line({ line_status: "EXCEPTION" })])}
        isCorrection={false}
      />,
    );
    expect(figure("Exception")).toHaveTextContent("1");
    expect(figure("Exception")).toHaveClass("text-on-warning");
  });
});

describe("DocumentExecutionSection — the summary names what it counted", () => {
  it("counts the quantities without claiming they are pieces", () => {
    // The second pair sums quantities across lines, and those lines need not
    // share a unit — a hand-typed line carries none at all. "Sztuki 0/5"
    // named pieces the document had never been told to count, and the same
    // word appeared for a document measured in kilograms.
    render(
      <DocumentExecutionSection
        document={document_([line()])}
        isCorrection={false}
      />,
    );

    expect(
      screen.getByText("Lines handled 0/1 · quantity 0/5"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Units 0\/5/)).toBeNull();
  });

  it("keeps the unit with the quantity it names", () => {
    // "quantity 4/4" beside a line reading "3/5 pcs." left the reader to
    // guess what the number measured; the unit travels with it.
    render(
      <DocumentExecutionSection
        document={document_([
          line({
            expected_quantity: "5",
            quantity: "5",
            done_quantity: "3",
            uom: { id: "u1", symbol: "pcs", name: "pieces", rounding: "1" },
          }),
        ])}
        isCorrection={false}
      />,
    );

    expect(
      screen.getByText("Lines handled 0/1 · quantity 3/5 pcs."),
    ).toBeInTheDocument();
  });

  it("counts a raised typed count as received, not as 6 of 5", () => {
    // One line planned at 4 and received in full, one typed as 1 and raised
    // to 2: the second line planned nothing beyond what came in.
    render(
      <DocumentExecutionSection
        document={document_(
          [
            line({ expected_quantity: "4", done_quantity: "4" }),
            line({
              id: "line-2",
              expected_quantity: "1",
              done_quantity: "2",
              expected_is_count: true,
            }),
          ],
          "COMPLETED",
        )}
        isCorrection={false}
      />,
    );

    expect(
      screen.getByText("Lines handled 2/2 · quantity 6/6"),
    ).toBeInTheDocument();
  });

  it("stops asking a booked document to be closed", () => {
    // A COMPLETED document's remaining actions are "Download PDF" and
    // "Duplicate" — there is nothing left to click, yet the section kept
    // announcing every line "ready to close", because its execution phase
    // covered COMPLETED as well as CONFIRMED. The reader went looking for
    // a close button the screen did not carry, and since the same
    // sentence is the real instruction on a confirmed document, it
    // stopped signalling anything at all.
    render(
      <DocumentExecutionSection
        document={document_([line({ done_quantity: "5" })], "COMPLETED")}
        isCorrection={false}
      />,
    );

    expect(screen.queryByText(/ready to close/i)).not.toBeInTheDocument();
  });

  it("still names the closing step on a confirmed document", () => {
    render(
      <DocumentExecutionSection
        document={document_([line({ done_quantity: "5" })], "CONFIRMED")}
        isCorrection={false}
      />,
    );

    expect(screen.getByText(/ready to close/i)).toBeInTheDocument();
  });

  it("shows the quantity per unit instead of one cross-unit sum", () => {
    // 20 pcs + 12.5 kg + 30 pack read "Quantity 56.5/62.5" — with a bar whose
    // denominator was the same invented number. The summary keeps one
    // figure per unit and drops a bar that has no common measure.
    const { container } = render(
      <DocumentExecutionSection
        document={document_([
          line({
            id: "l1",
            expected_quantity: "20",
            quantity: "20",
            done_quantity: "18",
            uom: { id: "u1", symbol: "pcs", name: "pieces", rounding: "1" },
          }),
          line({
            id: "l2",
            expected_quantity: "12.5",
            quantity: "12.5",
            done_quantity: "12.5",
            uom: { id: "u2", symbol: "kg", name: "kilograms", rounding: "1" },
          }),
          line({
            id: "l3",
            expected_quantity: "30",
            quantity: "30",
            done_quantity: "26",
            uom: { id: "u3", symbol: "pack", name: "packs", rounding: "1" },
          }),
        ])}
        isCorrection={false}
      />,
    );

    expect(screen.queryByText(/56\.5\/62\.5/)).toBeNull();
    expect(
      screen.getByText(
        "Lines handled 1/3 · quantity 18/20 pcs. · 12.5/12.5 kg · 26/30 pack",
      ),
    ).toBeInTheDocument();
    expect(container.querySelector(".bg-accent-600")).toBeNull();
  });

  it("keeps the snapshot of a draft per unit as well", () => {
    const { container } = render(
      <DocumentExecutionSection
        document={document_(
          [
            line({
              id: "l1",
              expected_quantity: "20",
              quantity: "20",
              uom: { id: "u1", symbol: "pcs", name: "pieces", rounding: "1" },
            }),
            line({
              id: "l2",
              expected_quantity: "12.5",
              quantity: "12.5",
              uom: { id: "u2", symbol: "kg", name: "kilograms", rounding: "1" },
            }),
            line({
              id: "l3",
              expected_quantity: "30",
              quantity: "30",
              uom: { id: "u3", symbol: "pack", name: "packs", rounding: "1" },
            }),
          ],
          "DRAFT",
        )}
        isCorrection={false}
      />,
    );

    expect(screen.queryByText("62.5")).toBeNull();
    expect(screen.getByText("20 pcs. · 12.5 kg · 30 pack")).toBeInTheDocument();
    expect(
      screen.getByText("Done: 0/20 pcs. · 0/12.5 kg · 0/30 pack"),
    ).toBeInTheDocument();
    expect(container.querySelector(".bg-accent-600")).toBeNull();
  });
});

describe("DocumentExecutionSection — a unit that mixes products says how many", () => {
  const pcs = { id: "u-pcs", symbol: "pcs", name: "pieces", rounding: "1" };
  const kg = { id: "u-kg", symbol: "kg", name: "kilograms", rounding: "1" };

  it("totals Jogurt and Ser with the number of products beside the sum", () => {
    // Two products counted in pieces share no measure of their own, so their
    // total says it adds up two products; each product's own quantity stays
    // on the line list.
    const { container } = render(
      <DocumentExecutionSection
        document={document_([
          line({
            id: "l1",
            item_id: "item-jogurt",
            name: "Jogurt",
            expected_quantity: "2",
            quantity: "2",
            done_quantity: "2",
            uom: pcs,
          }),
          line({
            id: "l2",
            item_id: "item-ser",
            name: "Ser",
            expected_quantity: "8",
            quantity: "8",
            done_quantity: "4",
            uom: pcs,
          }),
        ])}
        isCorrection={false}
      />,
    );

    expect(
      screen.getByText("Lines handled 1/2 · quantity 6/10 pcs. (2 products)"),
    ).toBeInTheDocument();
    // A bar over a sum of two products measures nothing either.
    expect(container.querySelector(".bg-accent-600")).toBeNull();
  });

  it("keeps one product's own lines summed across its batches", () => {
    // Two batches of one product are still that product's ten pieces.
    render(
      <DocumentExecutionSection
        document={document_([
          line({
            id: "l1",
            item_id: "item-milk",
            name: "Milk",
            batch_number: "A",
            expected_quantity: "4",
            quantity: "4",
            done_quantity: "4",
            uom: pcs,
          }),
          line({
            id: "l2",
            item_id: "item-milk",
            name: "Milk",
            batch_number: "B",
            expected_quantity: "6",
            quantity: "6",
            done_quantity: "4",
            uom: pcs,
          }),
        ])}
        isCorrection={false}
      />,
    );

    expect(
      screen.getByText("Lines handled 1/2 · quantity 8/10 pcs."),
    ).toBeInTheDocument();
  });

  it("keeps the pair of a unit that still holds one product", () => {
    // A unit mixing products says how many; the kilogram unit beside it is
    // one product's own measure and names it.
    render(
      <DocumentExecutionSection
        document={document_([
          line({
            id: "l1",
            item_id: "item-jogurt",
            name: "Jogurt",
            expected_quantity: "2",
            quantity: "2",
            done_quantity: "2",
            uom: pcs,
          }),
          line({
            id: "l2",
            item_id: "item-ser",
            name: "Ser",
            expected_quantity: "8",
            quantity: "8",
            done_quantity: "4",
            uom: pcs,
          }),
          line({
            id: "l3",
            item_id: "item-flour",
            name: "Flour",
            expected_quantity: "5",
            quantity: "5",
            done_quantity: "5",
            uom: kg,
          }),
        ])}
        isCorrection={false}
      />,
    );

    expect(
      screen.getByText(
        "Lines handled 2/3 · quantity 6/10 pcs. (2 products) · 5/5 kg (Flour)",
      ),
    ).toBeInTheDocument();
  });

  it("drops a draft's planned quantity when a unit mixes products", () => {
    // The snapshot's Plan tile states one figure for the whole document; a
    // sum over Jogurt and Ser is not the document's plan.
    render(
      <DocumentExecutionSection
        document={document_(
          [
            line({
              id: "l1",
              item_id: "item-jogurt",
              name: "Jogurt",
              expected_quantity: "2",
              quantity: "2",
              uom: pcs,
            }),
            line({
              id: "l2",
              item_id: "item-ser",
              name: "Ser",
              expected_quantity: "8",
              quantity: "8",
              uom: pcs,
            }),
          ],
          "DRAFT",
        )}
        isCorrection={false}
      />,
    );

    const snapshot = within(
      screen.getByTestId("document-operational-snapshot"),
    );
    expect(snapshot.getByText("Line items")).toBeInTheDocument();
    expect(snapshot.getByText("2")).toBeInTheDocument();
    expect(snapshot.queryByText("Planned qty")).toBeNull();
    // The sentence beside the tiles still totals the unit, with its product
    // count, so the pieces are not missing from the document.
    expect(
      screen.getByText("Done: 0/10 pcs. (2 products)"),
    ).toBeInTheDocument();
  });

  it("keeps a correction's added and removed totals out of the tiles when a unit mixes products", () => {
    const correction = render(
      <DocumentExecutionSection
        document={correction_(
          [
            line({
              id: "l1",
              item_id: "item-jogurt",
              name: "Jogurt",
              expected_quantity: "3",
              quantity: "3",
              done_quantity: "3",
              uom: pcs,
            }),
            line({
              id: "l2",
              item_id: "item-ser",
              name: "Ser",
              expected_quantity: "4",
              quantity: "4",
              done_quantity: "4",
              uom: pcs,
            }),
          ],
          "IN",
        )}
        isCorrection
      />,
    );

    const snapshot = within(
      screen.getByTestId("document-operational-snapshot"),
    );
    expect(snapshot.queryByText("Added")).toBeNull();
    expect(snapshot.queryByText("Removed")).toBeNull();
    // The sentence beside the tiles keeps both totals. A correction's figure
    // says what changed, not how many products a unit's progress adds up, so
    // it carries no product-count label; that label belongs beside a unit's
    // total in the progress summary.
    expect(
      screen.getByText("Correction: +7 pcs. / −0 pcs."),
    ).toBeInTheDocument();
    // A correction has no done lines: a negative delta satisfies "done"
    // backwards, so the card prints no line-status sentence at all.
    expect(screen.queryByText(/Lines/)).toBeNull();

    correction.unmount();

    // A receipt still names its finished positions: there a line's status is
    // the work somebody did, and its pieces are totalled beside them.
    render(
      <DocumentExecutionSection
        document={document_([
          line({
            id: "l1",
            item_id: "item-jogurt",
            name: "Jogurt",
            expected_quantity: "3",
            quantity: "3",
            done_quantity: "3",
            uom: pcs,
          }),
          line({
            id: "l2",
            item_id: "item-ser",
            name: "Ser",
            expected_quantity: "4",
            quantity: "4",
            done_quantity: "4",
            uom: pcs,
          }),
        ])}
        isCorrection={false}
      />,
    );
    expect(
      screen.getByText("Lines handled 2/2 · quantity 7/7 pcs. (2 products)"),
    ).toBeInTheDocument();
  });

  it("labels a correction's added and removed figures without the unit's product count", () => {
    // A correction changing −1 Jogurt and +2 Serek in the same unit read
    // "Korekta: +2 szt. (2 produkty) / −1 szt. (2 produkty)": each figure is
    // one product's change, while the product count belongs beside a unit's
    // total progress. The sentence keeps the unit and drops the wrong count.
    render(
      <DocumentExecutionSection
        document={correction_(
          [
            line({
              id: "l1",
              item_id: "item-jogurt",
              name: "Jogurt",
              expected_quantity: "-1",
              quantity: "-1",
              done_quantity: "0",
              uom: pcs,
            }),
            line({
              id: "l2",
              item_id: "item-ser",
              name: "Ser",
              expected_quantity: "2",
              quantity: "2",
              done_quantity: "0",
              uom: pcs,
            }),
          ],
          "IN",
        )}
        isCorrection
      />,
    );

    expect(
      screen.getByText("Correction: +2 pcs. / −1 pcs."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/2 products/)).toBeNull();
  });

  it("counts no done lines on a draft correction with negative deltas", () => {
    // A correction of a completed receipt by −1 and −2 read "Lines 2/2 done"
    // before anything was applied: a negative delta satisfies "done 0 >=
    // expected". A correction has no done lines, so the card says nothing
    // about them and keeps only its line tile.
    render(
      <DocumentExecutionSection
        document={correction_(
          [
            line({
              id: "l1",
              item_id: "item-jogurt",
              name: "Jogurt",
              expected_quantity: "-1",
              quantity: "-1",
              done_quantity: "0",
              uom: pcs,
            }),
            line({
              id: "l2",
              item_id: "item-ser",
              name: "Ser",
              expected_quantity: "-2",
              quantity: "-2",
              done_quantity: "0",
              uom: pcs,
            }),
          ],
          "IN",
          "DRAFT",
        )}
        isCorrection
      />,
    );

    expect(screen.queryByText(/Lines/)).toBeNull();
    const snapshot = within(
      screen.getByTestId("document-operational-snapshot"),
    );
    expect(snapshot.getByText("Line items")).toBeInTheDocument();
    expect(snapshot.getByText("2")).toBeInTheDocument();
  });
});

describe("DocumentExecutionSection — corrected receipts", () => {
  it("counts what the line stands at now and marks it corrected", () => {
    render(
      <DocumentExecutionSection
        document={document_(
          [
            line({
              expected_quantity: "50",
              quantity: "50",
              done_quantity: "50",
              correction_delta: "-45",
              corrected_quantity: "5",
              uom: { id: "u1", symbol: "pcs", name: "pieces", rounding: "1" },
            }),
          ],
          "COMPLETED",
        )}
        isCorrection={false}
      />,
    );

    expect(
      screen.getByText(
        /^Lines (?:1\/1 done|handled 1\/1) · quantity 5\/50 pcs\.$/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Corrected")).toBeInTheDocument();
    expect(screen.getByText("Change: -45 pcs.")).toBeInTheDocument();
    expect(screen.queryByText(/Done: 1/)).not.toBeInTheDocument();
  });
});

describe("DocumentExecutionSection — a correction reads the direction stock moved", () => {
  it("shows a scrap correction's minus delta as goods added", () => {
    // A scrap takes goods off the shelf, so a correction of one turns its
    // delta round: the executor applies delta × correction_sign(SCRAP), and
    // −1 puts a unit back. The summary read the delta's own sign and said
    // "Removed 1" over a shelf that had just received one.
    render(
      <DocumentExecutionSection
        document={correction_(
          [line({ quantity: "-1", expected_quantity: "-1" })],
          "SCRAP",
        )}
        isCorrection
      />,
    );

    expect(screen.getByText("Correction: +1 / −0")).toBeInTheDocument();
    expect(snapshotValue("Added")).toBe("1");
    expect(snapshotValue("Removed")).toBe("0");
  });

  it("shows a scrap correction's plus delta as goods removed", () => {
    render(
      <DocumentExecutionSection
        document={correction_(
          [line({ quantity: "1", expected_quantity: "1" })],
          "SCRAP",
        )}
        isCorrection
      />,
    );

    expect(screen.getByText("Correction: +0 / −1")).toBeInTheDocument();
    expect(snapshotValue("Added")).toBe("0");
    expect(snapshotValue("Removed")).toBe("1");
  });

  it("keeps a receipt correction's minus delta as goods removed", () => {
    // A receipt brings goods in, so its correction needs no turning round:
    // the delta is already the direction stock moves.
    render(
      <DocumentExecutionSection
        document={correction_(
          [line({ quantity: "-2", expected_quantity: "-2" })],
          "IN",
        )}
        isCorrection
      />,
    );

    expect(screen.getByText("Correction: +0 / −2")).toBeInTheDocument();
    expect(snapshotValue("Added")).toBe("0");
    expect(snapshotValue("Removed")).toBe("2");
  });
});

describe("DocumentExecutionSection — lines closed with a discrepancy are handled", () => {
  it("counts short and damaged lines as handled and names the exceptions beside them", () => {
    const pcs = { id: "u-pcs", symbol: "pcs", name: "pieces", rounding: "1" };
    const kg = {
      id: "u-kg",
      symbol: "kg",
      name: "kilograms",
      rounding: "0.001",
    };
    render(
      <DocumentExecutionSection
        document={document_(
          [
            line({
              id: "l1",
              item_id: "item-milk",
              name: "UHT Milk 3.2%",
              expected_quantity: "12",
              quantity: "12",
              done_quantity: "9",
              discrepancy_code: "SHORTAGE",
              line_status: "EXCEPTION",
              uom: pcs,
            }),
            line({
              id: "l2",
              item_id: "item-coffee",
              name: "Ground Coffee",
              expected_quantity: "20",
              quantity: "20",
              done_quantity: "20",
              discrepancy_code: "DAMAGE",
              line_status: "EXCEPTION",
              held_quantity: "2",
              uom: pcs,
            }),
            line({
              id: "l3",
              item_id: "item-strawberries",
              name: "Strawberries",
              expected_quantity: "5.5",
              quantity: "5.5",
              done_quantity: "5.5",
              line_status: "DONE",
              uom: kg,
            }),
          ],
          "COMPLETED",
        )}
        isCorrection={false}
      />,
    );

    expect(
      screen.getByText(
        "Lines handled 3/3 · Exceptions: 2 · quantity 29/32 pcs. (2 products) · 5.5/5.5 kg (Strawberries)",
      ),
    ).toBeInTheDocument();
    // The tiles keep the status categories, which still add up to the lines.
    expect(snapshotValue("Exception")).toBe("2");
    expect(snapshotValue("Done")).toBe("1");
  });
});

describe("DocumentExecutionSection — the snapshot grid fills its card", () => {
  it("uses three columns for a correction's three tiles", () => {
    render(
      <DocumentExecutionSection
        document={correction_(
          [line({ quantity: "-1", expected_quantity: "-1" })],
          "IN",
        )}
        isCorrection
      />,
    );

    const grid = screen.getByTestId("document-operational-snapshot");
    // A four-column grid left the fourth column empty, so the last tile
    // stopped short of the card's right content edge.
    expect(grid).toHaveClass("sm:grid-cols-3");
    expect(grid).not.toHaveClass("sm:grid-cols-4");
  });

  it("keeps four columns for the four execution tiles", () => {
    render(
      <DocumentExecutionSection
        document={document_([line()], "CONFIRMED")}
        isCorrection={false}
      />,
    );

    const grid = screen.getByTestId("document-operational-snapshot");
    expect(grid).toHaveClass("sm:grid-cols-4");
  });
});

describe("DocumentExecutionSection — the card gutter", () => {
  it("pads the card like the other cards under the document's lines", () => {
    render(
      <DocumentExecutionSection
        document={document_([line()])}
        isCorrection={false}
      />,
    );

    const summary = screen.getByText("Lines handled 0/1 · quantity 0/5");
    const card = summary.closest("div.rounded-xl");
    expect(card?.className).toContain("p-4");
    expect(card?.className).toContain("sm:p-6");
  });
});

describe("DocumentExecutionSection — a cancelled document", () => {
  it("states its plan and no progress against it", () => {
    render(
      <DocumentExecutionSection
        document={document_([line({ done_quantity: "5" })], "CANCELLED")}
        isCorrection={false}
      />,
    );

    expect(snapshotValue("Planned qty")).toBe("5");
    expect(screen.queryByText(/Done 5/)).not.toBeInTheDocument();
  });
});
