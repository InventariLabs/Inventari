import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi } from "vitest";
import { serveLocations } from "@/test/serveLocations";
import { withLanguage } from "@/test/mocks/i18n";
import type { StorageLocationNode } from "@/types";
import type { StorageComposition } from "@/modules/inventory/hooks/useDashboardAttention";
import DashboardStorages from "./DashboardStorages";

function zone(
  id: string,
  name: string,
  count: number,
  childrenCount = 0,
): StorageLocationNode {
  return {
    id,
    name,
    parent_id: null,
    usage: "internal",
    location_type_id: null,
    short_code: null,
    context_tag: null,
    items_count: count,
    subtree_items_count: count,
    children_count: childrenCount,
    children: [],
  };
}

const zones = [
  zone("freezer", "Basement freezer", 52, 4),
  zone("shelf", "Laundry shelf", 6, 1),
  zone("kitchen", "Kitchen", 0),
];

function comp(
  zoneId: string,
  count: number,
  s: Partial<StorageComposition["segments"]> = {},
): StorageComposition {
  const segments = { bad: 0, warn: 0, low: 0, ok: 0, ...s };
  segments.ok = count - segments.bad - segments.warn - segments.low;
  return { zoneId, count, segments };
}

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
  >
    <MemoryRouter>{children}</MemoryRouter>
  </QueryClientProvider>
);

function renderCard(
  composition: StorageComposition[],
  storageZones: StorageLocationNode[] = zones,
  props: Partial<Parameters<typeof DashboardStorages>[0]> = {},
) {
  return render(
    <DashboardStorages
      storageZones={storageZones}
      composition={composition}
      {...props}
    />,
    { wrapper },
  );
}

function tileOf(name: string) {
  return screen.getByText(name).closest("li") as HTMLElement;
}

