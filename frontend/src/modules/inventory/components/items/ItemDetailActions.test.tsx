import userEvent from "@testing-library/user-event";
import { render, screen, within } from "@/test/utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signInWith, signOut } from "@/test/auth";
import { mockPhoneViewport } from "@/test/viewport";
import { ItemDetailActions } from "./ItemDetailActions";
import { buildItem } from "@/test/factories/item";
import type { Item } from "@/types";

const item = buildItem({
  id: "item-1",
  name: "Olive oil",
  quantity: "3",
  location_id: "loc-1",
  created_at: "2026-08-01T00:00:00Z",
  updated_at: "2026-08-01T00:00:00Z",
});

function renderActions(shown: Item = item) {
  return render(
    <ItemDetailActions
      item={shown}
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

  it("offers the stock actions, the alert, Edit and a separated Delete to a writer", () => {
    signInWith(["items:read", "items:write", "items:delete", "locations:read"]);
    renderActions();

    expect(
      screen.getAllByRole("button").map((b) => b.textContent?.trim()),
    ).toEqual([
      "Remove 1",
      "Add 1",
      "Move",
      "Set stock alert",
      "Edit",
      "Delete",
    ]);
  });

  it("puts adding and removing in a phone's bar, the rest in its menu", async () => {
    mockPhoneViewport();
    signInWith(["items:read", "items:write", "items:delete", "locations:read"]);
    const user = userEvent.setup();
    renderActions();

    const bar = screen.getByRole("region", { name: "Actions" });
    expect(
      within(bar)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Remove 1", "Add 1"]);

    await user.click(screen.getByRole("button", { name: "More actions" }));
    const menu = await screen.findByRole("dialog", { name: "More actions" });
    expect(
      within(menu)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Move", "Set stock alert", "Edit", "Delete"]);
  });

  it("sets the stock alert from the page on a phone", async () => {
    mockPhoneViewport();
    signInWith(["items:read", "items:write"]);
    const user = userEvent.setup();
    renderActions();

    await user.click(screen.getByRole("button", { name: "More actions" }));
    const menu = await screen.findByRole("dialog", { name: "More actions" });
    await user.click(
      within(menu).getByRole("button", { name: "Set stock alert" }),
    );

    expect(
      await screen.findByRole("dialog", { name: "Minimum stock alert" }),
    ).toBeInTheDocument();
  });

  const ownProduct = {
    ...item,
    template_id: "tpl-1",
    template: { ...item.template, organization_id: "org-1" },
  } as Item;

  it("folds merging the product into the menu for who may delete", async () => {
    signInWith(["items:read", "items:write", "items:delete"]);
    const user = userEvent.setup();
    renderActions(ownProduct);

    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(
      await screen.findByRole("button", {
        name: "Merge with another product",
      }),
    );

    expect(
      await screen.findByRole("dialog", {
        name: "Merge another product into this one",
      }),
    ).toBeInTheDocument();
  });

  it.each([
    ["an account that may not delete", ["items:read", "items:write"], "org-1"],
    [
      "a product of the shared catalogue",
      ["items:read", "items:write", "items:delete"],
      null,
    ],
  ])("offers no merge to %s", (_who, permissions, organization) => {
    signInWith(permissions);
    renderActions({
      ...ownProduct,
      template: { ...ownProduct.template, organization_id: organization },
    } as Item);

    expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
  });

  it("offers no move to a writer who cannot read locations", () => {
    signInWith(["items:read", "items:write"]);
    renderActions();

    expect(
      screen.getAllByRole("button").map((b) => b.textContent?.trim()),
    ).toEqual(["Remove 1", "Add 1", "Set stock alert", "Edit"]);
  });

  it("offers nothing to an account that cannot write", () => {
    signInWith(["items:read"]);
    const { container } = renderActions();

    expect(screen.queryByRole("button")).toBeNull();
    expect(container).toBeEmptyDOMElement();
  });
});
