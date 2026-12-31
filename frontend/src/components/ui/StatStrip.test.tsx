import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { StatFigure, StatStrip } from "@/components/ui/StatStrip";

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

  it("draws its figure with the class that enlarges it, and its label without", () => {
    renderStrip(<StatStrip items={[{ key: "a", label: "Owed", value: 7 }]} />);
    expect(screen.getByText("7")).toHaveClass("stat-figure", "text-xl");
    expect(screen.getByText("Owed")).not.toHaveClass("stat-figure");
  });

  it("sets four figures two by two in a narrow place, at every width", () => {
    const { container } = renderStrip(
      <StatStrip
        narrow
        items={["A", "B", "C", "D"].map((label) => ({
          key: label,
          label,
          value: 1,
        }))}
      />,
    );
    const { className } = container.firstElementChild!.children[0];
    expect(className).toContain("basis-[calc(50%-1px)]");
    expect(className).not.toContain("sm:basis");
  });
});

describe("StatFigure", () => {
  it("draws a figure that stands alone as the strip draws its own", () => {
    renderStrip(
      <>
        <StatStrip items={[{ key: "a", label: "Owed", value: "7 USD" }]} />
        <StatFigure>9 USD</StatFigure>
      </>,
    );
    expect(screen.getByText("9 USD").className).toBe(
      screen.getByText("7 USD").className,
    );
  });

  it("takes a tone and a place, and draws a zero without the tone", () => {
    render(
      <>
        <StatFigure tone="danger" className="mt-1" data-testid="late">
          {3}
        </StatFigure>
        <StatFigure tone="danger">{0}</StatFigure>
      </>,
    );
    expect(screen.getByTestId("late")).toHaveClass("text-on-danger", "mt-1");
    expect(screen.getByText("0")).toHaveClass("text-on");
  });

  it("draws what belongs to the figures under them, in the same frame", () => {
    const { container } = renderStrip(
      <StatStrip
        items={[{ key: "a", label: "Came out", value: "4 kg" }]}
        footer={<p>Weighed in at 5 kg</p>}
      />,
    );

    const frame = container.firstElementChild!;
    expect(frame.lastElementChild).toHaveTextContent("Weighed in at 5 kg");
    expect(frame.lastElementChild).toHaveClass("basis-full");
  });
});
