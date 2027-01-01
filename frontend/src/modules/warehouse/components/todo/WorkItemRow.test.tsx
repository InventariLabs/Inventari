import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@/test/utils";
import type { WorkItem } from "@/modules/warehouse/types";
import { PersonColumnWidth, WorkItemRow } from "./WorkItemRow";

const task: WorkItem = {
  key: "k",
  kind: "ship",
  state: "todo",
  source_kind: "document",
  source_id: "id-1",
  number: "OUT/2026/001",
  next_action: "complete",
  overdue: false,
  shelf_scan_required: false,
};

function row(item: WorkItem, canWrite: boolean, canAssign = false) {
  const nothing = vi.fn();
  return render(
    <WorkItemRow
      item={item}
      byPermission={{}}
      canWrite={canWrite}
      canAssign={canAssign}
      onAssign={nothing}
      onToggleDone={nothing}
      onDelete={nothing}
      onDiscard={nothing}
      onStartCount={nothing}
      onPutAway={nothing}
      onReplenish={nothing}
    />,
  );
}

describe("a task's sentence", () => {
  it("opens the document for a reader whose row has no button", () => {
    row(task, false);

    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      "/warehouse/documents/id-1",
    );
  });

  it("stays plain text where the row's button already opens it", () => {
    row(task, true);

    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByRole("button")).toBeInTheDocument();
  });

  it("stays plain text for a task with no record of its own", () => {
    row({ ...task, source_kind: "location", kind: "count" }, false);

    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});

/** Drawn 32 px high for a mouse; the name keeps 44 px under a finger. */
const SMALL = ["h-control-sm", "md:h-8", "text-xs"];

describe("a desktop row's sizes", () => {
  it("draws the sentence as a record's name", () => {
    const { unmount } = row(task, true);
    const sentence = screen.getByText(/OUT\/2026\/001/, {
      selector: ".font-semibold",
    });
    expect(sentence).toHaveClass("text-sm", "text-on");
    unmount();

    row(task, false);
    expect(screen.getByRole("link")).toHaveClass(
      "text-sm",
      "font-semibold",
      "text-on-primary",
      "hover:underline",
    );
  });

  it("strikes a finished task's name through in the same size", () => {
    row(
      {
        ...task,
        kind: "custom",
        source_kind: "custom",
        subject: "Sweep",
        state: "done",
      },
      true,
    );
    expect(screen.getByText("Sweep")).toHaveClass(
      "text-sm",
      "font-semibold",
      "line-through",
      "text-on-secondary",
    );
  });

  it("gives the step and the person the small height", () => {
    row(task, true, true);
    const step = screen.getByRole("button");
    expect(step).toHaveClass(...SMALL, "w-full", "border");
    expect(screen.getByRole("combobox")).toHaveClass(...SMALL);
    expect(screen.getByTestId("work-item")).toHaveClass("py-2.5");
  });

  it("gives a draft's way out and an own task's bin the same height", () => {
    const { unmount } = row(
      {
        ...task,
        kind: "draft",
        number: "DRAFT-3CB4B1BD5F1C",
        next_action: "continue_draft",
      },
      true,
    );
    expect(screen.getByRole("button", { name: /^Discard draft/ })).toHaveClass(
      ...SMALL,
    );
    unmount();

    row(
      { ...task, kind: "custom", source_kind: "custom", subject: "Sweep" },
      true,
    );
    expect(
      screen.getByRole("button", { name: "Delete task: Sweep" }),
    ).toHaveClass("h-control-sm", "md:h-8", "w-control-sm", "md:w-8");
  });

  it("holds the person column's width with a picker of the same size", () => {
    row(task, true, true);
    const picker = screen.getByRole("combobox");
    const { container } = render(<PersonColumnWidth names={["Ann"]} />);
    const holder = container.querySelector("select")!;

    const sizes = (select: Element) =>
      [...select.classList].filter((name) =>
        /^(md:h|h|text-xs|p[lr])/.test(name),
      );
    expect(sizes(holder)).toEqual(sizes(picker));
    const icon = (select: Element) =>
      select.parentElement!.querySelector("span svg")!.getAttribute("width");
    expect(icon(holder)).toBe(icon(picker));
  });
});
