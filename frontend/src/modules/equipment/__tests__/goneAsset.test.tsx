import React from "react";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { onePage } from "@/test/mocks/page";
import { ModulesProvider } from "@/contexts/ModulesContext";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import type { EquipmentAssetItem } from "../api/equipment_assets";
import { AssetTable } from "../components/AssetTable";
import { bucketFleet } from "../hooks/useFleetComposition";
import AssetDetailPage from "../pages/AssetDetailPage";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const ITEM_ID = "ec6be09a-90ba-449d-a45b-6217ef627d37";

const laptop = (quantity: number) => ({
  id: ITEM_ID,
  name: "HP EliteBook",
  barcode: null,
  status: "ACTIVE",
  category_id: "cat-1",
  location_id: "loc-1",
  context_tag: "equipment",
  category: { id: "cat-1", name: "Laptops", context_tag: "equipment" },
  quantity,
  added_date: "2024-01-01T00:00:00Z",
  created_at: "2024-01-01T00:00:00Z",
  updated_at: "2024-01-01T00:00:00Z",
  metadata: { equipment: { equipment_status: "AVAILABLE" } },
});

const scrapped = {
  how: "SCRAPPED",
  document_number: "SCRAP/2026/0001",
  at: "2026-08-01T09:00:00Z",
};

function serveLaptop(quantity: number) {
  server.use(
    http.get("/api/v1/modules/my", () =>
      HttpResponse.json(["core", "equipment"]),
    ),
    http.get(`/api/v1/items/${ITEM_ID}`, () =>
      HttpResponse.json(laptop(quantity)),
    ),
    http.get(`/api/v1/equipment/assets/${ITEM_ID}/departure`, () =>
      HttpResponse.json(scrapped),
    ),
    http.get(`/api/v1/equipment/assignments/item/${ITEM_ID}`, () =>
      HttpResponse.json(onePage([])),
    ),
    http.get(`/api/v1/equipment/${ITEM_ID}/approval-status`, () =>
      HttpResponse.json({ has_workflow: true, request_id: null, status: null }),
    ),
    http.get(`/api/v1/equipment/${ITEM_ID}/valuation`, () =>
      HttpResponse.json({}),
    ),
    http.get(`/api/v1/equipment/${ITEM_ID}/attachments`, () =>
      HttpResponse.json(onePage([])),
    ),
  );
}

/** The header as the module shell draws it: the state beside the actions. */
function PageHeaderHost({ children }: { children: React.ReactNode }) {
  const [data, setData] = React.useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider value={{ data, setHeader: setData }}>
      {data.statusBadge}
      {data.actions}
      {children}
    </PageHeaderContext.Provider>
  );
}

function renderPage(tab: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ModulesProvider>
        <MemoryRouter initialEntries={[`/equipment/${ITEM_ID}?tab=${tab}`]}>
          <PageHeaderHost>
            <Routes>
              <Route path="/equipment/:id" element={<AssetDetailPage />} />
            </Routes>
          </PageHeaderHost>
        </MemoryRouter>
      </ModulesProvider>
    </QueryClientProvider>,
  );
}

const handOuts = () =>
  screen.queryAllByRole("button", { name: /check ?out|request approval/i });

describe("the card of an asset with no stock left", () => {
  beforeEach(() => {
    signInWith(["equipment:read", "equipment:write", "items:read"]);
  });
  afterEach(() => {
    signOut();
  });

  it("says it is gone and what happened, and offers no hand-out", async () => {
    serveLaptop(0);
    renderPage("assignments");

    expect(
      await screen.findByText(/Scrapped · SCRAP\/2026\/0001/),
    ).toBeInTheDocument();
    expect(screen.getByText("This asset is gone")).toBeInTheDocument();
    expect(screen.getByText("Gone")).toBeInTheDocument();
    expect(screen.queryByText("Available")).not.toBeInTheDocument();
    expect(handOuts()).toEqual([]);
  });

  it("offers the hand-out again once the stock is back", async () => {
    serveLaptop(1);
    renderPage("assignments");

    expect(
      await screen.findByRole("button", { name: /request approval/i }),
    ).toBeInTheDocument();
    expect(screen.getByText("Available")).toBeInTheDocument();
    expect(screen.queryByText("This asset is gone")).not.toBeInTheDocument();
    expect(handOuts().length).toBeGreaterThan(1);
  });
});

const row = {
  ...laptop(0),
  location_name: "Server Room",
  holder_name: null,
  gone: scrapped,
} as unknown as EquipmentAssetItem;

describe("an asset with no stock left in the lists", () => {
  it("reads as gone in the register, with the document that took it", () => {
    localStorage.clear();
    render(
      <MemoryRouter>
        <AssetTable
          items={[row]}
          selectedIds={new Set()}
          onToggleSelect={vi.fn()}
          onToggleSelectAll={vi.fn()}
          sort="created_at"
          sortDir="desc"
          onSortChange={vi.fn()}
          locationLabel={(_id, rawName) => rawName ?? null}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("Gone")).toBeInTheDocument();
    expect(screen.getByText("Scrapped · SCRAP/2026/0001")).toBeInTheDocument();
    expect(screen.queryByText("Available")).not.toBeInTheDocument();
  });

  it("is not part of the fleet the dashboard draws", () => {
    expect(bucketFleet([row], new Set())).toEqual([]);
  });
});
