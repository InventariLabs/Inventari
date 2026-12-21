import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@/test/utils";
import type { WorkItem } from "@/modules/warehouse/types";
import { WorkItemRow } from "./WorkItemRow";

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

function row(item: WorkItem, canWrite: boolean) {
  const nothing = vi.fn();
  return render(
    <WorkItemRow
      item={item}
      byPermission={{}}
      canWrite={canWrite}
      canAssign={false}
      onAssign={nothing}
      onToggleDone={nothing}
      onDelete={nothing}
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
