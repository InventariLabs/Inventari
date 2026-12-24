import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { http, HttpResponse } from "msw";

import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { onePage } from "@/test/mocks/page";
import { ModulesProvider } from "@/contexts/ModulesContext";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { formatDate } from "@/utils/helpers";
import AssetDetailPage from "@/modules/equipment/pages/AssetDetailPage";

const ID = "5b0f4a9e-2c1d-4e8f-9a3b-7d6c5e4f3a21";

const PLAN = {
  interval_months: 12,
  usual_performer: "Ace Heating",
  item_id: ID,
  item_name: "Boiler",
  serial_number: null,
  status: "OUT_OF_USE",
  location_id: null,
  location_name: null,
};

const TERMS = [
  {
    ...PLAN,
    plan_id: "plan-1",
    plan_name: "Boiler service",
    plan_category_id: "cat-1",
    // The name on the screen comes from the code, not from the stored literal.
    plan_category_name: "Stored name",
    plan_category_code: "OTHER_EQUIPMENT",
    due_date: "2026-03-04",
    days_left: -3,
    failed: true,
  },
  {
    ...PLAN,
    plan_id: "plan-2",
    plan_name: "Flue check",
    plan_category_id: null,
    plan_category_name: null,
    plan_category_code: null,
    interval_months: 6,
    due_date: "2026-09-23",
    days_left: 200,
    failed: false,
  },
];

const ENTRY = {
  id: "log-1",
  item_id: ID,
  maintenance_type: "INSPECTION",
  title: "Boiler service",
  performed_at: "2026-03-04",
  created_at: "2026-03-04T10:00:00Z",
  plan_id: "plan-1",
  inspection_result: "FAILED",
  attachment: {
    id: "att-1",
    original_name: "report.pdf",
    url: "/uploads/report.pdf",
  },
};

beforeEach(() => {
  signInWith(["equipment:read", "equipment:write", "items:read"]);
  server.use(
    http.get("/api/v1/modules/my", () =>
      HttpResponse.json(["core", "equipment"]),
    ),
    http.get(`/api/v1/items/${ID}`, () =>
      HttpResponse.json({
        id: ID,
        name: "Boiler",
        status: "ACTIVE",
        category_id: "cat-1",
        category: { id: "cat-1", name: "Heating", context_tag: "equipment" },
        context_tag: "equipment",
        quantity: 1,
        is_deleted: false,
        created_at: "2024-01-01T00:00:00Z",
        updated_at: "2024-01-01T00:00:00Z",
        metadata: { equipment: { equipment_status: "OUT_OF_USE" } },
      }),
    ),
    http.get(`/api/v1/equipment/${ID}/approval-status`, () =>
      HttpResponse.json({ has_workflow: false, status: null }),
    ),
    http.get(`/api/v1/equipment/${ID}/valuation`, () => HttpResponse.json({})),
    http.get(`/api/v1/equipment/${ID}/attachments`, () =>
      HttpResponse.json(onePage([])),
    ),
    http.get(`/api/v1/equipment/assignments/item/${ID}`, () =>
      HttpResponse.json(onePage([])),
    ),
    http.get(`/api/v1/equipment/maintenance/item/${ID}`, () =>
      HttpResponse.json(onePage([ENTRY])),
    ),
    http.get("/api/v1/equipment/inspections/terms", () =>
      HttpResponse.json({
        ...onePage(TERMS),
        counts: { all: 2, overdue: 1, soon: 0, later: 1 },
      }),
    ),
  );
});

afterEach(() => {
  signOut();
});

function PageHeaderHost({ children }: { children: React.ReactNode }) {
  const [data, setData] = React.useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider value={{ data, setHeader: setData }}>
      {data.actions ? <div>{data.actions}</div> : null}
      {children}
    </PageHeaderContext.Provider>
  );
}

function renderCard() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ModulesProvider>
        <MemoryRouter initialEntries={[`/equipment/${ID}?tab=maintenance`]}>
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

describe("an asset's card — inspections", () => {
  it("says why the asset is out of use and since when", async () => {
    renderCard();

    expect(
      await screen.findByText(`Out of use since ${formatDate("2026-03-04")}`),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/The inspection "Boiler service" failed/),
    ).toBeInTheDocument();
  });

  it("lists the plans with where each comes from, and records the failed one from the header", async () => {
    renderCard();

    expect(
      await screen.findByText(
        "every 12 months · from category Other Equipment",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("every 6 months · this asset only"),
    ).toBeInTheDocument();

    // The header's button; a plan's row names its plan.
    await userEvent.click(
      screen.getByRole("button", { name: "Record inspection" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Boiler service")).toBeInTheDocument();
  });

  it("shows an inspection's result and its file in the history", async () => {
    renderCard();

    const link = await screen.findByRole("link", { name: "report.pdf" });
    expect(link).toHaveAttribute("href", "/uploads/report.pdf");
    await waitFor(() =>
      expect(screen.getAllByText("Failed").length).toBeGreaterThan(1),
    );
  });
});
