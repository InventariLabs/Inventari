/**
 * A failed refetch leaves a record page as it stands: the record an earlier
 * read brought stays, the elements drawn from it are the same elements (so
 * whatever is typed into or open over them survives), and the page says the
 * copy may be out of date.
 */
import React, { useState, type ReactElement } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { addDays, format } from "date-fns";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import AssetDetailPage from "@/modules/equipment/pages/AssetDetailPage";
import CampaignDetailPage from "@/modules/equipment/pages/CampaignDetailPage";
import AttestationPublicPage from "@/modules/equipment/pages/AttestationPublicPage";
import BatchRecordPage from "@/modules/maker/pages/BatchRecordPage";
import ProductionDetailPage from "@/modules/maker/pages/ProductionDetailPage";
import MakerRecipeDetailPage from "@/modules/maker/pages/RecipeDetailPage";
import PartnerPage from "@/modules/partners/pages/PartnerPage";
import LabelScanPage from "@/modules/printing/pages/LabelScanPage";
import LinkedReceiptsPage from "@/modules/purchase_orders/pages/LinkedReceiptsPage";
import OrderDetailPage from "@/modules/sales/pages/OrderDetailPage";
import ModuleSettingsPage from "@/modules/settings/pages/ModuleSettingsPage";
import ShoppingListDetailPage from "@/modules/shopping_lists/pages/ShoppingListDetailPage";
import StoragesPage from "@/modules/spaces/pages/StoragesPage";
import ItemDetailPage from "@/modules/inventory/pages/ItemDetailPage";
import StockLotPage from "@/modules/inventory/pages/StockLotPage";
import PurchaseOrderDetailPage from "@/modules/purchase_orders/pages/PurchaseOrderDetailPage";
import MealPlanDetailPage from "@/modules/recipes/pages/MealPlanDetailPage";
import RecipeDetailPage from "@/modules/recipes/pages/RecipeDetailPage";
import BookingDetailPage from "@/modules/rentals/pages/BookingDetailPage";
import PickupPage from "@/modules/rentals/pages/PickupPage";
import StockTakeCountingPage from "@/modules/stock_takes/pages/StockTakeCountingPage";
import StockTakeReportPage from "@/modules/stock_takes/pages/StockTakeReportPage";
import OccupancyPage from "@/modules/warehouse/pages/OccupancyPage";
import { signInWith, signOut } from "./auth";
import { entry, floor, shelfNode, shelfRead } from "./factories/occupancy";
import { onePage } from "./mocks/page";
import { server } from "./mocks/server";

vi.mock("@/contexts/ModulesContext", () => {
  const enabledModules = [
    "equipment",
    "inventory",
    "maker",
    "partners",
    "sales",
    "shopping_lists",
    "purchase_orders",
    "recipes",
    "rentals",
    "stock_takes",
  ];
  return {
    useModules: () => ({
      enabledModules,
      isModuleEnabled: (name: string) => enabledModules.includes(name),
      isLoading: false,
      refreshModules: vi.fn(),
    }),
    useEnabledModulesOptional: () => enabledModules,
  };
});

const NOW = "2026-08-01T10:00:00Z";
const LATER = addDays(new Date(), 30).toISOString();
const dayAhead = (days: number) =>
  format(addDays(new Date(), days), "yyyy-MM-dd");
const ID = "3f0c2a8e-1b2c-4d5e-8f90-a1b2c3d4e5f6";
const stamps = { created_at: NOW, updated_at: NOW, organization_id: "org-1" };

const item = {
  ...stamps,
  id: ID,
  name: "Rack 42U",
  description: "Open frame, four posts",
  brand: null,
  quantity: 1,
  location_id: "loc-1",
  category_id: null,
  added_date: NOW,
  image_url: null,
  metadata: { equipment: { equipment_status: "AVAILABLE" } },
  category: { id: "cat-1", name: "Laptops", context_tag: "equipment" },
  context_tag: "equipment",
  is_deleted: false,
};

