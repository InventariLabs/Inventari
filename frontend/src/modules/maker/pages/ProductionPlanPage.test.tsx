import { describe, it, expect, vi, beforeEach } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { addDays, format } from "date-fns";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { signInWith } from "@/test/auth";
import ProductionPlanPage from "./ProductionPlanPage";

const list = vi.fn();
const comingDemand = vi.fn();
const needs = vi.fn();
vi.mock("@/modules/maker/api/production", () => ({
  productionApi: { list: (params: unknown) => list(params) },
}));
vi.mock("@/modules/maker/api/planning", () => ({
  planningApi: {
    comingDemand: () => comingDemand(),
    needs: (scope: unknown) => needs(scope),
  },
}));

/** The header the page hands the shell. */
let header: PageHeaderData = {};

function renderPlan(
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  render(
    <PageHeaderContext.Provider
      value={{
        data: {},
        setHeader: (data: PageHeaderData) => {
          header = data;
        },
      }}
    >
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <ProductionPlanPage />
        </MemoryRouter>
      </QueryClientProvider>
    </PageHeaderContext.Provider>,
  );
}

describe("ProductionPlanPage", () => {
  beforeEach(() => {
    signInWith(["maker:write"]);
    comingDemand.mockReset();
    comingDemand.mockResolvedValue({ items: [] });
    needs.mockReset();
    needs.mockResolvedValue({
      rows: [],
      purchasing: false,
      run_count: 0,
      unmeasured: [],
    });
    list.mockReset();
    list.mockResolvedValue({
      items: [],
      total: 0,
      limit: 200,
      offset: 0,
      has_more: false,
    });
  });

  it("asks for the runs planned in the period, not those made in it", async () => {
    renderPlan();

    await waitFor(() => expect(list).toHaveBeenCalled());
    const params = list.mock.calls[0][0];
    // Runs are made today and planned for another week: filtering on the
    // creation date shows an empty calendar over a needs list that counts them.
    expect(params.planned_from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(params.planned_to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(params.date_from).toBeUndefined();
    expect(params.date_to).toBeUndefined();
  });

  it("says an empty needs list is of the batches not started yet", async () => {
    // A week can be full of batches under way, which need nothing more.
    renderPlan();

    expect(
      await screen.findByText("No batches waiting to start in this period"),
    ).toBeInTheDocument();
  });

  it("lists what is expected before any order says so", async () => {
    comingDemand.mockResolvedValue({
      items: [
        {
          template_id: "syrup",
          name: "Raspberry syrup",
          day: format(addDays(new Date(), 8), "yyyy-MM-dd"),
          quantity: "12.000",
          uom_symbol: "pcs",
          note: "Café Aroma",
        },
      ],
    });
    renderPlan();

    expect(await screen.findByText("Raspberry syrup")).toBeInTheDocument();
    expect(screen.getByText(/Café Aroma/)).toBeInTheDocument();
  });

  it("reads the coming demand afresh on every visit", async () => {
    comingDemand.mockResolvedValueOnce({
      items: [
        {
          template_id: "syrup",
          name: "Raspberry syrup",
          day: format(addDays(new Date(), 8), "yyyy-MM-dd"),
          quantity: "12.000",
          uom_symbol: "pcs",
          note: "Café Aroma",
        },
      ],
    });
    // Kept and fresh for good, as the application's five minutes are to a
    // quick return. Set afterwards: the test client's constructor keeps none.
    const client = new QueryClient();
    client.setDefaultOptions({
      queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
    });
    renderPlan(client);
    expect(await screen.findByText(/Café Aroma/)).toBeInTheDocument();

    // The customer is deactivated on the partner's page meanwhile.
    cleanup();
    renderPlan(client);
    await waitFor(() =>
      expect(screen.queryByText(/Café Aroma/)).not.toBeInTheDocument(),
    );
    expect(comingDemand).toHaveBeenCalledTimes(2);
  });

  // The empty list's button goes with the first batch; this one stays.
  it("offers the next batch from the header, whatever the week holds", () => {
    renderPlan();

    render(<MemoryRouter>{header.actions}</MemoryRouter>);
    expect(screen.getByTestId("maker-plan-add-production")).toBeInTheDocument();
  });

  it("offers no new batch to a reader", () => {
    signInWith(["maker:read"]);
    renderPlan();

    expect(header.actions).toBeUndefined();
  });

  // A calendar drawn without the batches under way would read as free days.
  it("draws no calendar when the batches under way cannot be read", async () => {
    list.mockImplementation(async (params: { status?: string }) => {
      if (params.status === "IN_PROGRESS") throw new Error("down");
      return { items: [], total: 0, limit: 200, offset: 0, has_more: false };
    });
    renderPlan();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load the batches on the plan.");
    expect(screen.queryByTestId("maker-plan-calendar")).not.toBeInTheDocument();
  });

  it("names the needs list when it could not be read", async () => {
    needs.mockRejectedValue(new Error("down"));
    renderPlan();

    expect(
      await screen.findByText("Could not load what the planned batches need."),
    ).toBeInTheDocument();
  });

  it("names the coming demand when it could not be read", async () => {
    comingDemand.mockRejectedValue(new Error("down"));
    renderPlan();

    expect(
      await screen.findByText(
        "Could not load what is expected in the coming weeks.",
      ),
    ).toBeInTheDocument();
  });
});
