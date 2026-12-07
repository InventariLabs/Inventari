import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { TagRenameDialog } from "./TagRenameDialog";

describe("TagRenameDialog", () => {
  it("renames on Enter, as the collection dialog does", async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    render(
      <TagRenameDialog
        name="dinner"
        onCancel={vi.fn()}
        onConfirm={onConfirm}
        existing={[]}
      />,
    );

    const field = screen.getByLabelText("New name");
    fireEvent.change(field, { target: { value: "supper" } });
    fireEvent.keyDown(field, { key: "Enter" });

    expect(onConfirm).toHaveBeenCalledWith("dinner", "supper");
  });

  it("leaves Enter alone while the name is unchanged", () => {
    const onConfirm = vi.fn();
    render(
      <TagRenameDialog
        name="dinner"
        onCancel={vi.fn()}
        onConfirm={onConfirm}
        existing={[]}
      />,
    );

    fireEvent.keyDown(screen.getByLabelText("New name"), { key: "Enter" });

    expect(onConfirm).not.toHaveBeenCalled();
  });
});
