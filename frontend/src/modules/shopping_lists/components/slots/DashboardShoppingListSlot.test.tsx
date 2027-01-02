/** What the shopping lists draw on the inventory's start page, in both its layouts. */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { signInWith, signOut } from "@/test/auth";
import { buildShoppingListItem } from "@/test/factories/shoppingList";
import { onePage } from "@/test/mocks/page";
import { server } from "@/test/mocks/server";
import { withModules } from "@/test/moduleList";
import { gate, settle } from "@/test/time";
import { renderRouted } from "@/test/utils";
import DashboardShoppingListSlot from "./DashboardShoppingListSlot";

const list = {
  id: "list-1",
  name: "Saturday",
  status: "active",
  items: [
    buildShoppingListItem({ id: "i1", name: "Milk", is_purchased: true }),
    buildShoppingListItem({ id: "i2", name: "Bread" }),
  ],
};
const peas = {
  item_id: "peas",
  name: "Frozen peas",
  quantity: 1,
  priority: 0,
  source: "low_stock",
};

function serve({ lists = [list] as object[], suggestions = [peas] } = {}) {
  server.use(
    http.get("/api/v1/shopping-lists", () => HttpResponse.json(onePage(lists))),
    http.get("/api/v1/shopping-lists/suggestions", () =>
      HttpResponse.json({ suggestions, already_listed_count: 0 }),
    ),
    http.get("/api/v1/shopping-lists/:id", ({ params }) =>
      params.id === "suggestions" ? undefined : HttpResponse.json(list),
    ),
  );
}

const showTile = () =>
  renderRouted(<DashboardShoppingListSlot data={{ layout: "tile" }} />);

describe("the shopping lists on the inventory's start page", () => {
  beforeEach(() => {
    withModules("shopping_lists");
    signInWith(["shopping_lists:read", "shopping_lists:write"]);
  });
  afterEach(signOut);

  it("shows in its tile the active list and the way to what runs short", async () => {
    const user = userEvent.setup();
    serve();
    showTile();

    expect(await screen.findByText("Saturday")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Manage" })).toHaveAttribute(
      "href",
      "/shopping-lists",
    );
    await user.click(
      await screen.findByRole("button", { name: "Review what to reorder" }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Review Suggestions" }),
    ).toBeInTheDocument();
    await settle();
  });

  it.each([
    ["the list", [list], "Saturday"],
    ["the way to a first list", [], "No active shopping lists"],
  ])("keeps the reordering in one frame with %s", async (_, lists, text) => {
    serve({ lists });
    showTile();

    const frame = (await screen.findByText(text)).closest<HTMLElement>(
      ".border",
    )!;
    expect(
      await within(frame).findByRole("button", {
        name: "Review what to reorder",
      }),
    ).toBeInTheDocument();
    await settle();
  });

  it("says in its tile that there is no list, once the answer is in", async () => {
    const answer = gate();
    serve({ lists: [], suggestions: [] });
    server.use(
      http.get("/api/v1/shopping-lists", async () => {
        await answer.promise;
        return HttpResponse.json(onePage([]));
      }),
    );
    const { container } = showTile();

    await waitFor(() =>
      expect(container.querySelector('[aria-busy="true"]')).not.toBeNull(),
    );
    expect(screen.queryByText("No active shopping lists")).toBeNull();
    answer.open();
    expect(
      await screen.findByText("No active shopping lists"),
    ).toBeInTheDocument();
    await settle();
  });

  it("says in its tile that the list did not arrive, and asks again", async () => {
    const user = userEvent.setup();
    serve({ suggestions: [] });
    server.use(
      http.get(
        "/api/v1/shopping-lists",
        () => new HttpResponse(null, { status: 500 }),
        { once: true },
      ),
    );
    showTile();

    const retry = await screen.findByRole("button", { name: /try again/i });
    expect(screen.queryByText("No active shopping lists")).toBeNull();
    await user.click(retry);
    expect(await screen.findByText("Saturday")).toBeInTheDocument();
    await settle();
  });

  it("offers a reader without the write right the list and no reordering", async () => {
    signInWith(["shopping_lists:read"]);
    serve();
    showTile();

    expect(await screen.findByText("Saturday")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View all" })).toBeInTheDocument();
    await settle();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("draws the card without the reordering beside the recent moves", async () => {
    serve();
    renderRouted(<DashboardShoppingListSlot data={{}} />);

    expect(await screen.findByText("Saturday")).toBeInTheDocument();
    await settle();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
