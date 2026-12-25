import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";

import { render, screen, waitFor, within } from "@/test/utils";
import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { withLanguage } from "@/test/mocks/i18n";
import { onePage } from "@/test/mocks/page";
import type { StorageLocation, StorageLocationSummary } from "@/types";

import { logger } from "@/utils/logger";
import { StorageProductsTab } from "./StorageProductsTab";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const storage = {
  id: "shelf-1",
  name: "Shelf 1",
  location_type: { behavior_mode: "STANDARD" },
} as unknown as StorageLocation;
const summary = {
  id: "shelf-1",
  name: "Shelf 1",
  full_path: "Shelf 1",
  direct_children_count: 0,
} as StorageLocationSummary;

function product(
  id: string,
  name: string,
  extra: Record<string, unknown> = {},
) {
  return {
    id,
    name,
    location_id: "shelf-1",
    category_id: null,
    quantity: "3",
    added_date: "2026-01-01",
    expiry_date: null,
    freeze_date: null,
    shelf_location: null,
    is_deleted: false,
    created_at: "2026-01-01T00:00:00",
    updated_at: "2026-01-01T00:00:00",
    ...extra,
  };
}

let shelfItems: ReturnType<typeof product>[];

afterEach(() => signOut());

beforeEach(() => {
  signInWith(["locations:read", "items:read", "items:write", "items:delete"]);
  shelfItems = [
    product("item-1", "Apple Juice", { category_id: "cat-1" }),
    product("item-2", "Loose screws"),
  ];
  server.use(
    http.get("/api/v1/locations/shelf-1/items", () =>
      HttpResponse.json(onePage(shelfItems)),
    ),
    http.get("/api/v1/categories", () =>
      HttpResponse.json(
        onePage([{ id: "cat-1", name: "Drinks", code: null, icon: null }]),
      ),
    ),
  );
});

function renderTab() {
  return render(
    <StorageProductsTab
      storage={storage}
      summary={summary}
      isArchived={false}
      canWriteItems
    />,
  );
}

const rowOf = (name: string) =>
  screen.getAllByText(name)[0].closest("tr") as HTMLElement;

type User = ReturnType<typeof userEvent.setup>;

/** Press the product's name in its row, and hand its card back. */
async function openCard(user: User, name: string) {
  await user.click(within(rowOf(name)).getByRole("link", { name }));
  return screen.findByRole("dialog", { name });
}

/** Take one unit off through the card and answer the amount it asks. */
async function removeThroughCard(
  user: User,
  name: string,
  words = { trigger: /^Remove 1/, confirm: /^Remove( 1.*)?$/ },
) {
  const card = await openCard(user, name);
  await user.click(within(card).getByRole("button", { name: words.trigger }));
  const dialog = await screen.findByRole("alertdialog");
  await user.click(within(dialog).getByRole("button", { name: words.confirm }));
}

/**
 * Removing one unit of a product and deleting it, through its card, are the
 * two writes on this tab. What the reader must be told differs by the answer — the last unit
 * gone, or how many remain — and a delete must wait for its confirmation.
 */
