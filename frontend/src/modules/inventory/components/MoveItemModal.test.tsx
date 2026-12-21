import { render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MoveItemModal } from "./MoveItemModal";
import { server } from "@/test/mocks/server";
import { http, HttpResponse } from "msw";
import { buildItem, buildItemTemplate } from "@/test/factories/item";
import { withLanguage } from "@/test/mocks/i18n";
import { toast } from "sonner";
import { keepsUntil } from "@/module-sdk";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

// The two lists a move can be offered: the form's picker asks without the
// module-owned locations, the raw list carries them too.
const internalShelf = {
  id: "loc-internal",
  name: "Cold Storage",
  parent_id: null,
  is_leaf: true,
  usage: "internal",
  location_type: { icon: "Snowflake" },
};
const moduleRack = {
  id: "loc-rack",
  name: "Server Rack A",
  parent_id: null,
  is_leaf: true,
  usage: "internal",
  context_tag: "equipment",
  location_type: { icon: "Server" },
};
// A location with sublocations under it: the API says so with is_leaf.
const garageWithShelves = {
  id: "loc-garage",
  name: "Garage",
  parent_id: null,
  is_leaf: false,
  usage: "internal",
  location_type: { icon: "Warehouse" },
};
const currentSpot = {
  id: "loc-home",
  name: "Home Shelf",
  parent_id: null,
  is_leaf: true,
  usage: "internal",
  context_tag: "equipment",
  location_type: { icon: "Package" },
};
const consumedVirtual = {
  id: "loc-consumed",
  name: "Consumed (Virtual)",
  parent_id: null,
  is_leaf: true,
  usage: "customer",
  location_type: { icon: "Package" },
};

// A food-behaviour location carries the tag "food" — a kind of place, not a
// module, so there is nobody to name on a badge. It sits two levels down so
// the picker has a path to caption it with.
const foodFridge = {
  id: "loc-fridge",
  name: "Fridge A - Top Shelf",
  parent_id: "loc-internal",
  full_path: "Cold Storage › Fridge A - Top Shelf",
  is_leaf: true,
  usage: "internal",
  context_tag: "food",
  location_type: { icon: "Snowflake" },
};

const item = buildItem({
  id: "item-1",
  name: "Butter",
  quantity: "1",
  location_id: "loc-home",
});

// What the endpoint answers: a search is the offered set (a stock flow's ask
// leaves the module's places out), naming by id reaches every place.
function mockStorages() {
  const everything = [
    internalShelf,
    moduleRack,
    garageWithShelves,
    currentSpot,
    foodFridge,
    consumedVirtual,
  ];
  const offered = [internalShelf, foodFridge, garageWithShelves];
  server.use(
    http.get("/api/v1/locations", ({ request }) => {
      const params = new URL(request.url).searchParams;
      const ids = params.getAll("ids");
      const needle = (params.get("q") ?? "").toLowerCase();
      const pool = ids.length
        ? everything.filter((row) => ids.includes(row.id))
        : params.get("exclude_module_contexts")
          ? offered
          : everything;
      const rows = pool.filter((row) =>
        row.name.toLowerCase().includes(needle),
      );
      return HttpResponse.json({
        items: rows,
        total: rows.length,
        limit: Number(params.get("limit") ?? 50),
        offset: 0,
        has_more: false,
      });
    }),
  );
}

const renderModal = (record = item) => {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MoveItemModal item={record} onClose={vi.fn()} onSuccess={vi.fn()} />
    </QueryClientProvider>,
  );
};

