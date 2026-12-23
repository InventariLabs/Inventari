/**
 * A line whose unit does not convert to its product's stock unit is marked
 * for correction under the line, in the sentence the server wrote.
 */
import { render, screen } from "@/test/utils";
import { describe, expect, it } from "vitest";
import { PlannedPutawayLine } from "./PlannedPutawayLine";
import type { DocumentLine } from "@/modules/warehouse/types";
import { warehouseDocument } from "@/test/factories/documents";

function line(over: Partial<DocumentLine>): DocumentLine {
  return {
    executed_location_id: null,
    planned_location_id: null,
    planned_source: null,
    unit_conversion_error: null,
    ...over,
  } as DocumentLine;
}

const receipt = (lines: DocumentLine[] = []) =>
  warehouseDocument({ status: "CONFIRMED", lines });

describe("PlannedPutawayLine", () => {
  it("shows the unit refusal instead of a plan", () => {
    render(
      <PlannedPutawayLine
        document={receipt()}
        line={line({
          unit_conversion_error:
            "Quantity in box cannot be converted to the stock unit pcs",
        })}
      />,
    );
    expect(
      screen.getByText(/Quantity in box cannot be converted/),
    ).toBeInTheDocument();
  });

  it("shows nothing for a line with no plan and no refusal", () => {
    const { container } = render(
      <PlannedPutawayLine document={receipt()} line={line({})} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  const toTarget = line({
    planned_location_id: "b",
    planned_location_name: "Rack B",
    planned_source: "document",
  });
  const byRule = line({
    planned_location_id: "a",
    planned_location_name: "Rack A",
    planned_source: "rule",
  });

  it("names the document's shelf on its line when the header names two", () => {
    render(
      <PlannedPutawayLine
        document={receipt([toTarget, byRule])}
        line={toTarget}
      />,
    );
    expect(
      screen.getByText("→ Rack B · the document's destination"),
    ).toBeInTheDocument();
  });

  it.each([
    ["the document's shelf", toTarget],
    ["a rule's shelf", byRule],
  ])(
    "does not send a line a finished receipt brought nothing on to %s",
    (_case, empty) => {
      const landed = (id: string) =>
        line({
          executed_location_id: id,
          executed_location_name: `Rack ${id}`,
        });
      const { container } = render(
        <PlannedPutawayLine
          document={warehouseDocument({
            status: "COMPLETED",
            lines: [landed("c"), landed("d"), empty],
          })}
          line={empty}
        />,
      );
      expect(container).toBeEmptyDOMElement();
    },
  );

  it("does not repeat the document's shelf when the header names only that", () => {
    const { container } = render(
      <PlannedPutawayLine
        document={receipt([toTarget, toTarget])}
        line={toTarget}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
