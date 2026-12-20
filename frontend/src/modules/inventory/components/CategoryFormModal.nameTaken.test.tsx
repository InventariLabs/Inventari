import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { render } from "@/test/utils";
import { CategoryFormModal } from "./CategoryFormModal";

const categories = [
  // Stored as one word, shown as its code's translation.
  { id: "seeded", code: "cheese", name: "Fromage (stored)" },
  { id: "own", code: null, name: "Cheese" },
];

vi.mock("@/modules/shared/hooks/useCategories", () => ({
  useCreateCategory: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateCategory: () => ({ mutate: vi.fn(), isPending: false }),
  useCategories: () => ({ data: categories }),
  useAllCategories: () => ({ data: categories }),
}));

const open = (editing: (typeof categories)[number] | null) =>
  render(
    <CategoryFormModal
      isOpen
      onClose={vi.fn()}
      editingCategory={editing as never}
    />,
  );

describe("CategoryFormModal — one category per shown name", () => {
  it("lets a category keep its name although a twin already exists", () => {
    open(categories[1]!);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("refuses a rename to another category's shown name", async () => {
    open({ id: "third", code: null, name: "Tools" } as never);
    const name = screen.getByRole("textbox", { name: /Category name/i });

    await userEvent.clear(name);
    await userEvent.type(name, "cheese");

    expect(screen.getByRole("alert")).toHaveTextContent(
      "A category with this name already exists",
    );
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });
});