const booking = {
  id: ID,
  status: "RESERVED",
  is_late: false,
  late_minutes: 0,
  borrower_kind: "partner",
  borrower_name: "North School",
  borrower_email: null,
  starts_at: LATER,
  ends_at: LATER,
  note: null,
  lines: [],
  created_at: NOW,
  created_by_name: "Ann",
  can_pickup: true,
  can_return: false,
  can_cancel: true,
  can_extend: true,
  handed_out_at: null,
  returned_at: null,
};

interface Case {
  page: string;
  element: ReactElement;
  path: string;
  /** What the server answers while it works: a path under /api/v1, or a
   * whole one. */
  serves: Record<string, unknown>;
  /** A text only the loaded record puts on the screen. */
  shows: string;
}

const CASES: Case[] = [
  {
    page: "PurchaseOrderDetailPage",
    element: <PurchaseOrderDetailPage />,
    path: "/purchase-orders/:id",
    serves: {
      [`purchase-orders/${ID}`]: {
        ...stamps,
        id: ID,
        number: "PO/2026/001",
        status: "DRAFT",
        partner_id: null,
        notes: "Deliver to the back door",
        total_gross: null,
        currency: "EUR",
        lines: [],
      },
      [`purchase-orders/${ID}/linked-receipts`]: onePage([]),
    },
    shows: "Deliver to the back door",
  },
  {
    page: "BookingDetailPage",
    element: <BookingDetailPage />,
    path: "/rentals/bookings/:id",
    serves: { [`rentals/bookings/${ID}`]: booking },
    shows: "Hand out the equipment",
  },
  {
    page: "PickupPage",
    element: <PickupPage />,
    path: "/rentals/bookings/:id/pickup",
    serves: {
      [`rentals/bookings/${ID}`]: booking,
      "rentals/assets": [],
      "rentals/kits": [],
      "rentals/calendar": { starts_at: NOW, ends_at: LATER, groups: [] },
    },
    shows: "To hand out · 0 of 0",
  },
  {
    page: "MealPlanDetailPage",
    element: <MealPlanDetailPage />,
    path: "/recipes/meal-planner/:id",
    serves: {
      [`recipes/meal-plans/${ID}`]: {
        ...stamps,
        id: ID,
        name: "Test Week",
        start_date: dayAhead(14),
        end_date: dayAhead(15),
        enabled_slots: ["DINNER"],
        default_servings: 2,
        shopping_list_id: null,
        meals_added_since_list: false,
        notes: null,
        entries: [],
        daily_nutrition_summary: [],
      },
    },
    shows: "Dinner",
  },
  {
    page: "RecipeDetailPage",
    element: <RecipeDetailPage />,
    path: "/recipes/:id",
    serves: {
      [`recipes/${ID}`]: {
        ...stamps,
        id: ID,
        name: "Rye soup",
        servings: 2,
        ingredients: [],
        steps: [],
        tags: [],
        image_url: null,
      },
      [`recipes/${ID}/availability`]: { ingredients: [] },
    },
    shows: "No ingredients defined",
  },
  {
    page: "StockTakeReportPage",
    element: <StockTakeReportPage />,
    path: "/inventory/stock-takes/:id/report",
    serves: {
      [`stock-takes/${ID}/report`]: {
        stock_take_id: ID,
        stock_take_name: "Monthly Check",
        status: "completed",
        started_at: NOW,
        completed_at: NOW,
        perfect_matches: 2,
        overstock: 0,
        understock: 0,
        tolerated_differences: 0,
        not_counted: 0,
        closed_locations: [],
        all_items: [],
        discrepancy_items: [],
        tolerated_items: [],
      },
    },
    shows: "Perfect matches",
  },
  {
    page: "StockTakeCountingPage",
    element: <StockTakeCountingPage />,
    path: "/inventory/stock-takes/:id",
    serves: {
      [`stock-takes/${ID}`]: {
        ...stamps,
        id: ID,
        name: "Fridge count",
        location_id: "loc-1",
        status: "in_progress",
        items: [
          {
            id: "sti-1",
            item_id: "1",
            item_name: "Milk",
            system_quantity: 2,
            counted_quantity: 2,
          },
        ],
      },
      "locations/loc-1/items": onePage([]),
    },
    shows: "Milk",
  },
  {
    page: "ItemDetailPage",
    element: <ItemDetailPage />,
    path: "/inventory/items/:id",
    serves: { [`items/${ID}`]: item },
    shows: "Open frame, four posts",
  },
  {
    page: "StockLotPage",
    element: <StockLotPage />,
    path: "/inventory/lots/:id",
    serves: {
      [`stock-lots/${ID}`]: {
        ...stamps,
        id: ID,
        name: "L-2026-04",
        product_name: "Rye flour",
        is_serial: false,
        status: "recalled",
        status_reason: "Glass found in jar 12",
        on_hand: "10.000",
        uom_symbol: "kg",
        status_history: [],
        locations: [],
      },
      // The batch's trace panel keeps what it read through a failed re-read,
      // so it has to have read a trace, not the fallback's empty page.
      [`stock-lots/${ID}/trace`]: { lot_id: ID, lots: [], truncated: false },
    },
    shows: "Glass found in jar 12",
  },
  {
    page: "AssetDetailPage",
    element: <AssetDetailPage />,
    path: "/equipment/:id",
    serves: {
      [`items/${ID}`]: item,
      [`equipment/${ID}/approval-status`]: {
        has_workflow: false,
        status: null,
        request_id: null,
      },
    },
    shows: "Timeline",
  },
  {
    page: "CampaignDetailPage",
    element: <CampaignDetailPage />,
    path: "/equipment/campaigns/:id",
    serves: {
      [`equipment/campaigns/${ID}`]: {
        ...stamps,
        id: ID,
        name: "Annual Audit",
        scope_type: "ALL",
        scope_filter_id: null,
        deadline: LATER,
        reminder_days_before: 7,
        status: "DRAFT",
        email_subject: "Please confirm what you hold",
        stats: { total: 0, confirmed: 0, disputed: 0, pending: 0, expired: 0 },
        responses: [],
      },
    },
    shows: "Please confirm what you hold",
  },
  {
    page: "ProductionDetailPage",
    element: <ProductionDetailPage />,
    path: "/maker/production/:orderId",
    serves: {
      [`maker/production/orders/${ID}`]: {
        ...stamps,
        id: ID,
        number: "RUN-7",
        status: "DRAFT",
        output_template_name: "Sauerkraut",
        planned_qty: "4",
        lines: [],
        steps: [],
        notes: "Use the small crock",
      },
      [`maker/production/orders/${ID}/stock-moves`]: [],
    },
    shows: "Use the small crock",
  },
  {
    page: "maker RecipeDetailPage",
    element: <MakerRecipeDetailPage />,
    path: "/maker/recipes/:recipeId",
    serves: {
      [`maker/recipes/${ID}`]: {
        ...stamps,
        id: ID,
        name: "Sauerkraut",
        output_template_id: "p1",
        components: [],
        steps: [],
      },
    },
    shows: "No process steps yet",
  },
  {
    page: "BatchRecordPage",
    element: <BatchRecordPage />,
    path: "/maker/production/:orderId/record",
    serves: {
      [`maker/production/orders/${ID}/record`]: {
        output_lot_name: "L-7",
        output_batches: [],
        ingredients: [],
        steps: [],
      },
    },
    shows: "L-7",
  },
  {
    page: "PartnerPage",
    element: <PartnerPage />,
    path: "/partners/:id",
    serves: {
      [`partners/${ID}`]: {
        ...stamps,
        id: ID,
        name: "ACME Supplies",
        code: "ACME",
        is_active: true,
        is_supplier: true,
        is_customer: false,
      },
      [`partners/${ID}/stock`]: {
        places: [],
        lines: [],
        total_value: null,
        currency: null,
      },
    },
    shows: "ACME",
  },
  {
    page: "ShoppingListDetailPage",
    element: <ShoppingListDetailPage />,
    path: "/shopping-lists/:id",
    serves: {
      [`shopping-lists/${ID}`]: {
        ...stamps,
        id: ID,
        name: "Weekend",
        status: "active",
        items: [{ id: "i1", name: "Flour", quantity: 1, is_purchased: false }],
      },
    },
    shows: "Flour",
  },
  {
    page: "LinkedReceiptsPage",
    element: <LinkedReceiptsPage />,
    path: "/purchase-orders/:id/receipts",
    serves: {
      [`purchase-orders/${ID}`]: {
        ...stamps,
        id: ID,
        number: "PO/2026/001",
        status: "CONFIRMED",
        lines: [],
      },
      [`purchase-orders/${ID}/linked-receipts`]: onePage([
        { id: "d1", number: "PZ/7", status: "DRAFT", created_at: NOW },
      ]),
    },
    shows: "PZ/7",
  },
  {
    page: "LabelScanPage",
    element: <LabelScanPage />,
    path: "/scan/:code",
    serves: {
      [`labels/scan/${ID}`]: {
        label_code: "LBL-7",
        status: "available",
        subtitle_key: "scan:subtitle",
        subtitle_params: {},
      },
    },
    shows: "LBL-7",
  },
  {
    page: "OrderDetailPage",
    element: <OrderDetailPage />,
    path: "/sales/orders/:id",
    serves: {
      [`sales/orders/${ID}`]: {
        ...stamps,
        id: ID,
        number: "SO/7",
        status: "OFFER",
        partner_name: "North School",
        lines: [],
        payments: [],
        invoice_records: [],
        documents: [],
        currency: "EUR",
        money: { total_net: "0", total_tax: "0", total_gross: "0" },
      },
    },
    shows: "With tax",
  },
  {
    page: "ModuleSettingsPage",
    element: <ModuleSettingsPage />,
    path: "/apps/:name/settings",
    serves: {
      [`modules/${ID}/settings`]: {
        settings_schema: {
          type: "object",
          properties: { label: { type: "string", title: "Shelf label" } },
        },
        settings: {},
      },
    },
    shows: "Shelf label",
  },
  {
    page: "StoragesPage",
    element: <StoragesPage />,
    path: "/inventory/locations",
    serves: {
      "locations/tree": [
        {
          ...stamps,
          id: "loc-1",
          name: "Cellar",
          parent_id: null,
          children: [],
          direct_children_count: 0,
          items_count: 0,
        },
      ],
    },
    shows: "Cellar",
  },
  {
    page: "OccupancyPage (a phone's level)",
    element: <OccupancyPage />,
    path: "/warehouse/occupancy/:locationId",
    serves: {
      "warehouse/putaway/occupancy": {
        totals: floor.totals,
        nodes: [
          {
            ...shelfNode(ID, "", 0, 10, [entry("Gouda", "48", "40")]),
            name: "Bay",
          },
        ],
      },
      [`warehouse/putaway/occupancy/${ID}`]: shelfRead(ID),
    },
    shows: "Gouda",
  },
  {
    page: "OccupancyPage (a level that is gone)",
    element: <OccupancyPage />,
    path: "/warehouse/occupancy/:locationId",
    serves: { "warehouse/putaway/occupancy": floor },
    shows: "Location not found",
  },
  {
    page: "OccupancyPage (an empty warehouse)",
    element: <OccupancyPage />,
    path: "/warehouse/occupancy",
    serves: {
      "warehouse/putaway/occupancy": { totals: floor.totals, nodes: [] },
    },
    shows: "No locations yet",
  },
  {
    page: "AttestationPublicPage",
    element: <AttestationPublicPage />,
    path: "/attestation/:token",
    serves: {
      [`/public/equipment/attestation/${ID}`]: {
        status: "PENDING",
        organization_name: "North School",
        deadline_day: dayAhead(30),
        items: [],
      },
    },
    shows: "Requested by North School",
  },
];