describe("DashboardStorages", () => {
  const composition = [
    comp("freezer", 52, { warn: 1, low: 2 }),
    comp("shelf", 6),
    comp("kitchen", 0),
  ];

  it("draws each place as a card-radius tile whose whole surface opens it", () => {
    renderCard(composition);
    const tile = tileOf("Basement freezer");
    const link = within(tile).getByRole("link");
    expect(link).toHaveAttribute("href", "/inventory/locations/freezer");
    expect(link).toContainElement(tile.querySelector(".bg-surface-card"));
    expect(tile.querySelector(".bg-surface-card")?.className).toContain(
      "rounded-xl",
    );
    expect(within(tile).getByText("52")).toBeInTheDocument();
    expect(within(tile).getByText("4 locations")).toBeInTheDocument();
  });

  it("lays out one column on a phone, two on md and three from lg", () => {
    const { container } = renderCard(composition);
    const grid = container.querySelector("ul.grid") as HTMLElement;
    expect(grid.className).toContain("grid-cols-1");
    expect(grid.className).toContain("md:grid-cols-2");
    expect(grid.className).toContain("lg:grid-cols-3");
  });

  it("keeps the heading and controls outside the tiles' frames", () => {
    renderCard(composition);
    const heading = screen.getByRole("heading", { name: "My locations" });
    expect(heading.closest(".bg-surface-card")).toBeNull();
    const header = heading.parentElement as HTMLElement;
    const legend = within(header).getByRole("list", { name: /legend/i });
    expect(within(legend).getByText(/expiring/i)).toBeInTheDocument();
    expect(within(legend).getByText(/low stock/i)).toBeInTheDocument();
    expect(within(legend).queryByText(/in order/i)).toBeNull();
    expect(
      within(header).getByRole("link", { name: "View all" }),
    ).toHaveAttribute("href", "/inventory/locations");
  });

  it("shows only the non-zero causes as coloured squares with counts", () => {
    renderCard([
      comp("freezer", 6, { bad: 1, warn: 2, low: 3 }),
      comp("shelf", 6),
    ]);
    const tile = tileOf("Basement freezer");
    const segments = [...tile.querySelectorAll("[data-segment]")];
    expect(segments.map((s) => s.getAttribute("data-segment"))).toEqual([
      "bad",
      "warn",
      "low",
    ]);
    expect(segments.map((s) => s.textContent?.trim())).toEqual(["1", "2", "3"]);
    expect(segments[0].querySelector("span")?.className).toContain(
      "bg-red-500",
    );
    expect(segments[1].querySelector("span")?.className).toContain(
      "bg-amber-400",
    );
    expect(segments[2].querySelector("span")?.className).toContain(
      "bg-blue-400",
    );

    const shelf = tileOf("Laundry shelf");
    expect(shelf.querySelectorAll("[data-segment]")).toHaveLength(0);
    expect(within(shelf).getByText("In order")).toBeInTheDocument();
  });

  it("says in words what the markers show in colour", () => {
    renderCard(composition);
    const marker = within(tileOf("Basement freezer")).getByRole("img");
    expect(marker).toHaveAccessibleName("1 expiring, 2 low stock");
  });

  it("names the expired records in the tile's label, not only the expiring", () => {
    renderCard([comp("freezer", 5, { bad: 1, warn: 2 }), comp("shelf", 6)]);
    const tile = tileOf("Basement freezer");
    expect(within(tile).getByRole("img")).toHaveAccessibleName(
      "1 expired, 2 expiring",
    );
  });

  it("says what the number on a tile counts, once", () => {
    renderCard(
      [comp("freezer", 4, { bad: 1 }), comp("shelf", 1)],
      [
        zone("freezer", "Basement freezer", 4),
        zone("shelf", "Laundry shelf", 1),
      ],
    );
    const tile = tileOf("Basement freezer");
    expect(tile).toHaveTextContent("4 on the product list");
    // The markers do not repeat the count to a screen reader.
    expect(within(tile).getByRole("img")).toHaveAccessibleName("1 expired");
    const shelf = tileOf("Laundry shelf");
    expect(shelf).toHaveTextContent("1 on the product list");
    expect(within(shelf).queryByRole("img")).toBeNull();
  });

  it("names two places of one name by their paths", async () => {
    serveLocations([
      { id: "cellar", name: "Cellar", parent_id: null },
      { id: "garage", name: "Garage", parent_id: null },
      { id: "r1", name: "Rack R-1", parent_id: "cellar" },
      { id: "r2", name: "Rack R-1", parent_id: "garage" },
    ]);
    renderCard(
      [comp("r1", 4), comp("r2", 2), comp("shelf", 6)],
      [
        zone("r1", "Rack R-1", 4),
        zone("r2", "Rack R-1", 2),
        zone("shelf", "Laundry shelf", 6),
      ],
    );

    expect(await screen.findByText("Cellar › Rack R-1")).toBeInTheDocument();
    expect(screen.getByText("Garage › Rack R-1")).toBeInTheDocument();
    // A name only one place has is said as it is.
    expect(screen.getByText("Laundry shelf")).toBeInTheDocument();
  });

  it("opens the place the whole tile names", () => {
    renderCard(composition);
    expect(
      within(tileOf("Basement freezer")).getByRole("link"),
    ).toHaveAttribute("href", "/inventory/locations/freezer");
  });

  it("draws no markers for an empty zone, but still shows its zero", () => {
    renderCard(composition);
    const tile = tileOf("Kitchen");
    expect(tile.querySelectorAll("[data-segment]")).toHaveLength(0);
    expect(within(tile).getByText("0")).toBeInTheDocument();
    // An empty place holds nothing that could be in order.
    expect(within(tile).getByText("No products")).toBeInTheDocument();
    expect(within(tile).queryByText("In order")).toBeNull();
  });

  it("does not call a place in order while its composition has not arrived", () => {
    renderCard([], [zone("freezer", "Basement freezer", 52)]);
    const tile = tileOf("Basement freezer");
    expect(within(tile).queryByText("In order")).toBeNull();
    expect(tile.querySelectorAll("[data-segment]")).toHaveLength(0);
  });

  it("links the section to the storages list", () => {
    renderCard(composition);
    expect(
      screen
        .getAllByRole("link")
        .some((l) => l.getAttribute("href") === "/inventory/locations"),
    ).toBe(true);
  });

  it("shows at most six zones and leaves the rest to the storages list", () => {
    const many = Array.from({ length: 10 }, (_, i) =>
      zone(`z-${i}`, `Zone ${i}`, i),
    );
    renderCard(
      many.map((z) => comp(z.id, z.subtree_items_count)),
      many,
    );
    expect(screen.getByText("Zone 0")).toBeInTheDocument();
    expect(screen.getByText("Zone 5")).toBeInTheDocument();
    expect(screen.queryByText("Zone 6")).toBeNull();
  });

  it("counts the products of a zone with no sublocations", () => {
    // A tile with no children still shows its records rather than stopping at
    // "No locations".
    renderCard([comp("shelf", 6)], [zone("shelf", "Laundry shelf", 6)]);
    const tile = tileOf("Laundry shelf");
    expect(within(tile).getByText("6")).toBeInTheDocument();
    expect(within(tile).getByText("0 locations")).toBeInTheDocument();
    expect(tile).toHaveTextContent("6 on the product list");
    expect(tile).not.toHaveTextContent(/no locations/i);
  });

  it("inflects every count in a language with more than two plural forms", async () => {
    const hall: StorageLocationNode = {
      ...zone("hall", "Hala", 5, 2),
      items_count: 0,
      children: [zone("a", "A", 2), zone("b", "B", 3)],
    };
    await withLanguage("pl", () => {
      renderCard([comp("hall", 5, { warn: 2 })], [hall]);
      const tile = tileOf("Hala");
      expect(tile).toHaveTextContent("2 miejsca");
      expect(within(tile).getByText("2")).toBeInTheDocument();
      expect(tile).toHaveTextContent("5 na liście produktów");
      expect(within(tile).getByRole("img")).toHaveAccessibleName("2 wygasają");
    });
  });

  it("shows a loading skeleton without claiming a place is in order", () => {
    renderCard([], zones, { loading: true });
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByText("In order")).toBeNull();
    expect(screen.queryByRole("link", { name: /Basement freezer/ })).toBeNull();
  });

  it("offers to add the first storage in place when there is none", () => {
    renderCard([], []);

    expect(screen.queryByRole("list")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Create location" }),
    ).toBeInTheDocument();
  });

  it("keeps every link inside the module shell", () => {
    renderCard(composition);
    for (const link of screen.getAllByRole("link")) {
      expect(link.getAttribute("href")).toMatch(/^\/inventory\//);
    }
  });
});

describe("DashboardStorages — the storages did not arrive", () => {
  it("says so with a retry instead of inviting the reader to add the first storage", () => {
    const onRetry = vi.fn();
    render(
      <DashboardStorages
        storageZones={[]}
        composition={[]}
        loadFailed
        onRetry={onRetry}
      />,
      { wrapper },
    );

    expect(screen.getByRole("alert")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
