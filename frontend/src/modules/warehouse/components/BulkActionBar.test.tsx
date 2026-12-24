import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@/test/utils";
import { BulkActionBar } from "./BulkActionBar";

const words: Record<string, string> = {
  "bulk.clear": "Clear selection",
  "bulk.exportCsv": "Export CSV",
  "bulk.printNone": "Print as one PDF",
  "bulk.printNoneReason":
    "A printout exists once a document is confirmed. The selection holds only drafts.",
};

const counted: Record<string, [one: string, other: string]> = {
  "bulk.selectedCount": ["1 selected", "{{count}} selected"],
  "bulk.draftsCount": ["1 draft", "{{count}} drafts"],
  "bulk.print": ["Print 1 PDF", "Print {{count}} as one PDF"],
  "bulk.confirmDrafts": ["Confirm 1 draft", "Confirm {{count}} drafts"],
  "bulk.deleteDrafts": ["Delete 1 draft", "Delete {{count}} drafts"],
  "bulk.pickSelected": ["Pick 1 selected", "Pick {{count}} selected"],
};

const t = (key: string, options?: Record<string, unknown>) => {
  const name = key.replace("warehouse:", "");
  const count = options?.count;
  const forms = counted[name];
  if (typeof count === "number" && forms) {
    return (count === 1 ? forms[0] : forms[1]).replace(
      "{{count}}",
      String(count),
    );
  }
  return words[name] ?? name;
};

function renderBar(
  overrides: Partial<React.ComponentProps<typeof BulkActionBar>> = {},
) {
  const draftCount = overrides.draftCount ?? 2;
  return render(
    <BulkActionBar
      selectedCount={3}
      draftCount={draftCount}
      deletableDraftCount={overrides.deletableDraftCount ?? draftCount}
      printableCount={1}
      pickableIds={[]}
      isDeleting={false}
      isConfirming={false}
      isPrinting={false}
      onConfirmDrafts={vi.fn()}
      onPrint={vi.fn()}
      onDeleteDrafts={vi.fn()}
      onExportCsv={vi.fn()}
      onClear={vi.fn()}
      onPick={vi.fn()}
      t={t}
      {...overrides}
    />,
  );
}

describe("BulkActionBar", () => {
  it("offers every action by name", () => {
    renderBar();
    for (const name of [
      "Export CSV",
      "Print 1 PDF",
      "Confirm 2 drafts",
      "Delete 2 drafts",
      "Clear selection",
    ]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
  });

  it("keeps the clear button on the count's line", () => {
    renderBar();
    expect(
      screen.getByRole("button", { name: "Clear selection" }).parentElement,
    ).toHaveTextContent("3 selected");
    expect(
      screen.getByRole("button", { name: "Clear selection" }).parentElement,
    ).not.toContainElement(screen.getByRole("button", { name: "Export CSV" }));
  });

  it("never reads 'Print 0' when only drafts are ticked", () => {
    renderBar({ printableCount: 0 });
    const print = screen.getByRole("button", { name: "Print as one PDF" });
    expect(print).toBeDisabled();
    expect(print.parentElement).toHaveAttribute(
      "title",
      "A printout exists once a document is confirmed. The selection holds only drafts.",
    );
    expect(screen.queryByText(/Print 0/)).not.toBeInTheDocument();
  });

  it("starts a pick session over the ticked dispatches, in list order", () => {
    const onPick = vi.fn();
    renderBar({ pickableIds: ["b", "a"], onPick });
    fireEvent.click(screen.getByRole("button", { name: "Pick 2 selected" }));
    expect(onPick).toHaveBeenCalledWith(["b", "a"]);
  });

  it("offers no pick action when no confirmed dispatch is ticked", () => {
    renderBar();
    expect(
      screen.queryByRole("button", { name: /Pick/ }),
    ).not.toBeInTheDocument();
  });

  it("wraps onto a second row instead of overflowing a phone", () => {
    // jsdom has no layout to measure, so what can be checked is that neither
    // the bar nor its button group is a no-wrap row: with five actions the
    // buttons would otherwise run past a 375px screen.
    renderBar();
    const bar = screen.getByText("3 selected").closest(".sticky");
    expect(bar).toHaveClass("flex-wrap");
    const group = screen
      .getByRole("button", {
        name: "Print 1 PDF",
      })
      .closest(".flex-wrap");
    expect(group).toHaveClass("flex-wrap");
  });

  it("sticks below the app header, not under it", () => {
    renderBar();
    const bar = screen.getByText("3 selected").closest(".sticky");
    expect(bar?.className).not.toContain("top-0");
    expect(bar?.className).toContain("top-[calc(var(--app-bar-height)+");
  });

  it("counts only the deletable drafts on the delete button", () => {
    renderBar({ draftCount: 3, deletableDraftCount: 1 });
    expect(
      screen.getByRole("button", { name: "Confirm 3 drafts" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Delete 1 draft" }),
    ).toBeInTheDocument();
  });

  it("shows only the actions the selection can take", () => {
    // Only confirmed documents are ticked: there is no draft to confirm or
    // delete, so those buttons are not there to read as "0 drafts".
    renderBar({ draftCount: 0, printableCount: 0 });
    expect(
      screen.getByRole("button", { name: "Print as one PDF" }),
    ).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: /Confirm/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Delete/ }),
    ).not.toBeInTheDocument();
  });

  it("leaves a reader only the actions that are not writes", () => {
    renderBar({ canWrite: false });
    expect(
      screen.queryByRole("button", { name: /Confirm/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Delete/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Print 1 PDF" }),
    ).toBeInTheDocument();
  });
});
