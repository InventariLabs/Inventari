import React from "react";
import { render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import EquipmentDashboardPage from "../pages/EquipmentDashboardPage";
import { server } from "@/test/mocks/server";
import { useAuthStore } from "@/store/authStore";
import type { User } from "@/types";
import { ModulesProvider } from "@/contexts/ModulesContext";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { settle, turns } from "@/test/time";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

let canWrite = true;
vi.mock("@/hooks/useCanWrite", () => ({
  useCanWrite: () => canWrite,
  useCanManage: () => canWrite,
}));

/** Mirrors ModuleShell: keeps header data in state and renders the actions. */
function PageHeaderHost({ children }: { children: React.ReactNode }) {
  const [data, setData] = React.useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider value={{ data, setHeader: setData }}>
      {data.actions ? (
        <div data-testid="header-actions">{data.actions}</div>
      ) : null}
      {children}
    </PageHeaderContext.Provider>
  );
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ModulesProvider>
        <MemoryRouter>
          <PageHeaderHost>
            <EquipmentDashboardPage />
          </PageHeaderHost>
        </MemoryRouter>
      </ModulesProvider>
    </QueryClientProvider>,
  );
}

const laptops = { id: "cat-laptops", name: "Laptops", code: null, icon: null };
const printers = {
  id: "cat-printers",
  name: "Printers",
  code: null,
  icon: null,
};

function asset(
  id: string,
  category: typeof laptops | null,
  opts: { status?: string; holder?: string; serial?: string } = {},
) {
  return {
    id,
    name: `Asset ${id}`,
    category_id: category?.id ?? null,
    category: category ?? undefined,
    serial_number: opts.serial ?? null,
    metadata: { equipment: { equipment_status: opts.status ?? "AVAILABLE" } },
    location_name: "IT room",
    holder_name: opts.holder ?? null,
    holder_kind: opts.holder ? "person" : null,
  };
}

function warranty(itemId: string, name: string, days: number, extra = {}) {
  return {
    item_id: itemId,
    item_name: name,
    warranty_until: "2026-10-04",
    days_remaining: days,
    serial_number: null,
    assigned_to: null,
    ...extra,
  };
}

function assignment(id: string, serial: string | null, extra = {}) {
  return {
    id: `asg-${id}`,
    item_id: `item-${id}`,
    item_name: "OptiPlex 7010",
    item_serial: serial,
    item_asset_tag: null,
    assignee_partner_id: null,
    partner_name: null,
    assigned_to_name: "John Doe",
    holder_name: "John Doe",
    holder_kind: "person",
    assigned_to_email: null,
    checked_out_at: "2026-09-20T08:00:00Z",
    expected_return_at: null,
    checked_in_at: null,
    checked_out_by: "user-1",
    checked_in_by: null,
    checkout_notes: null,
    checkin_notes: null,
    checkin_condition: null,
    created_at: "2026-09-20T08:00:00Z",
    ...extra,
  };
}

type Reason = "overdue" | "warranty_expired" | "warranty_ending" | "in_service";

const attentionCounts = (given: Served["attention"] = {}) => ({
  total: 0,
  overdue: 0,
  warranty_expired: 0,
  warranty_ending: 0,
  in_service: 0,
  ...given,
});

interface Served {
  assets?: object[];
  ending?: object[];
  expired?: object[];
  attention?: Partial<Record<Reason | "total", number>>;
  assignments?: object[];
  totals?: { total_assets: number; retired: number; active: number };
  valued?: number;
}

function serve({
  assets = [],
  ending = [],
  expired = [],
  attention,
  assignments = [],
  totals = { total_assets: assets.length, retired: 0, active: 0 },
  valued = 0,
}: Served = {}) {
  server.use(
    http.get("/api/v1/equipment/dashboard", () =>
      HttpResponse.json({
        total_assets: totals.total_assets,
        active_assignments: totals.active,
        in_maintenance: 0,
        retired: totals.retired,
        by_status: {},
        by_category: [],
        recent_activity: [],
        warranty_alerts: ending,
        expired_warranty_alerts: expired,
        attention: attentionCounts(attention),
      }),
    ),
    http.get("/api/v1/equipment/assignments", () =>
      HttpResponse.json({
        items: assignments,
        total: assignments.length,
        limit: 50,
        offset: 0,
        has_more: false,
      }),
    ),
    http.get("/api/v1/equipment/assets", () =>
      HttpResponse.json({
        items: assets,
        total: assets.length,
        limit: 200,
        offset: 0,
        has_more: false,
      }),
    ),
    http.get("/api/v1/equipment/valuation", () =>
      HttpResponse.json({
        total_purchase_value: 1000 * valued,
        total_book_value: 800 * valued,
        total_depreciation: 200 * valued,
        by_category: [],
        asset_count: valued,
        depreciable_count: valued,
        excluded_count: 0,
      }),
    ),
  );
}

