import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation, Routes, Route } from "react-router-dom";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { signInWith } from "@/test/auth";
import ProductionListPage from "./ProductionListPage";

vi.mock("@/modules/maker/hooks/useRecipes", () => ({
  useMakerSettings: () => ({ data: { reference_direction: "SAVINGS" } }),
}));

vi.mock("@/modules/maker/hooks/useProduction", () => ({
  useProductionOrders: () => ({
    data: { items: [], total: 0, limit: 50, offset: 0, has_more: false },
    isLoading: false,
    error: null,
  }),
  useDuplicateProductionOrder: () => ({ mutate: vi.fn(), isPending: false }),
}));

function Address() {
  const { pathname, search } = useLocation();
  return <p data-testid="address">{pathname + search}</p>;
}

function renderAt(url: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <PageHeaderContext.Provider
      value={{ data: {}, setHeader: (_data: PageHeaderData) => undefined }}
    >
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[url]}>
          <Address />
          <Routes>
            <Route path="/maker/production" element={<ProductionListPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </PageHeaderContext.Provider>,
  );
}

describe("ProductionListPage opened from a reorder task", () => {
  beforeEach(() => {
    signInWith(["maker:write"]);
  });

  it("goes on to the start page as a plan for the product, with the missing quantity", async () => {
    renderAt("/maker/production?plan=tpl-9&quantity=17");

    await waitFor(() =>
      expect(screen.getByTestId("address")).toHaveTextContent(
        "/maker/production/new?product=tpl-9&quantity=17&plan=1",
      ),
    );
  });

  it("stays on the list on a plain visit", () => {
    renderAt("/maker/production");

    expect(screen.getByTestId("address").textContent).toBe("/maker/production");
  });
});
