import { describe, expect, it } from "vitest";
import { render, screen } from "@/test/utils";
import { LineClassNote } from "./LineClassNote";
import type { BomLine } from "@/modules/maker/types/maker";

function line(
  id: string,
  qty: string,
  unit: string,
  group: string | null = null,
): BomLine {
  return {
    id,
    child_template_id: id,
    qty_per_batch: qty,
    unit,
    group_name: group,
  } as BomLine;
}

const sausage = [
  line("shoulder", "1.6", "kg", "Class I"),
  line("belly", "300", "g", "Class II"),
  line("jowl", "0.1", "kg", "Class III"),
  line("salt", "36", "g"),
  line("casing", "4", "pcs"),
];

describe("a recipe line beside meat classes", () => {
  it("names the class a line stands for", () => {
    render(<LineClassNote line={sausage[0]} lines={sausage} />);

    expect(screen.getByTestId("maker-line-class")).toHaveTextContent("Class I");
  });

  it("says how much of a spice goes on a kilogram of the meat", () => {
    render(<LineClassNote line={sausage[3]} lines={sausage} />);

    // 36 g on the 2 kg the three classes add up to, a gram and a kilogram
    // apart.
    expect(screen.getByText("18 g per kg of all classes")).toBeInTheDocument();
  });

  it("counts a line in pieces the same way", () => {
    render(<LineClassNote line={sausage[4]} lines={sausage} />);

    expect(
      screen.getByText(/^2 pcs\.? per kg of all classes$/),
    ).toBeInTheDocument();
  });

  it("says nothing in a recipe without classes", () => {
    const { container } = render(
      <LineClassNote line={sausage[3]} lines={[sausage[3], sausage[4]]} />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});
