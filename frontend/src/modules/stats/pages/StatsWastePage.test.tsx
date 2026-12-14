import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import StatsWastePage from "./StatsWastePage";
import { server } from "@/test/mocks/server";
import { ModulesProvider } from "@/contexts/ModulesContext";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import type { components } from "@/types/api-generated";

type Waste = components["schemas"]["WasteReport"];

const product = (
  over: Partial<Waste["products"][number]>,
): Waste["products"][number] => ({
  name: "Yoghurt",
  category: "Dairy",
  category_code: null,
  quantities: [{ quantity: 3, unit: "pcs" }],
  weight_kg: 0.45,
  volume_l: null,
  value: null,
  partly_unpriced: false,
  ...over,
});

const report = (over: Partial<Waste> = {}): Waste => ({
  products: [product({})],
  product_count: 1,
  weight_kg: 0.45,
  volume_l: null,
  unmeasured_count: 0,
  value: null,
  unpriced_count: 1,
  ...over,
});

/** The periods the screen asked the server for, in order. */
const asked: string[] = [];

const serve = (waste: Waste) =>
  server.use(
    http.get("/api/v1/stats/consumption", ({ request }) => {
      asked.push(new URL(request.url).searchParams.get("days") ?? "");
      return HttpResponse.json({ waste });
    }),
  );

const renderPage = () =>
  render(
    <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <ModulesProvider>
          <MemoryRouter initialEntries={["/inventory/stats/waste"]}>
            <StatsWastePage />
          </MemoryRouter>
        </ModulesProvider>
      </QueryClientProvider>
    </PageHeaderContext.Provider>,
  );

describe("the waste report", () => {
  beforeEach(() => {
    asked.length = 0;
    server.use(
      http.get("/api/v1/modules/my", () =>
        HttpResponse.json(["core", "stats", "items", "locations"]),
      ),
      http.get("/api/v1/organizations/my", () =>
        HttpResponse.json({ id: "1", currency: "PLN", name: "Home" }),
      ),
      http.get("/api/v1/stats/config", () =>
        HttpResponse.json({ enable_analytics: false }),
      ),
    );
  });

  it("shows a home without prices what it threw away, and no money", async () => {
    serve(report());
    renderPage();

    const row = (await screen.findByText("Yoghurt")).closest("li")!;
    expect(within(row).getByText("3 pcs. · 0.45 kg")).toBeInTheDocument();
    expect(row).not.toHaveTextContent("PLN");
    expect(screen.queryByText("Value")).not.toBeInTheDocument();
    expect(screen.getByText("Weight")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Waste" })).toBeInTheDocument();
  });

  it("shows money where there is a price, and says what it leaves out", async () => {
    serve(
      report({
        products: [
          product({ value: 12.5, partly_unpriced: true }),
          product({
            name: "Juice",
            quantities: [{ quantity: 2, unit: "l" }],
            weight_kg: null,
            volume_l: 2,
          }),
        ],
        product_count: 3,
        volume_l: 2,
        unmeasured_count: 1,
        value: 12.5,
        unpriced_count: 2,
      }),
    );
    renderPage();

    const priced = (await screen.findByText("Yoghurt")).closest("li")!;
    expect(priced).toHaveTextContent("12.50");
    expect(within(priced).getByText("partly priced")).toBeInTheDocument();
    // A volume the quantity already says is not said twice.
    const juice = screen.getByText("Juice").closest("li")!;
    expect(within(juice).getByText("2 l")).toBeInTheDocument();
    expect(
      screen.getByText(/1 product has no known weight or volume/),
    ).toBeInTheDocument();
    expect(screen.getByText(/2 products have no price/)).toBeInTheDocument();
    expect(screen.getByText("Showing 2 of 3 products.")).toBeInTheDocument();
  });

  it("says nothing is left out of a sum where no sum stands", async () => {
    serve(
      report({
        products: [product({ weight_kg: null })],
        weight_kg: null,
        unmeasured_count: 1,
      }),
    );
    renderPage();

    await screen.findByText("Yoghurt");
    expect(
      screen.queryByText(/no known weight or volume/),
    ).not.toBeInTheDocument();
  });

  it("asks for the period the reader picks", async () => {
    serve(report({ products: [], product_count: 0 }));
    renderPage();
    expect(await screen.findByText("Nothing thrown away")).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText("Period"), "365");

    await waitFor(() => expect(asked).toEqual(["30", "365"]));
  });

  it("says it could not load, and asks again", async () => {
    server.use(
      http.get(
        "/api/v1/stats/consumption",
        () => new HttpResponse(null, { status: 500 }),
        { once: true },
      ),
    );
    renderPage();
    const retry = await screen.findByRole("button", {
      name: /try again|retry/i,
    });
    serve(report());

    await userEvent.click(retry);

    expect(await screen.findByText("Yoghurt")).toBeInTheDocument();
  });
});
