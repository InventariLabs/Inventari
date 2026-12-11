import { describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { render } from "@/test/utils";
import { FigureTabs, type FigureTab } from "./FigureTabs";

const tabs: FigureTab[] = [
  { key: "a", label: "Needs attention", value: 11, tone: "warning" },
  { key: "b", label: "Checked out", value: 5, note: "2 overdue" },
  { key: "c", label: "In maintenance", value: 2 },
];

function renderTabs(
  props: { value?: string; onValueChange?: (k: string) => void } = {},
) {
  return render(
    <FigureTabs
      label="Fleet figures"
      tabs={tabs}
      value={props.value ?? "a"}
      onValueChange={props.onValueChange ?? vi.fn()}
      link={{ label: "In the fleet", value: 77, href: "/assets", note: "x" }}
    >
      <p>the list</p>
    </FigureTabs>,
  );
}

describe("FigureTabs", () => {
  it("is a tab list of the figures, the selected one naming the panel under it", () => {
    renderTabs({ value: "b" });

    const list = screen.getByRole("tablist", { name: "Fleet figures" });
    expect(within(list).getAllByRole("tab")).toHaveLength(3);
    const selected = screen.getByRole("tab", { name: /Checked out/ });
    expect(selected).toHaveAttribute("aria-selected", "true");
    expect(
      screen.getByRole("tab", { name: /Needs attention/ }),
    ).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("the list");
    expect(screen.getByRole("tabpanel")).toHaveAccessibleName(/Checked out/);
  });

  it("puts the label above the figure and the tone on the figure alone", () => {
    renderTabs();

    const tab = screen.getByRole("tab", { name: /Needs attention/ });
    const label = within(tab).getByText("Needs attention");
    const value = within(tab).getByText("11");
    expect(label.compareDocumentPosition(value)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(value).toHaveClass("text-on-warning");
    expect(label).not.toHaveClass("text-on-warning");
    expect(screen.getByRole("tab", { name: /Checked out/ })).toHaveTextContent(
      "2 overdue",
    );
  });

  it("asks for the figure that was pressed", async () => {
    const onValueChange = vi.fn();
    renderTabs({ onValueChange });

    await userEvent.click(screen.getByRole("tab", { name: /In maintenance/ }));
    expect(onValueChange).toHaveBeenLastCalledWith("c");
  });

  it("moves between the figures with the arrow keys", async () => {
    const onValueChange = vi.fn();
    renderTabs({ onValueChange });

    // Tab lands on the selected figure; the arrows take it from there.
    await userEvent.tab();
    expect(screen.getByRole("tab", { name: /Needs attention/ })).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    expect(onValueChange).toHaveBeenLastCalledWith("b");
  });

  it("makes the link figure a link to its page, not a fourth tab", () => {
    renderTabs();

    const link = screen.getByRole("link", { name: /In the fleet/ });
    expect(link).toHaveAttribute("href", "/assets");
    expect(link).toHaveTextContent("77");
    expect(screen.getAllByRole("tab")).toHaveLength(3);
  });
});