describe("StorageProductsTab — taking stock off the shelf", () => {
  it("says how much is left after one unit is consumed", async () => {
    let body: Record<string, unknown> = {};
    server.use(
      http.patch("/api/v1/items/item-1/consume", async ({ request }) => {
        body = (await request.json()) as typeof body;
        return HttpResponse.json({
          ...product("item-1", "Apple Juice"),
          quantity: "2",
          uom: { symbol: "pcs", rounding: 1 },
        });
      }),
    );
    const user = userEvent.setup();
    renderTab();

    await screen.findAllByText("Apple Juice");
    await removeThroughCard(user, "Apple Juice");
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Removed 1 pcs. — 2 pcs. left",
        expect.objectContaining({
          action: expect.objectContaining({ label: "Undo" }),
        }),
      ),
    );
    expect(body).toMatchObject({ quantity: 1, reason: "USED" });
  });

  it("says the product is used up when the last unit goes", async () => {
    server.use(
      http.patch("/api/v1/items/item-1/consume", () =>
        HttpResponse.json({
          ...product("item-1", "Apple Juice"),
          quantity: "0",
        }),
      ),
    );
    const user = userEvent.setup();
    renderTab();

    await screen.findAllByText("Apple Juice");
    await removeThroughCard(user, "Apple Juice");
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Product has been used up",
        expect.objectContaining({
          action: expect.objectContaining({ label: "Undo" }),
        }),
      ),
    );
  });

  it("passes on why a consume was refused", async () => {
    // The card logs the refusal it then says.
    vi.spyOn(logger, "error").mockImplementation(() => {});
    server.use(
      http.patch("/api/v1/items/item-1/consume", () =>
        HttpResponse.json({ detail: "Nothing left to take" }, { status: 400 }),
      ),
    );
    const user = userEvent.setup();
    renderTab();

    await screen.findAllByText("Apple Juice");
    await removeThroughCard(user, "Apple Juice");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Nothing left to take",
    );
    expect(toast.success).not.toHaveBeenCalled();
  });

  // With nothing readable from the server the question has its own words, in
  // the reader's language.
  it("says in the reader's language that the removal failed", async () => {
    // The card logs the refusal it then says.
    vi.spyOn(logger, "error").mockImplementation(() => {});
    server.use(
      http.patch("/api/v1/items/item-1/consume", () =>
        HttpResponse.json({}, { status: 500 }),
      ),
    );
    const user = userEvent.setup();
    await withLanguage("pl", async () => {
      renderTab();

      await screen.findAllByText("Apple Juice");
      await removeThroughCard(user, "Apple Juice", {
        trigger: /^Zdejmij 1/,
        confirm: /^Zdejmij( 1.*)?$/,
      });
      expect(await screen.findByRole("alert")).toHaveTextContent(
        /Nie udało się/,
      );
    });
  });

  it("deletes a product only after the confirmation", async () => {
    const deleted = vi.fn();
    let deletedWith: unknown;
    server.use(
      http.delete("/api/v1/items/item-2", async ({ request }) => {
        deletedWith = await request.json();
        deleted();
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    renderTab();

    await screen.findAllByText("Loose screws");
    const card = await openCard(user, "Loose screws");
    await user.click(within(card).getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("alertdialog");
    // Same question as the products list: no reason, no delete.
    expect(
      within(dialog).getByRole("button", { name: "Delete" }),
    ).toBeDisabled();
    expect(deleted).not.toHaveBeenCalled();
    await user.selectOptions(
      within(dialog).getByTestId("deletion-reason"),
      "EXPIRED",
    );
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(deleted).toHaveBeenCalledTimes(1));
    expect(deletedWith).toMatchObject({ reason: "EXPIRED" });
  });
});

/**
 * A category filter that outlives its last product would show an empty
 * shelf that is not empty. The tab switches it off and says why.
 */
describe("StorageProductsTab — the category filter", () => {
  it("narrows to the chosen category, and lets go of it when the category leaves the shelf", async () => {
    server.use(
      http.delete("/api/v1/items/item-1", () => {
        shelfItems = shelfItems.filter((item) => item.id !== "item-1");
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    renderTab();

    await screen.findAllByText("Loose screws");
    await user.click(screen.getByRole("button", { name: /Drinks/ }));
    await waitFor(() =>
      expect(screen.queryAllByText("Loose screws")).toHaveLength(0),
    );

    const card = await openCard(user, "Apple Juice");
    await user.click(within(card).getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.selectOptions(
      within(dialog).getByTestId("deletion-reason"),
      "EXPIRED",
    );
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(
        "The category filter was switched off — nothing on this shelf is in it any more",
      ),
    );
    expect((await screen.findAllByText("Loose screws")).length).toBeGreaterThan(
      0,
    );
  });
});