/**
 * Only the role matters here. Staying signed out of the modules context
 * (isAuthenticated false) keeps every module enabled without a /modules mock.
 */
function actAs(role: string) {
  useAuthStore.setState({
    user: { id: "u", role, is_superuser: false } as User,
    isAuthenticated: false,
  });
}

describe("the equipment overview", () => {
  beforeEach(() => {
    canWrite = true;
    actAs("admin");
  });

  it("says what needs attention in counts, each opening the assets it counts", async () => {
    serve({
      attention: {
        total: 4,
        overdue: 1,
        warranty_expired: 2,
        warranty_ending: 1,
      },
      expired: [warranty("old", "Old Server", -300)],
      totals: { total_assets: 47, retired: 0, active: 25 },
    });
    renderPage();

    const heading = await screen.findByRole("heading", {
      name: "Needs attention",
    });
    const card = heading.closest('[class*="bg-surface-card"]') as HTMLElement;
    expect(
      within(card)
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      ["4 in total", "/equipment/assets?attention=any"],
      ["1 return overdue", "/equipment/assets?attention=overdue"],
      ["2 out of warranty", "/equipment/assets?attention=warranty_expired"],
      ["1 warranty ending soon", "/equipment/assets?attention=warranty_ending"],
    ]);
    // No asset is listed on the card, however many there are.
    expect(screen.queryByText("Old Server")).toBeNull();
    await settle();
  });

  it("folds to one line on a quiet day, still saying what the fleet holds", async () => {
    serve({
      assets: [asset("a", laptops), asset("b", laptops, { holder: "Ann" })],
      totals: { total_assets: 3, retired: 1, active: 1 },
    });
    renderPage();

    expect(
      await screen.findByRole("heading", { name: "Fleet under control" }),
    ).toBeInTheDocument();
    // Retired assets are out of the fleet in the sentence as in the bars, and
    // the sentence names them so the "All assets (3)" link beside it adds up.
    expect(
      screen.getByText("2 assets · 1 checked out · retired: 1"),
    ).toBeInTheDocument();
    await settle();
  });

  it("does not call the day quiet before the answers are in", async () => {
    serve({ assets: [asset("l1", laptops)] });
    let answer: () => void = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    server.use(
      http.get("/api/v1/equipment/dashboard", async () => {
        await held;
        return HttpResponse.json({
          total_assets: 1,
          active_assignments: 0,
          in_maintenance: 0,
          retired: 0,
          by_status: {},
          by_category: [],
          recent_activity: [],
          warranty_alerts: [],
          expired_warranty_alerts: [],
          attention: attentionCounts(),
        });
      }),
    );
    renderPage();

    await turns();
    expect(screen.queryByText("Fleet under control")).toBeNull();

    answer();
    expect(
      await screen.findByRole("heading", { name: "Fleet under control" }),
    ).toBeInTheDocument();
    await settle();
  });

  it("draws the fleet by category, each bar said in words and each name a filter", async () => {
    serve({
      assets: [
        asset("l1", laptops, { holder: "Ann" }),
        asset("l2", laptops),
        asset("l3", laptops),
        asset("p1", printers, { status: "MAINTENANCE" }),
        asset("gone", laptops, { status: "RETIRED" }),
        asset("loose", null),
      ],
      // l1 is held: it counts as checked out, and its warranty is the
      // attention card's business, not the bar's.
      ending: [warranty("l1", "Asset l1", 9), warranty("l2", "Asset l2", 10)],
    });
    renderPage();

    expect(
      await screen.findByRole("img", {
        name: "3 assets: 1 checked out, 1 available, warranty ending",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "1 asset: 1 in maintenance" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Laptops" })).toHaveAttribute(
      "href",
      "/equipment/assets?category=cat-laptops&hide_retired=1",
    );
    expect(screen.getByText("No category")).toBeInTheDocument();
    await settle();
  });

  it("lists the latest check-outs by unit, and sends the rest to the filtered asset list", async () => {
    serve({
      assignments: [
        assignment("a", "SN-0001"),
        assignment("b", null, { item_asset_tag: "TAG-77" }),
        ...["c", "d", "e", "f"].map((id) => assignment(id, `SN-${id}`)),
      ],
    });
    renderPage();

    expect(await screen.findByText("SN-0001")).toBeInTheDocument();
    expect(screen.getByText("TAG-77")).toBeInTheDocument();
    expect(screen.getAllByText("checked out to John Doe")).toHaveLength(5);
    expect(screen.queryByText("SN-f")).toBeNull();
    expect(
      screen.getByRole("link", { name: /All checked out/ }),
    ).toHaveAttribute("href", "/equipment/assets?checked_out=1");
    await settle();
  });

  it("gives the check-outs the full width when there is nothing to value", async () => {
    serve({ assignments: [assignment("a", "SN-0001")], valued: 0 });
    const { container } = renderPage();
    await screen.findByText("SN-0001");
    await settle();
    const grid = container.querySelector(
      ".grid.gap-4.md\\:gap-6",
    ) as HTMLElement;
    expect(grid.className).not.toContain("lg:grid-cols");
  });

  it("stacks on a track that can shrink below lg, not an auto one", async () => {
    serve({ assignments: [assignment("a", "SN-0001")], valued: 3 });
    const { container } = renderPage();
    await screen.findByText("SN-0001");
    await settle();
    const grid = container.querySelector(
      ".grid.gap-4.md\\:gap-6",
    ) as HTMLElement;
    // Below lg the single column is implicit `auto`, which sizes to the
    // valuation table's min-content and pushes both cards past a phone
    // screen (the root's overflow-x-hidden then clips them unreachable).
    // Only a zero-min track lets the cards take the viewport's width.
    expect(grid.className).toContain("grid-cols-[minmax(0,1fr)]");
  });

  it("sits the valuation beside the check-outs when the fleet carries value", async () => {
    serve({ assignments: [assignment("a", "SN-0001")], valued: 3 });
    const { container } = renderPage();
    await screen.findByText("SN-0001");
    await screen.findByText(/Fleet Valuation/);
    const grid = container.querySelector(
      ".grid.gap-4.md\\:gap-6",
    ) as HTMLElement;
    expect(grid.className).toContain(
      "lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]",
    );
  });

  it("keeps the fleet's purchase prices from a plain member", async () => {
    // The member borrows and returns equipment; the organization's book
    // value is for those who run it. The request is not even made.
    actAs("user");
    serve({ assignments: [assignment("a", "SN-0001")], valued: 3 });
    const { container } = renderPage();
    await screen.findByText("SN-0001");
    await settle();
    expect(screen.queryByText(/Fleet Valuation/)).not.toBeInTheDocument();
    const grid = container.querySelector(
      ".grid.gap-4.md\\:gap-6",
    ) as HTMLElement;
    expect(grid.className).not.toContain("lg:grid-cols-");
  });

  it("shows the fleet totals on the equipment overview, not on stock", async () => {
    serve({ totals: { total_assets: 12, retired: 2, active: 4 } });
    renderPage();
    // These four numbers belong to the equipment overview, not the inventory
    // overview, where a stock reader would meet warranties and check-outs.
    expect(await screen.findByText("In the fleet")).toBeInTheDocument();
    expect(screen.getByText("Retired")).toBeInTheDocument();
    await settle();
  });

  it("counts the fleet once: the sentence and the first tile agree", async () => {
    serve({ totals: { total_assets: 80, retired: 1, active: 4 } });
    renderPage();
    // Retired assets are out of the fleet in both places. The sentence said
    // 79 while the tile said 80 on the same screen.
    expect(
      await screen.findByText("79 assets · 4 checked out · retired: 1"),
    ).toBeInTheDocument();
    const tile = screen.getByText("In the fleet").nextElementSibling;
    expect(tile).toHaveTextContent("79");
    await settle();
  });

  it("claims no control over a fleet that has no assets yet", async () => {
    serve({ totals: { total_assets: 0, retired: 0, active: 0 } });
    renderPage();
    // "Fleet under control" over zero assets is a claim about nothing.
    expect(await screen.findByText("In the fleet")).toBeInTheDocument();
    expect(screen.queryByText("Fleet under control")).toBeNull();
    await settle();
  });

  it("puts 'Add Asset' in the module header for those who may write", async () => {
    serve();
    renderPage();
    const actions = await screen.findByTestId("header-actions");
    expect(
      within(actions).getByRole("link", { name: /Add Asset/ }),
    ).toHaveAttribute("href", "/equipment/add");
    await settle();
  });

  it("offers no 'Add Asset' to a reader", async () => {
    canWrite = false;
    serve({ assets: [asset("l1", laptops)] });
    renderPage();
    await screen.findByRole("heading", { name: "Fleet under control" });
    expect(screen.queryByTestId("header-actions")).toBeNull();
    expect(screen.getByRole("note")).toHaveTextContent(
      "You can view this, not change it",
    );
  });
});
