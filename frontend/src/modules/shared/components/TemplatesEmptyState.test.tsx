import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@/test/utils";
import { TemplatesEmptyState } from "./TemplatesEmptyState";

describe("TemplatesEmptyState", () => {
  it("is headed like the other empty screens", () => {
    render(
      <TemplatesEmptyState
        emptyMessage="Templates shape what a printed document says."
        onSeed={vi.fn()}
        onCreate={vi.fn()}
        isSeedPending={false}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "No templates yet" }),
    ).toBeInTheDocument();
  });
});
