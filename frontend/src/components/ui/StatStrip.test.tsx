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

  it.each(["info", "warning", "danger", "success"] as const)(
    "draws a count of zero without the %s colour",
    (tone) => {
      renderStrip(
        <StatStrip items={[{ key: "a", label: "Overdue", value: 0, tone }]} />,
      );
      expect(screen.getByText("0")).toHaveClass("text-on");
      expect(screen.getByText("0")).not.toHaveClass(`text-on-${tone}`);
    },
  );

  it("keeps a muted zero muted", () => {
    renderStrip(
      <StatStrip
        items={[{ key: "a", label: "Retired", value: 0, tone: "muted" }]}
      />,
    );
    expect(screen.getByText("0")).toHaveClass("text-on-muted");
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

  it("sends a cell to the next row before it breaks its amount", () => {
    const { container } = renderStrip(
      <StatStrip
        items={[
          { key: "a", label: "Purchase value", value: "514 800,00 USD" },
          { key: "b", label: "Book value", value: "394 814,47 USD" },
          { key: "c", label: "Depreciation", value: "119 985,53 USD" },
        ]}
      />,
    );
    // jsdom lays nothing out, so the classes that decide it are pinned: the
    // row wraps, and no cell may shrink under its content. Only an amount
    // wider than the whole strip breaks.
    expect(container.firstElementChild).toHaveClass("flex", "flex-wrap");
    for (const cell of Array.from(container.firstElementChild!.children)) {
      expect(cell).not.toHaveClass("min-w-0");
      expect(cell).toHaveClass("max-w-full");
    }
    expect(screen.getByText("514 800,00 USD")).toHaveClass("break-words");
  });

  it("keeps three counts side by side on a phone only when asked to", () => {
    const items = ["A", "B", "C"].map((label) => ({
      key: label,
      label,
      value: 0,
    }));
    const basis = (phoneRow: boolean) => {
      const { container, unmount } = renderStrip(
        <StatStrip items={items} phoneRow={phoneRow} />,
      );
      const classes = container.firstElementChild!.children[0].className;
      unmount();
      return classes.split(" ");
    };

    expect(basis(false)).toContain("basis-full");
    expect(basis(true)).toContain("basis-0");
    expect(basis(true)).not.toContain("basis-full");
  });

  it("lets every cell grow, so a final odd one fills its row", () => {
    const { container } = renderStrip(
      <StatStrip
        items={["A", "B", "C", "D", "E"].map((label, index) => ({
          key: label,
          label,
          value: index,
        }))}
      />,
    );
    const cells = Array.from(container.firstElementChild!.children);
    expect(cells).toHaveLength(5);
    for (const cell of cells) expect(cell).toHaveClass("grow");
  });
});