/** Holds whatever the page puts in the shell header, as ModuleShell does. */
function Shell({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider value={{ data, setHeader: setData }}>
      {children}
    </PageHeaderContext.Provider>
  );
}

function open({ element, path, serves }: Omit<Case, "page" | "shows">) {
  // The page's secondary reads answer with an empty list unless the case says
  // otherwise; msw takes the first match, so the record's own come first.
  server.use(
    ...Object.entries(serves).map(([url, body]) =>
      http.get(url.startsWith("/") ? `*${url}` : `*/api/v1/${url}`, () =>
        HttpResponse.json(body as object),
      ),
    ),
    http.get("*/api/v1/*", () => HttpResponse.json(onePage([]))),
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path.replace(/:\w+/, ID)]}>
        <Shell>
          <Routes>
            <Route path={path} element={element} />
          </Routes>
        </Shell>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

/**
 * The server stops answering and every read on the screen is asked again.
 * The first reads finish before that, so an answer a case got wrong breaks
 * its page on every run, not only when it arrives ahead of the outage.
 */
async function refetchIntoAnOutage(client: QueryClient) {
  await waitFor(() => expect(client.isFetching()).toBe(0));
  server.use(
    http.get("*", () => HttpResponse.json({ detail: "down" }, { status: 500 })),
  );
  await act(() => client.refetchQueries());
}

