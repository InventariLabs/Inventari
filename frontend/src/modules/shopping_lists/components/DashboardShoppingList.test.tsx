import React from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, afterEach } from "vitest";
import DashboardShoppingList from "./DashboardShoppingList";
import { tFor } from "@/test/mocks/i18n";
import { signInWith, signOut } from "@/test/auth";
import { buildShoppingListItem } from "@/test/factories/shoppingList";

// The real translator, bound to the namespace the page uses. An identity
// stub would make every label assertion below pass on a missing translation.
const t = tFor("common");

const withRouter = (component: React.ReactElement) => (
  <MemoryRouter>{component}</MemoryRouter>
);

// ── DashboardShoppingList ─────────────────────────────────────────────────────

describe("DashboardShoppingList", () => {
  afterEach(() => {
    signOut();
  });

  it("offers a writer the door to a new list, under the page's own name for it", () => {
    signInWith(["shopping_lists:read", "shopping_lists:write"]);
    render(
      withRouter(<DashboardShoppingList activeShoppingList={null} t={t} />),
    );
    const door = screen.getByRole("link", { name: "New list" });
    expect(door).toHaveAttribute("href", "/shopping-lists");
  });

  it("offers a read-only account no door to a page where it cannot create a list", () => {
    signInWith(["shopping_lists:read"]);
    render(
      withRouter(<DashboardShoppingList activeShoppingList={null} t={t} />),
    );
    expect(screen.getByText("No active shopping lists")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "New list" })).toBeNull();
  });

  it("offers a read-only account a look at the list, not its management", () => {
    signInWith(["shopping_lists:read"]);
    render(
      withRouter(
        <DashboardShoppingList
          activeShoppingList={{
            id: "list-1",
            name: "Weekly groceries",
            items: [],
          }}
          t={t}
        />,
      ),
    );

    expect(screen.getByRole("link", { name: /view all/i })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /manage/i })).toBeNull();
  });

  it("renders active shopping list name", () => {
    render(
      withRouter(
        <DashboardShoppingList
          activeShoppingList={{
            id: "list-1",
            name: "Weekly groceries",
            items: [],
          }}
          t={t}
        />,
      ),
    );
    expect(screen.getByText("Weekly groceries")).toBeInTheDocument();
  });

  it("shows how much of the list is already bought, as a count and a bar", () => {
    const { container } = render(
      withRouter(
        <DashboardShoppingList
          activeShoppingList={{
            id: "list-1",
            name: "Groceries",
            items: [
              buildShoppingListItem({ id: "i1", name: "Milk" }),
              buildShoppingListItem({
                id: "i2",
                name: "Bread",
                is_purchased: true,
              }),
              buildShoppingListItem({ id: "i3", name: "Eggs" }),
            ],
          }}
          t={t}
        />,
      ),
    );
    // One of three, not two of four: half of a list reads the same whichever
    // of bought and not bought gets counted.
    expect(screen.getByText("1/3")).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "1 of 3 bought" }),
    ).toBeInTheDocument();
    const fill = container.querySelector("[data-fill]") as HTMLElement;
    expect(parseFloat(fill.style.width)).toBeCloseTo(100 / 3, 3);
    expect(screen.getByRole("link", { name: "Groceries" })).toHaveAttribute(
      "href",
      "/shopping-lists/list-1",
    );
  });

  it("stops the bar at a readable length so the count sits beside it", () => {
    render(
      withRouter(
        <DashboardShoppingList
          activeShoppingList={{
            id: "list-1",
            name: "Groceries",
            items: [
              buildShoppingListItem({ id: "i1", name: "Milk" }),
              buildShoppingListItem({
                id: "i2",
                name: "Bread",
                is_purchased: true,
              }),
            ],
          }}
          t={t}
        />,
      ),
    );
    const bar = screen.getByRole("img", { name: "1 of 2 bought" });
    // An uncapped bar grows across the whole card, pushing the count to
    // its far edge, a screen away from the name it belongs to.
    expect(bar.parentElement).toHaveClass("sm:max-w-sm");
  });

  it("gives the name the room the bar does not need, and never cuts it", () => {
    render(
      withRouter(
        <DashboardShoppingList
          activeShoppingList={{
            id: "list-1",
            name: "Weekend barbecue for the whole family",
            items: [],
          }}
          t={t}
        />,
      ),
    );
    const name = screen.getByRole("link", { name: /Weekend barbecue/ });
    expect(name).not.toHaveClass("truncate");
    expect(name).not.toHaveClass("sm:w-40");
  });

  it("draws an empty bar for a list with nothing bought yet", () => {
    const { container } = render(
      withRouter(
        <DashboardShoppingList
          activeShoppingList={{
            id: "list-1",
            name: "Groceries",
            items: [buildShoppingListItem({ id: "i1", name: "Milk" })],
          }}
          t={t}
        />,
      ),
    );
    expect(screen.getByText("0/1")).toBeInTheDocument();
    expect(container.querySelector("[data-fill]")).toBeNull();
  });
});
