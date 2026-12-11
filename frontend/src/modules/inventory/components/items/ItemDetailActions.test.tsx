import { render, screen } from "@/test/utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signInWith, signOut } from "@/test/auth";
import { ItemDetailActions } from "./ItemDetailActions";
import { buildItem } from "@/test/factories/item";

const item = buildItem({
  id: "item-1",
  name: "Olive oil",
  quantity: "3",
  location_id: "loc-1",
  created_at: "2026-08-01T00:00:00Z",
  updated_at: "2026-08-01T00:00:00Z",
});

function renderActions() {
  return render(
    <ItemDetailActions
      item={item}
      inVirtualPlace={false}
      onEdit={vi.fn()}
      onDeleted={vi.fn()}
    />,
  );
}

/**
 * The product page's header actions ask for themselves: every one of them
 * writes, so a component that offered them on the strength of its parent's
 * question would offer them wherever it is mounted next.
 */
describe("ItemDetailActions", () => {
  afterEach(() => signOut());

  it("offers the stock actions, Edit and a separated Delete to a writer", () => {
    signInWith(["items:read", "items:write", "items:delete"]);
    renderActions();

    expect(
      screen.getAllByRole("button").map((b) => b.textContent?.trim()),
    ).toEqual(["Remove 1 unit", "Add 1 unit", "Move", "Edit", "Delete"]);
  });

  it("gives Delete a line of its own where the row wraps", () => {
    // jsdom lays nothing out, so the class is what can be asked: on a phone
    // the group takes the full width and Delete cannot land beside Edit.
    signInWith(["items:read", "items:write", "items:delete"]);
    renderActions();

    const group = screen.getByRole("button", { name: "Delete" }).parentElement;
    expect(group).toHaveClass("basis-full", "justify-end", "sm:basis-auto");
    expect(group).not.toContainElement(
      screen.getByRole("button", { name: "Edit" }),
    );
  });

  it("offers nothing to an account that cannot write", () => {
    signInWith(["items:read"]);
    const { container } = renderActions();

    expect(screen.queryByRole("button")).toBeNull();
    expect(container).toBeEmptyDOMElement();
  });
});
