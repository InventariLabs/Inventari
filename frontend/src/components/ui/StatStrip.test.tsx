import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { StatStrip } from "@/components/ui/StatStrip";

function renderStrip(ui: React.ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

describe("StatStrip", () => {
  it("puts each label above its value, in the order given", () => {
    const { container } = renderStrip(
      <StatStrip
        items={[
          { key: "a", label: "In the fleet", value: 77 },
          { key: "b", label: "Checked out", value: 5 },
        ]}
      />,
    );
    const cells = Array.from(container.firstElementChild?.children ?? []);
    expect(cells).toHaveLength(2);
    expect(
      within(cells[0] as HTMLElement).getByText("In the fleet"),
    ).toBeInTheDocument();
    expect(within(cells[0] as HTMLElement).getByText("77")).toBeInTheDocument();
    expect(cells[0].textContent).toBe("In the fleet77");
  });

  it("colours the value by meaning, never the label", () => {
    renderStrip(
      <StatStrip
        items={[{ key: "a", label: "Overdue", value: 3, tone: "danger" }]}
      />,
    );
    expect(screen.getByText("3")).toHaveClass("text-on-danger");
    expect(screen.getByText("Overdue")).toHaveClass("text-on-muted");
  });

  it("renders a note under the value", () => {
    renderStrip(
      <StatStrip
        items={[
          { key: "a", label: "Value", value: "PLN 47", note: "Ledger value" },
        ]}
      />,
    );
    expect(screen.getByText("Ledger value")).toBeInTheDocument();
  });

  it("makes a cell with an href one link that names label and value", () => {
    renderStrip(
      <StatStrip
        items={[
          { key: "a", label: "Needs attention", value: 18, href: "/x?f=1" },
          { key: "b", label: "Plain", value: 2 },
        ]}
      />,
    );
    const link = screen.getByRole("link", { name: /Needs attention/ });
    expect(link).toHaveAttribute("href", "/x?f=1");
    expect(link).toHaveTextContent("18");
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });

  it("keeps a long amount inside its cell by letting it wrap", () => {
    const { container } = renderStrip(
      <StatStrip
        items={[
          {
            key: "a",
            label: "Purchase value",
            value: "514 800,00 USD",
          },
        ]}
      />,
    );
    const cells = Array.from(container.firstElementChild?.children ?? []);
    expect(cells[0]).toHaveClass("min-w-0");
    expect(screen.getByText("514 800,00 USD")).toHaveClass("break-words");
  });

  it("lets a non-breaking amount and currency break before the currency", () => {
    renderStrip(
      <StatStrip
        items={[
          {
            key: "a",
            label: "Depreciation",
            value: "119\u00a0985,53\u00a0USD",
          },
        ]}
      />,
    );
    const value = screen.getByText(/119/);
    expect(value.textContent).toBe("119\u00a0985,53 USD");
  });

  it("lets a final odd cell take the full row on a phone", () => {
    renderStrip(
      <StatStrip
        items={[
          { key: "a", label: "A", value: 1 },
          { key: "b", label: "B", value: 2 },
          { key: "c", label: "C", value: 3 },
          { key: "d", label: "D", value: 4 },
          { key: "e", label: "E", value: 5 },
        ]}
      />,
    );
    const cells = screen.getByText("E").closest("div[class*='col-span-2']");
    expect(cells).not.toBeNull();
  });
});
