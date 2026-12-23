import "@/modules/shopping_lists/module";
import "@/modules/nutrition/module";
import "@/modules/announcements/module";
import React from "react";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { ModulesProvider } from "@/contexts/ModulesContext";
import InventoryDashboard from "../pages/InventoryDashboard";
import { settle } from "@/test/time";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <ModulesProvider>
        <MemoryRouter>{children}</MemoryRouter>
      </ModulesProvider>
    </QueryClientProvider>
  );
};

/**
 * Two assets once produced a "2 products" tile above a list reading "0
 * results": the stats overview counts every item in every internal
 * location, while the products list hides what a vertical module owns. The
 * count in the attention card's status line has to be the list's own, and
 * it counts products: one product held in two places is one.
 */
const moves = () =>
  http.get("*/stock-moves", () =>
    HttpResponse.json({
      items: [],
      total: 0,
      offset: 0,
      limit: 5,
      has_more: false,
    }),
  );

const totals = (
  products: number,
  records = products,
  seen?: (params: URLSearchParams) => void,
) =>
  http.get("/api/v1/items/aggregates", ({ request }) => {
    seen?.(new URL(request.url).searchParams);
    return HttpResponse.json({
      count: records,
      product_count: products,
      total_weight: 0,
      total_value: 0,
    });
  });

describe("the product count on the inventory start screen", () => {
  it("counts what the list will show, not every item in storage", async () => {
    let askedToHideModuleData: string | null = null;
    server.use(
      moves(),
      http.get("/api/v1/stats/overview", () =>
        HttpResponse.json({ total_items: 7 }),
      ),
      totals(5, 5, (p) => {
        askedToHideModuleData = p.get("exclude_module_contexts");
      }),
    );

    render(<InventoryDashboard />, { wrapper: createWrapper() });

    expect(await screen.findByText(/^In all: 5 products/)).toBeInTheDocument();
    expect(screen.queryByText(/^In all: 7/)).toBeNull();
    expect(askedToHideModuleData).toBe("true");
    await settle();
  });

  it("counts one product held as two records as one product", async () => {
    server.use(moves(), totals(1, 2));

    render(<InventoryDashboard />, { wrapper: createWrapper() });

    expect(await screen.findByText(/^In all: 1 product$/)).toBeInTheDocument();
    expect(screen.queryByText(/\brecords?\b/)).toBeNull();
    await settle();
  });

  it("says the products lie only in the places that hold some", async () => {
    const place = (id: string, name: string, holds: number) => ({
      id,
      name,
      parent_id: null,
      usage: "internal",
      location_type_id: null,
      short_code: null,
      context_tag: null,
      items_count: holds,
      subtree_items_count: holds,
      children_count: 0,
      children: [],
    });
    server.use(
      moves(),
      http.get("*/locations/tree", () =>
        HttpResponse.json([
          place("a", "Pantry", 6),
          place("b", "Attic", 0),
          place("c", "Garage", 0),
        ]),
      ),
      totals(6),
    );

    render(<InventoryDashboard />, { wrapper: createWrapper() });

    expect(
      await screen.findByText(/^In all: 6 products in 1 location(?!s)/),
    ).toBeInTheDocument();
    await settle();
  });
});