describe("MoveItemModal — one question, one answer", () => {
  beforeEach(() => {
    mockStorages();
  });

  it("offers the form's scope, not the raw list", async () => {
    const user = userEvent.setup();
    renderModal();
    // The trigger's accessible name gets hidden from role queries while the
    // Radix sheet around it is open — match the visible value instead.
    const trigger = (await screen.findByText("Home Shelf")).closest(
      "button",
    ) as HTMLButtonElement;
    expect(trigger).not.toBeNull();

    await user.click(trigger);

    // The module rack the raw list would have offered — butter on a server
    // shelf — is not in the picker; the internal shelf is.
    expect(await screen.findByText("Garage")).toBeInTheDocument();
    expect(screen.getAllByText("Cold Storage").length).toBeGreaterThan(0);
    expect(screen.queryByText("Server Rack A")).not.toBeInTheDocument();
    // The place the item stands in stays selectable (keepId) — trigger and
    // option both show it once the panel is open.
    expect(screen.getAllByText("Home Shelf").length).toBeGreaterThan(0);
  });

  it("offers a location that has sublocations under it (ADR-018)", async () => {
    const user = userEvent.setup();
    renderModal();
    const trigger = (await screen.findByText("Home Shelf")).closest(
      "button",
    ) as HTMLButtonElement;

    await user.click(trigger);

    // "Leaf" does not decide this. It cannot: a shelf stops being one the
    // moment somebody puts a box under it, and the thing already on it would
    // vanish from the picker that moves it.
    expect(await screen.findByText("Garage")).toBeInTheDocument();
  });

  it("says whose a module-owned location is, like the other pickers do", async () => {
    // Seven pickers of the eight badge them; this sheet showed the same
    // locations bare — and it is the window where somebody decides where the
    // goods go. The item's own shelf is module-owned and stays selectable, so
    // the sheet offers one whether or not the organization mixes lists.
    const user = userEvent.setup();
    renderModal();
    const trigger = (await screen.findByText("Home Shelf")).closest(
      "button",
    ) as HTMLButtonElement;

    await user.click(trigger);

    expect(
      await screen.findByText("Module: Equipment Tracking"),
    ).toBeInTheDocument();
  });

  it("says how much of the record moves", async () => {
    renderModal(
      buildItem({
        id: "item-1",
        name: "Butter",
        quantity: "7",
        location_id: "loc-home",
      }),
    );

    expect(await screen.findByText(/All of it moves: 7/)).toBeInTheDocument();
  });

  it("refuses a move that changes nothing", async () => {
    renderModal();
    await screen.findByText("Home Shelf");
    // Move without changing the choice is a no-op — the button knows it.
    const moveButton = screen.getByRole("button", { name: /^move$/i });
    expect(moveButton).toBeDisabled();
  });

  it("opens on no choice for a used-up record, not naming the system place", async () => {
    const askedIds: string[] = [];
    server.use(
      http.get("/api/v1/locations", ({ request }) => {
        const params = new URL(request.url).searchParams;
        const ids = params.getAll("ids");
        askedIds.push(...ids);
        const rows = ids.length
          ? [consumedVirtual].filter((row) => ids.includes(row.id))
          : [];
        return HttpResponse.json({
          items: rows,
          total: rows.length,
          limit: 50,
          offset: 0,
          has_more: false,
        });
      }),
    );
    const usedUp = buildItem({
      id: "item-used-up",
      name: "Butter",
      quantity: "0",
      location_id: "loc-consumed",
    });
    renderModal(usedUp);

    await waitFor(() => expect(askedIds).toContain("loc-consumed"));
    await waitFor(() =>
      expect(screen.getByRole("combobox")).toHaveTextContent(
        "Select location…",
      ),
    );
    expect(screen.queryByText("Consumed (Virtual)")).not.toBeInTheDocument();
    expect(
      screen.getByText("Choose a new location for Butter."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/0 pcs/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^move$/i })).toBeDisabled();
  });

  it("moves a record holding nothing without naming zero pieces", async () => {
    let sent: Record<string, unknown> | null = null;
    server.use(
      http.patch("/api/v1/items/item-1/move", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(item);
      }),
    );
    const user = userEvent.setup();
    renderModal(
      buildItem({
        id: "item-1",
        name: "Butter",
        quantity: "0",
        location_id: "loc-home",
      }),
    );

    expect(
      await screen.findByText("Choose a new location for Butter."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/All of it moves/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/0 pcs/i)).not.toBeInTheDocument();

    const trigger = (await screen.findByText("Home Shelf")).closest(
      "button",
    ) as HTMLButtonElement;
    await user.click(trigger);
    await user.click(await screen.findByText("Garage"));
    await user.click(screen.getByRole("button", { name: /^move$/i }));

    await waitFor(() => expect(sent).not.toBeNull());
    expect(sent).toMatchObject({ to_location_id: "loc-garage" });
    expect(toast.success).toHaveBeenCalledWith("Moved Butter");
  });

  it("asks with the searchable picker, not a bare select", async () => {
    const user = userEvent.setup();
    renderModal();
    const trigger = (await screen.findByText("Home Shelf")).closest(
      "button",
    ) as HTMLButtonElement;

    await user.click(trigger);
    expect(await screen.findByPlaceholderText(/search/i)).toBeInTheDocument();
  });

  it("titles a nested location with its own name and captions it with the path", async () => {
    // The whole path as the title lost its end to the clip on a phone — the
    // end being the only part that tells two shelves apart.
    const user = userEvent.setup();
    renderModal();
    const trigger = (await screen.findByText("Home Shelf")).closest(
      "button",
    ) as HTMLButtonElement;

    await user.click(trigger);

    const title = await screen.findByText("Fridge A - Top Shelf");
    expect(title).toBeInTheDocument();
    // The caption is the way to the place — the places above it, not the
    // place again.
    expect(title.closest("button")).toHaveTextContent(
      "Fridge A - Top ShelfCold Storage",
    );
  });

  it("does not claim a module owns a location whose tag is not a module", async () => {
    // "food" is stamped on EXPIRY/FREEZING locations by the backend; no
    // module has that name, and the badge must not print the raw tag.
    const user = userEvent.setup();
    renderModal();
    const trigger = (await screen.findByText("Home Shelf")).closest(
      "button",
    ) as HTMLButtonElement;

    await user.click(trigger);
    await screen.findByText("Fridge A - Top Shelf");

    expect(screen.queryByText(/Module: food/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/food/i)).not.toBeInTheDocument();
  });
  // The toast's own words when the server says nothing readable: they stayed
  // English on a Polish screen.
  it("says in the reader's language that the move failed", async () => {
    server.use(
      http.patch("/api/v1/items/item-1/move", () =>
        HttpResponse.json({}, { status: 500 }),
      ),
    );
    const user = userEvent.setup();
    await withLanguage("pl", async () => {
      renderModal();
      const trigger = (await screen.findByText("Home Shelf")).closest(
        "button",
      ) as HTMLButtonElement;
      await user.click(trigger);
      await user.click(await screen.findByText("Garage"));
      await user.click(screen.getByRole("button", { name: /^przenieś$/i }));

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          "Nie udało się przenieść produktu. Spróbuj ponownie.",
        ),
      );
    });
  });
});

