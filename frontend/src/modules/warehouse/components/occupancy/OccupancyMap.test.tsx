import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@/test/utils";
import i18n from "@/i18n/config";
import { entry, shelfNode } from "@/test/factories/occupancy";
import { OccupancyMap } from "./OccupancyMap";

function renderPicked(entries: ReturnType<typeof entry>[]) {
  const shelf = shelfNode("A1", "Hall", 1, 0, entries);
  render(
    <OccupancyMap
      nodes={[shelf]}
      byId={new Map([[shelf.location_id, shelf]])}
      hits={null}
      pickedId={shelf.location_id}
      pickedEntries={entries}
      pickedFailure={undefined}
      onPick={vi.fn()}
      onOpenSettings={vi.fn()}
    />,
  );
}

describe("OccupancyMap", () => {
  afterEach(async () => {
    await act(() => i18n.changeLanguage("en"));
  });

  it("counts each card as the list counts its location", () => {
    const summary = (shelves: number) => ({
      shelves,
      with_limit: 0,
      full: 0,
      over: 0,
      empty: shelves,
      average_fill: null,
    });
    // A cold store with one shelf of its own and a fridge that holds goods
    // itself besides its two shelves.
    const room = {
      ...shelfNode("Cold", "Hall", 0, 0, []),
      parent_id: null,
      has_children: true,
      cell: null,
      summary: summary(4),
    };
    const fridge = {
      ...shelfNode("Fridge", "Cold", 1, 0, []),
      has_children: true,
      summary: summary(3),
    };
    const nodes = [
      room,
      fridge,
      shelfNode("Top", "Fridge", 2, 0, []),
      shelfNode("Bottom", "Fridge", 2, 0, []),
      shelfNode("Bench", "Cold", 1, 0, []),
    ];
    render(
      <OccupancyMap
        nodes={nodes}
        byId={new Map(nodes.map((node) => [node.location_id, node]))}
        hits={null}
        pickedId={null}
        pickedEntries={undefined}
        pickedFailure={undefined}
        onPick={vi.fn()}
        onOpenSettings={vi.fn()}
      />,
    );

    const cards = screen.getAllByRole("region");
    expect(cards.map((card) => card.getAttribute("aria-label"))).toEqual([
      "Cold",
      "Fridge",
    ]);
    expect(cards[0]).toHaveTextContent(
      "4 locations · 0 with a limit · 3 of them in locations inside",
    );
    expect(within(cards[0]).getAllByRole("button")).toHaveLength(1);
    expect(cards[1]).toHaveTextContent("3 locations · 0 with a limit");
    expect(cards[1]).not.toHaveTextContent("inside");
    expect(within(cards[1]).getAllByRole("button")).toHaveLength(3);
  });

  it("names a product's unit in the reader's language, with and without a limit", async () => {
    await act(() => i18n.changeLanguage("pl"));
    renderPicked([entry("Rice", "10", "50"), entry("Beans", "4", null)]);

    expect(screen.getByText(/10 z 50 szt\./)).toBeInTheDocument();
    expect(screen.getByText("4 szt.")).toBeInTheDocument();
    expect(screen.queryByText(/pcs/)).not.toBeInTheDocument();
  });

  it("names a search hit's unit in the reader's language", async () => {
    await act(() => i18n.changeLanguage("pl"));
    const shelf = shelfNode("A1", "Hall", 1, 0, [entry("Rice", "10", "50")]);
    render(
      <OccupancyMap
        nodes={[shelf]}
        byId={new Map([[shelf.location_id, shelf]])}
        hits={
          new Map([
            [
              "A1",
              [
                {
                  productId: "p-Rice",
                  name: "Rice",
                  quantity: "10",
                  unit: "pcs",
                },
              ],
            ],
          ])
        }
        pickedId={null}
        pickedEntries={undefined}
        pickedFailure={undefined}
        onPick={vi.fn()}
        onOpenSettings={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("button", { name: "A1: zajęte w 20% · 10 szt." }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/pcs/)).not.toBeInTheDocument();
  });
});
