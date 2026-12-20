/**
 * A category's name, group, symbol, colour and fields are minutes of work on
 * a phone, and the sheet closes on a tap beside it. Every way out asks first
 * once something differs from what the form opened with — and an edit, which
 * opens filled in, does not ask over values nobody typed.
 */
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { render } from "@/test/utils";
import { buildCategory } from "@/test/factories/category";
import { CategoryFormModal } from "./CategoryFormModal";

vi.mock("@/modules/shared/hooks/useCategories", () => ({
  useAllCategories: () => ({ data: [] }),
  useCreateCategory: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateCategory: () => ({ mutate: vi.fn(), isPending: false }),
  useCategories: () => ({ data: [] }),
}));

function open(editing = false) {
  const onClose = vi.fn();
  render(
    <CategoryFormModal
      isOpen
      onClose={onClose}
      contextTag="equipment"
      editingCategory={
        editing ? buildCategory({ id: "c1", name: "Laptop" }) : null
      }
    />,
  );
  return { onClose, user: userEvent.setup() };
}

describe("CategoryFormModal — leaving a filled-in form", () => {
  it("closes at once while nothing was entered", async () => {
    const { onClose, user } = open();

    await user.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("closes at once on an edit that was not changed", async () => {
    const { onClose, user } = open(true);

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onClose).toHaveBeenCalledOnce();
  });

  it("asks before Escape throws away a typed name, and closes on Discard", async () => {
    const { onClose, user } = open();
    await user.type(
      screen.getByRole("textbox", { name: /category name/i }),
      "Docks",
    );

    await user.keyboard("{Escape}");

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("asks before Cancel throws away a change to an edited name", async () => {
    const { onClose, user } = open(true);
    await user.type(
      screen.getByRole("textbox", { name: /category name/i }),
      "s",
    );

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
