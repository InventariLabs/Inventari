import { render, screen } from "@/test/utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signInWith, signOut } from "@/test/auth";
import { mockPhoneViewport } from "@/test/viewport";
import userEvent from "@testing-library/user-event";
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
    signInWith(["items:read", "items:write", "items:delete", "locations:read"]);
    renderActions();

    expect(
      screen.getAllByRole("button").map((b) => b.textContent?.trim()),
    ).toEqual(["Remove 1", "Add 1", "Move", "Edit", "Delete"]);
  });

  it("sets the stock alert from the page on a phone", async () => {
    mockPhoneViewport();
    signInWith(["items:read", "items:write"]);
    renderActions();

    await userEvent.click(
      screen.getByRole("button", { name: "Set stock alert" }),
    );

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("stands the actions in two even columns on a phone", () => {
    signInWith(["items:read", "items:write", "items:delete"]);
    renderActions();

    const edit = screen.getByRole("button", { name: "Edit" });
    expect(edit.parentElement).toHaveClass("grid", "grid-cols-2", "sm:flex");
    // A longer language takes a second line inside the button.
    expect(edit).toHaveClass("max-sm:h-auto", "max-sm:min-h-11");
    expect(
      screen.getByRole("button", { name: "Delete" }).parentElement,
    ).toHaveClass("col-span-2");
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

  it("offers no move to a writer who cannot read locations", () => {
    signInWith(["items:read", "items:write"]);
    renderActions();

    expect(
      screen.getAllByRole("button").map((b) => b.textContent?.trim()),
    ).toEqual(["Remove 1", "Add 1", "Edit"]);
  });

  it("offers nothing to an account that cannot write", () => {
    signInWith(["items:read"]);
    const { container } = renderActions();

    expect(screen.queryByRole("button")).toBeNull();
    expect(container).toBeEmptyDOMElement();
  });
});
