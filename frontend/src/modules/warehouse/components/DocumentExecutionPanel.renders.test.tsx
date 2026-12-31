import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@/test/utils";
import { documentLine, warehouseDocument } from "@/test/factories/documents";
import { DocumentExecutionPanel } from "./DocumentExecutionPanel";

// A card prints its line's code once each time it renders.
const renders = vi.hoisted(() => new Map<string, number>());

vi.mock("@/modules/warehouse/components/ProductCode", () => ({
  ProductCode: ({ code }: { code?: string | null }) => {
    if (code) renders.set(code, (renders.get(code) ?? 0) + 1);
    return null;
  },
}));

const receipt = warehouseDocument({
  id: "doc-1",
  type: "IN",
  status: "CONFIRMED",
  lines: [1, 2, 3].map((n) =>
    documentLine({
      id: `line-${n}`,
      line_number: n,
      barcode: `bar-${n}`,
      product_code: `CODE-${n}`,
      quantity: "5",
      expected_quantity: "5",
      done_quantity: "0",
    }),
  ),
});

const card = (n: number) =>
  within(screen.getByTestId(`document-line-card-line-${n}`));
const type = (element: HTMLElement, value: string) =>
  fireEvent.change(element, { target: { value } });

/** Which lines' cards rendered while `act` ran. */
function renderedBy(act: () => void): string[] {
  renders.clear();
  act();
  return [...renders.keys()].sort();
}

function renderPanel() {
  render(
    <DocumentExecutionPanel
      document={receipt}
      isPending={false}
      onCancel={vi.fn()}
      onSubmit={vi.fn()}
    />,
  );
}

describe("DocumentExecutionPanel line renders", () => {
  beforeEach(renderPanel);

  it("renders only the line typed into, in each of its fields", () => {
    const fields: [() => HTMLElement, string][] = [
      [() => card(1).getByLabelText("Executed quantity"), "2"],
      [() => card(1).getByLabelText("Damaged or on hold"), "1"],
      [() => card(1).getByLabelText("Discrepancy code"), "QUALITY_HOLD"],
    ];
    for (const [field, value] of fields) {
      expect(renderedBy(() => type(field(), value))).toEqual(["CODE-1"]);
    }
    fireEvent.click(card(1).getByRole("button", { name: "Add note" }));
    expect(
      renderedBy(() =>
        type(card(1).getByLabelText("Discrepancy reason"), "crushed"),
      ),
    ).toEqual(["CODE-1"]);
  });

  it("leaves the other lines alone when typing takes the scan's mark off", () => {
    fireEvent.click(screen.getByRole("button", { name: "Scan mode" }));
    type(screen.getByLabelText("Scan barcode"), "bar-1");
    fireEvent.click(screen.getByRole("button", { name: "Apply scan" }));

    expect(
      renderedBy(() => type(card(2).getByLabelText("Executed quantity"), "3")),
    ).not.toContain("CODE-3");
  });

  it("holds no more than the quantity typed just before", () => {
    type(card(1).getByLabelText("Executed quantity"), "2");
    type(card(1).getByLabelText("Damaged or on hold"), "4");
    fireEvent.blur(card(1).getByLabelText("Damaged or on hold"));

    expect(card(1).getByLabelText("Damaged or on hold")).toHaveValue(2);
  });

  it("keeps a held line's reason when it is then filled to plan", () => {
    type(card(1).getByLabelText("Executed quantity"), "2");
    type(card(1).getByLabelText("Damaged or on hold"), "1");

    fireEvent.click(card(1).getByRole("button", { name: "Fill remaining" }));

    expect(card(1).getByLabelText("Discrepancy code")).toHaveValue("DAMAGE");
  });
});
