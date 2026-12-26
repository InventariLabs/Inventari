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
import { buildItem, buildItemCategory } from "@/test/factories/item";
import type {
  EquipmentAssetItem,
  EquipmentDeparture,
} from "../api/equipment_assets";
import { AssetPhoneRow } from "../components/AssetPhoneRow";
import { AssetTable } from "../components/AssetTable";
import { bucketFleet } from "../hooks/useFleetComposition";
import AssetDetailPage from "../pages/AssetDetailPage";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const ITEM_ID = "ec6be09a-90ba-449d-a45b-6217ef627d37";

const laptop = (quantity: string) =>
  buildItem({
    id: ITEM_ID,
    name: "HP EliteBook",
    category_id: "cat-1",
    category: buildItemCategory({ name: "Laptops", context_tag: "equipment" }),
    quantity,
    metadata: { equipment: { equipment_status: "AVAILABLE" } },
  });

const scrapped: EquipmentDeparture = {
  how: "SCRAPPED",
  document_number: "SCRAP/2026/0001",
  at: "2026-08-01T09:00:00Z",
};

function serveLaptop(quantity: string) {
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
    serveLaptop("0");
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
    serveLaptop("1");
    renderPage("assignments");

    expect(
      await screen.findByRole("button", { name: /request approval/i }),
    ).toBeInTheDocument();
    expect(screen.getByText("Available")).toBeInTheDocument();
    expect(screen.queryByText("This asset is gone")).not.toBeInTheDocument();
    expect(handOuts().length).toBeGreaterThan(1);
  });
});

const row: EquipmentAssetItem = {
  ...laptop("0"),
  location_name: "Server Room",
  holder_name: null,
  gone: scrapped,
};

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

  it("reads as gone on a phone row, with the document that took it", () => {
    render(
      <MemoryRouter>
        <ul>
          <AssetPhoneRow
            item={row}
            selecting={false}
            isSelected={false}
            onToggleSelect={vi.fn()}
            image={null}
            locationName="Server Room"
            showWarranty={false}
          />
        </ul>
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
