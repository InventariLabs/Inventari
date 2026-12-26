import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import i18n from "@/i18n/config";
import type { RecipeCollection } from "@/modules/recipes/types/core";
import { RecipesPhoneTop } from "./RecipesPhoneTop";

const t = i18n.t.bind(i18n);

const leaf = (id: string, name: string): RecipeCollection => ({
  id,
  name,
  icon: null,
  parent_id: null,
  recipe_count: 0,
  children: [],
});
const soups = leaf("c3", "Soups");
const week: RecipeCollection = {
  ...leaf("c1", "Week"),
  children: [{ ...leaf("c2", "Monday"), parent_id: "c1" }],
};

type Props = Parameters<typeof RecipesPhoneTop>[0];

function renderTop({
  collections,
  ...props
}: Partial<Omit<Props, "collections">> & {
  collections?: Partial<Props["collections"]>;
} = {}) {
  const manager: Props["collections"]["manager"] = {
    modal: null,
    deleteTarget: null,
    name: "",
    openCreate: vi.fn(),
    openRename: vi.fn(),
    handleSave: vi.fn(),
    handleDelete: vi.fn(),
    setDeleteTarget: vi.fn(),
    setName: vi.fn(),
    closeModal: vi.fn(),
  };
  const onSelect = vi.fn();
  const onSort = vi.fn();
  render(
    <RecipesPhoneTop
      controlsVisible
      search={{ value: "", onChange: vi.fn() }}
      chips={[]}
      total={2}
      tab="all"
      sort="newest"
      onSort={onSort}
      tagCount={0}
      onClear={vi.fn()}
      t={t}
      {...props}
      collections={{
        tree: [week, soups],
        active: null,
        onSelect,
        manager,
        canWrite: true,
        ...collections,
      }}
    >
      <span>tags</span>
    </RecipesPhoneTop>,
  );
  const filters = screen.queryByTestId("list-filters");
  if (filters) fireEvent.click(filters);
  return { manager, onSelect, onSort };
}

describe("RecipesPhoneTop", () => {
  it("narrows the book to a collection, nested ones too, and back to all", () => {
    const { onSelect } = renderTop();
    const field = screen.getByLabelText("Collection");
    fireEvent.change(field, { target: { value: "c2" } });
    expect(onSelect).toHaveBeenLastCalledWith("c2");
  });

  it("names the collection in force and offers the whole book again", () => {
    const { onSelect } = renderTop({ collections: { active: soups } });
    expect(screen.getByText(/^Soups: 2/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Collection"), {
      target: { value: "" },
    });
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it("creates, renames and deletes from the sheet", () => {
    const { manager } = renderTop({ collections: { active: soups } });
    fireEvent.click(screen.getByRole("button", { name: "New collection" }));
    expect(manager.openCreate).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    expect(manager.openRename).toHaveBeenCalledWith(soups);
    fireEvent.click(screen.getByRole("button", { name: "Delete collection" }));
    expect(manager.setDeleteTarget).toHaveBeenCalledWith(soups);
  });

  it("offers a reader the collections and no way to change them", () => {
    renderTop({ collections: { active: soups, canWrite: false } });
    expect(screen.getByLabelText("Collection")).toBeInTheDocument();
    for (const name of ["New collection", "Rename", "Delete collection"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });

  it("offers neither order nor collection where the shelf decides", () => {
    renderTop({ tab: "available", collections: { active: soups } });
    expect(screen.queryByLabelText("Order")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Collection")).not.toBeInTheDocument();
    expect(screen.queryByText(/^Soups/)).not.toBeInTheDocument();
    expect(screen.getByText("tags")).toBeInTheDocument();
  });

  it("stays while a book without recipes still has collections", () => {
    renderTop({ controlsVisible: false });
    expect(screen.getByLabelText("Collection")).toBeInTheDocument();
  });

  it("is absent from a book with nothing in it", () => {
    renderTop({ controlsVisible: false, collections: { tree: [] } });
    expect(screen.queryByTestId("list-filters")).not.toBeInTheDocument();
  });
});