const stale = /Could not refresh/;

describe("a record page whose refetch fails", () => {
  beforeEach(() => {
    signInWith([
      "admin:access",
      "sales:read",
      "equipment:read",
      "equipment:write",
      "items:read",
      "items:write",
      "maker:read",
      "maker:write",
      "purchase_orders:read",
      "purchase_orders:write",
      "recipes:read",
      "recipes:write",
      "rentals:read",
      "rentals:write",
      "stock_takes:read",
      "stock_takes:write",
    ]);
  });
  afterEach(() => signOut());

  it.each(CASES)("$page keeps the record it shows", async (testCase) => {
    const client = open(testCase);
    const [shown] = await screen.findAllByText(testCase.shows);
    expect(screen.queryByText(stale)).not.toBeInTheDocument();

    await refetchIntoAnOutage(client);

    expect(await screen.findByText(stale)).toBeInTheDocument();
    expect(shown).toBeInTheDocument();
  });

  it("keeps the receipts listed on a purchase order", async () => {
    const order = CASES.find((c) => c.page === "PurchaseOrderDetailPage")!;
    const client = open({
      ...order,
      serves: {
        ...order.serves,
        [`purchase-orders/${ID}/linked-receipts`]: onePage([
          { id: "d1", number: "PZ/7", status: "DRAFT", created_at: NOW },
        ]),
      },
    });
    const receipts = await screen.findByRole("button", {
      name: "View receipts",
    });

    await refetchIntoAnOutage(client);

    expect(await screen.findByText(stale)).toBeInTheDocument();
    expect(receipts).toBeInTheDocument();
  });

  it("says a sales order that is not there was not found", async () => {
    const order = CASES.find((c) => c.page === "OrderDetailPage")!;
    open({ ...order, serves: {} });
    // Before the page's first request leaves: a later handler outranks.
    server.use(
      http.get(`*/api/v1/sales/orders/${ID}`, () =>
        HttpResponse.json({ detail: "gone" }, { status: 404 }),
      ),
    );

    expect(await screen.findByText("Order not found")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Try again" }),
    ).not.toBeInTheDocument();
  });

  it("keeps a half-typed count", async () => {
    const counting = CASES.find((c) => c.page === "StockTakeCountingPage")!;
    const client = open(counting);
    const field = await screen.findByRole("textbox", {
      name: "Counted quantity of Milk",
    });
    await userEvent.clear(field);
    await userEvent.type(field, "3");

    await refetchIntoAnOutage(client);

    expect(await screen.findByText(stale)).toBeInTheDocument();
    expect(field).toBeInTheDocument();
    expect(field).toHaveValue("3");
  });
});
