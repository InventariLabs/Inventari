import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { render } from "@/test/utils";
import { CategoryFormModal } from "./CategoryFormModal";
import { buildCategory } from "@/test/factories/category";
import type { CategoryDTO } from "@/types";

const { seeded, own } = vi.hoisted(() => ({
  // Stored as one word, shown as its code's translation.
  seeded: {
    id: "seeded",
    code: "cheese",
    name: "Fromage (stored)",
    is_active: true,
    is_module_owned: false,
  },
  own: {
    id: "own",
    name: "Cheese",
    is_active: true,
    is_module_owned: false,
  },
}));

vi.mock("@/modules/shared/hooks/useCategories", () => ({
  useCreateCategory: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateCategory: () => ({ mutate: vi.fn(), isPending: false }),
  useCategories: () => ({ data: [seeded, own] }),
  useAllCategories: () => ({ data: [seeded, own] }),
}));

const open = (editing: CategoryDTO) =>
  render(
    <CategoryFormModal isOpen onClose={vi.fn()} editingCategory={editing} />,
  );

describe("CategoryFormModal — one category per shown name", () => {
  it("lets a category keep its name although a twin already exists", () => {
    open(own);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("refuses a rename to another category's shown name", async () => {
    open(buildCategory({ id: "third", name: "Tools" }));
    const name = screen.getByRole("textbox", { name: /Category name/i });

    await userEvent.clear(name);
    await userEvent.type(name, "cheese");

    expect(screen.getByRole("alert")).toHaveTextContent(
      "A category with this name already exists",
    );
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });
});