describe("MoveItemModal — into a freezer", () => {
  const freezer = {
    id: "loc-freezer",
    name: "Chest Freezer",
    parent_id: null,
    is_leaf: true,
    usage: "internal",
    location_type: { icon: "Snowflake", behavior_mode: "FREEZING" },
  };
  const shelf = {
    id: "loc-shelf",
    name: "Larder",
    parent_id: null,
    is_leaf: true,
    usage: "internal",
    location_type: { icon: "Package", behavior_mode: "NONE" },
  };
  const mince = (frozenDays: number | null) =>
    buildItem({
      id: "item-2",
      name: "Mince",
      quantity: "1",
      location_id: "loc-shelf",
      template: buildItemTemplate({
        id: "t-mince",
        name: "Mince",
        frozen_shelf_life_days: frozenDays,
      }),
    });

  let sent: Record<string, unknown> | null;
  beforeEach(() => {
    sent = null;
    server.use(
      http.get("/api/v1/locations", ({ request }) => {
        const rows = [freezer, shelf];
        const ids = new URL(request.url).searchParams.getAll("ids");
        const items = ids.length
          ? rows.filter((row) => ids.includes(row.id))
          : rows;
        return HttpResponse.json({
          items,
          total: items.length,
          limit: 50,
          offset: 0,
          has_more: false,
        });
      }),
      http.patch("/api/v1/items/:id/move", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(mince(90));
      }),
    );
  });

  const moveInto = async (record: ReturnType<typeof mince>) => {
    const user = userEvent.setup();
    const qc = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    render(
      <QueryClientProvider client={qc}>
        <MoveItemModal item={record} onClose={vi.fn()} onSuccess={vi.fn()} />
      </QueryClientProvider>,
    );
    const trigger = (await screen.findByText("Larder")).closest(
      "button",
    ) as HTMLButtonElement;
    await user.click(trigger);
    await user.click(await screen.findByText("Chest Freezer"));
    return user;
  };

  it("proposes the frozen date from the card and sends it with the move", async () => {
    const user = await moveInto(mince(90));

    expect(
      await screen.findByText(/how long the product keeps frozen: 90 days/i),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^move$/i }));

    await vi.waitFor(() => expect(sent).not.toBeNull());
    expect(sent).toMatchObject({
      to_location_id: "loc-freezer",
      expiry_date: keepsUntil(90),
    });
  });

  it("proposes nothing for a card without frozen days", async () => {
    const user = await moveInto(mince(null));

    await screen.findAllByText("Chest Freezer");
    expect(screen.queryByText(/keeps frozen/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^move$/i }));

    await vi.waitFor(() => expect(sent).not.toBeNull());
    expect(sent).toEqual({ to_location_id: "loc-freezer" });
  });
});
