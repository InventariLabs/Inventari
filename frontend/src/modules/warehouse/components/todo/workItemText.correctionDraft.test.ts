import { describe, expect, it } from "vitest";
import i18n from "@/i18n/config";
import type { WorkItem } from "@/modules/warehouse/types";
import { workItemTarget } from "./workItemText";

const t = i18n.getFixedT("en", "warehouse");

function draft(overrides: Partial<WorkItem>): WorkItem {
  return {
    key: "document:draft-1:draft",
    kind: "draft",
    state: "todo",
    source_kind: "document",
    source_id: "draft-1",
    overdue: false,
    shelf_scan_required: false,
    document_type: "CORRECTION",
    document_status: "DRAFT",
    next_action: "continue_draft",
    ...overrides,
  };
}

describe("Continue on a correction draft", () => {
  it("opens the correction's page without the refused edit form", () => {
    expect(workItemTarget(draft({ document_type: "CORRECTION" }))).toBe(
      "/warehouse/documents/draft-1",
    );
  });

  it("still opens the edit form for a receipt draft", () => {
    expect(workItemTarget(draft({ document_type: "IN" }))).toBe(
      "/warehouse/documents/draft-1#edit",
    );
    expect(t("todo.continueDraft")).toBe("Continue");
  });
});
