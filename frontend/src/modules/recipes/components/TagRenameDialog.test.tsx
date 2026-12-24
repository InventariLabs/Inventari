import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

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
    await act(async () => {
      fireEvent.keyDown(field, { key: "Enter" });
    });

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

  it("says the new name is missing once the field is emptied", () => {
    render(
      <TagRenameDialog
        name="dinner"
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
        existing={[]}
      />,
    );
    const rename = screen.getByRole("button", { name: "Rename" });
    expect(rename).not.toHaveAccessibleDescription();

    fireEvent.change(screen.getByRole("textbox", { name: "New name" }), {
      target: { value: " " },
    });

    expect(rename).toBeDisabled();
    expect(rename).toHaveAccessibleDescription("Fill in: New name.");
  });

  it("shows the refusal in the dialog when Enter's rename fails", async () => {
    const onConfirm = vi.fn().mockRejectedValue(new Error("refused"));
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

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Failed to rename the tag",
    );
  });

  it("warns with warning styling when the typed name belongs to another tag", () => {
    render(
      <TagRenameDialog
        name="dinner"
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
        existing={["dinner", "supper"]}
      />,
    );

    fireEvent.change(screen.getByLabelText("New name"), {
      target: { value: "supper" },
    });

    const dialog = screen.getByRole("alertdialog");
    const warning = screen.getByRole("status");
    expect(warning).toHaveClass("text-on-warning");
    expect(dialog.querySelector(".bg-amber-100")).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: "Rename" }).slice(-1)[0],
    ).toHaveClass("bg-amber-700");
  });
});
