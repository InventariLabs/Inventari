import React from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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

interface Served {
  assets?: object[];
  ending?: object[];
  expired?: object[];
  overdue?: object[];
  assignments?: object[];
  totals?: { total_assets: number; retired: number; active: number };
  valued?: number;
}

function serve({
  assets = [],
  ending = [],
  expired = [],
  overdue = [],
  assignments = [],
  totals = { total_assets: assets.length, retired: 0, active: 0 },
  valued = 0,
}: Served = {}) {
  server.use(
    http.get("/api/v1/equipment/dashboard", () =>
      HttpResponse.json({
        total_assets: totals.total_assets,
        active_assignments: totals.active,
        in_maintenance: assets.filter(
          (a) =>
            (a as ReturnType<typeof asset>).metadata.equipment
              .equipment_status === "MAINTENANCE",
        ).length,
        retired: totals.retired,
        by_status: {},
        by_category: [],
        recent_activity: [],
        warranty_alerts: ending,
        expired_warranty_alerts: expired,
      }),
    ),
    // Pages the way the endpoint does, so a reader that asks for one page
    // of a long list gets only that page.
    http.get("/api/v1/equipment/assignments/overdue", ({ request }) => {
      const query = new URL(request.url).searchParams;
      const limit = Number(query.get("limit") ?? 50);
      const offset = Number(query.get("offset") ?? 0);
      return HttpResponse.json({
        items: overdue.slice(offset, offset + limit),
        total: overdue.length,
        limit,
        offset,
        has_more: offset + limit < overdue.length,
      });
    }),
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

/** The panel under the figures: the list of the selected one. */
const panel = () => screen.getByRole("tabpanel");

const lateReturn = (n: number, extra = {}) => ({
  assignment_id: `asg-${n}`,
  item_id: `late-${n}`,
  item_name: `Laptop ${n}`,
  item_barcode: null,
  item_serial: null,
  item_asset_tag: null,
  holder_name: "K. Nowak",
  holder_kind: "person",
  assigned_to_email: null,
  checked_out_at: "2026-09-01T08:00:00Z",
  expected_return_at: "2026-09-19T08:00:00Z",
  days_overdue: n,
  ...extra,
});

describe("the equipment overview", () => {
  beforeEach(() => {
    canWrite = true;
    actAs("admin");
  });

  it("opens on what needs attention, most urgent first, each row to its asset", async () => {
    serve({
      assets: [
        asset("hp", printers, { status: "MAINTENANCE", serial: "SN-9001" }),
      ],
      ending: [
        warranty("dell", "Dell U2723QE", 12, { assigned_to: "M. Zielińska" }),
      ],
      expired: [warranty("old", "Old Server", -300)],
      overdue: [
        lateReturn(3, {
          item_id: "mac",
          item_name: "MacBook Pro 14",
          item_serial: "C02XYZ",
        }),
      ],
      totals: { total_assets: 47, retired: 0, active: 25 },
    });
    renderPage();

    const attention = await screen.findByRole("tab", {
      name: /Needs attention/,
    });
    expect(attention).toHaveAttribute("aria-selected", "true");
    await within(attention).findByText("4");

    const rows = within(panel()).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining("return overdue by 3 days"),
      expect.stringContaining("warranty ends in 12 days"),
      expect.stringContaining("in maintenance"),
      expect.stringContaining("warranty ended"),
    ]);
    expect(
      within(panel()).getByRole("link", { name: "MacBook Pro 14 · C02XYZ" }),
    ).toHaveAttribute("href", "/equipment/mac");
    expect(
      within(panel()).getByRole("link", { name: "Asset hp · SN-9001" }),
    ).toHaveAttribute("href", "/equipment/hp");
    expect(rows[1]).toHaveTextContent("M. Zielińska");
    expect(screen.queryByText("Fleet under control")).toBeNull();
    // The other figures read from the dashboard's own totals.
    expect(screen.getByRole("tab", { name: /Checked Out/ })).toHaveTextContent(
      "25",
    );
    await settle();
  });

  it("counts every late return, past the first twenty, in the figure and the rows", async () => {
    serve({
      overdue: Array.from({ length: 27 }, (_, i) => lateReturn(i + 1)),
      totals: { total_assets: 30, retired: 0, active: 27 },
    });
    renderPage();

    const attention = await screen.findByRole("tab", {
      name: /Needs attention/,
    });
    await within(attention).findByText("27");
    // Eight rows to begin with; the rest are behind "Show all", and they
    // are the 27 the figure counts.
    expect(within(panel()).getAllByRole("listitem")).toHaveLength(8);
    expect(screen.queryByText("Laptop 27")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Show all 27" }));
    expect(screen.getByText("Laptop 27")).toBeInTheDocument();
    await settle();
  });

  it("reads a warranty that ends today as today, and one day in the singular", async () => {
    serve({
      ending: [
        warranty("dock", "Docking Station", 0),
        warranty("hub", "USB Hub", 1),
      ],
      totals: { total_assets: 2, retired: 0, active: 0 },
    });
    renderPage();

    expect(await screen.findByText("warranty ends today")).toBeInTheDocument();
    expect(screen.getByText("warranty ends in 1 day")).toBeInTheDocument();
    await settle();
  });

  it("leaves a retired asset's lapsed warranty out of it", async () => {
    // An old fleet has many of these, and none of them is work for today:
    // counted, they would keep the list from ever going quiet.
    serve({
      assets: [asset("old", laptops, { status: "RETIRED" })],
      expired: [warranty("old", "Old Server", -300)],
    });
    renderPage();

    expect(await screen.findByText("Fleet under control")).toBeInTheDocument();
    expect(screen.queryByText("Old Server")).toBeNull();
    await settle();
  });

  it("goes quiet when nothing needs attention, still saying what the fleet holds", async () => {
    serve({
      assets: [asset("a", laptops), asset("b", laptops, { holder: "Ann" })],
      totals: { total_assets: 3, retired: 1, active: 1 },
    });
    renderPage();

    expect(await screen.findByText("Fleet under control")).toBeInTheDocument();
    // Retired assets are out of the fleet in the figure as in the chips, and
    // the cell names them so its link, which opens all three, adds up.
    const fleet = screen.getByRole("link", { name: /In the fleet/ });
    expect(fleet).toHaveTextContent("2");
    expect(fleet).toHaveTextContent("retired: 1");
    await settle();
  });

  it("does not call the day quiet before the answers are in", async () => {
    serve({ assets: [asset("l1", laptops)] });
    let answer: () => void = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    server.use(
      http.get("/api/v1/equipment/assignments/overdue", async () => {
        await held;
        return HttpResponse.json({ items: [], total: 0 });
      }),
    );
    renderPage();

    await turns();
    expect(screen.queryByText("Fleet under control")).toBeNull();
    // A count that has not arrived is a dash, never a zero.
    expect(
      screen.getByRole("tab", { name: /Needs attention/ }),
    ).toHaveTextContent("—");

    answer();
    expect(await screen.findByText("Fleet under control")).toBeInTheDocument();
    await settle();
  });

  it("shows a dash and an alert, not a zero, when the dashboard cannot be read", async () => {
    serve({ assets: [asset("l1", laptops)] });
    server.use(
      http.get("/api/v1/equipment/dashboard", () =>
        HttpResponse.json({ detail: "down" }, { status: 500 }),
      ),
    );
    renderPage();

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: /Needs attention/ }),
    ).toHaveTextContent("—");
    expect(screen.getByRole("tab", { name: /Checked Out/ })).toHaveTextContent(
      "—",
    );
    expect(screen.queryByText("Fleet under control")).toBeNull();
    await settle();
  });

  it("draws the fleet by category, one chip each with its count and a filter on its name", async () => {
    serve({
      assets: [
        asset("l1", laptops, { holder: "Ann" }),
        asset("l2", laptops),
        asset("l3", laptops),
        asset("p1", printers, { status: "MAINTENANCE" }),
        asset("gone", laptops, { status: "RETIRED" }),
        asset("loose", null),
      ],
    });
    renderPage();

    const laptopChip = await screen.findByRole("link", { name: /Laptops/ });
    expect(laptopChip).toHaveAttribute(
      "href",
      "/equipment/assets?category=cat-laptops&hide_retired=1",
    );
    // The retired laptop is out of the fleet, so out of the chip.
    expect(laptopChip).toHaveTextContent("3");
    expect(screen.getByRole("link", { name: /Printers/ })).toHaveTextContent(
      "1",
    );
    expect(screen.getByText("No category")).toBeInTheDocument();
    await settle();
  });

  it("lists what is checked out under its figure, late returns first, and sends the rest to the filtered asset list", async () => {
    serve({
      assignments: [
        assignment("a", "SN-0001"),
        assignment("b", null, { item_asset_tag: "TAG-77" }),
        ...["c", "d", "e", "f", "g", "h", "i", "j"].map((id) =>
          assignment(id, `SN-${id}`),
        ),
      ],
      overdue: [lateReturn(2, { item_id: "item-c" })],
      totals: { total_assets: 10, retired: 0, active: 10 },
    });
    renderPage();

    await userEvent.click(
      await screen.findByRole("tab", { name: /Checked Out/ }),
    );
    const rows = within(panel()).getAllByRole("listitem");
    // Eight rows: the late one first, then the newest out.
    expect(rows).toHaveLength(8);
    expect(rows[0]).toHaveTextContent("OptiPlex 7010 · SN-c");
    expect(rows[0]).toHaveTextContent("return overdue by 2 days");
    expect(rows[1]).toHaveTextContent("OptiPlex 7010 · SN-0001");
    expect(within(panel()).getByText(/TAG-77/)).toBeInTheDocument();
    expect(within(panel()).getAllByText("John Doe")).toHaveLength(8);
    expect(screen.getByRole("tab", { name: /Checked Out/ })).toHaveTextContent(
      "1 overdue",
    );
    expect(
      within(panel()).getByRole("link", { name: /All checked out/ }),
    ).toHaveAttribute("href", "/equipment/assets?checked_out=1");
    await userEvent.click(screen.getByRole("button", { name: "Show all 10" }));
    expect(within(panel()).getAllByRole("listitem")).toHaveLength(10);
    await settle();
  });

  it("says plainly that nothing is checked out or in maintenance", async () => {
    serve({ assets: [asset("l1", laptops)] });
    renderPage();

    await userEvent.click(
      await screen.findByRole("tab", { name: /Checked Out/ }),
    );
    expect(
      await screen.findByText("No active assignments"),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: /In Maintenance/ }));
    expect(
      await screen.findByText("Nothing is in maintenance."),
    ).toBeInTheDocument();
    await settle();
  });

  it("lists what is in maintenance under its figure, held or not", async () => {
    serve({
      assets: [
        asset("hp", printers, { status: "MAINTENANCE", serial: "SN-9001" }),
        asset("held", laptops, { status: "MAINTENANCE", holder: "Ann" }),
        asset("fine", laptops),
      ],
    });
    renderPage();

    await userEvent.click(
      await screen.findByRole("tab", { name: /In Maintenance/ }),
    );
    const rows = await within(panel()).findAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Asset hp · SN-9001");
    expect(rows[1]).toHaveTextContent("Ann");
    await settle();
  });

  it("shows the valuation to those who run the fleet, when it carries value", async () => {
    serve({ valued: 3 });
    renderPage();
    expect(await screen.findByText(/Fleet Valuation/)).toBeInTheDocument();
    await settle();
  });

  it("draws no valuation when there is nothing to value", async () => {
    serve({ valued: 0 });
    renderPage();
    await screen.findByRole("tab", { name: /Needs attention/ });
    await settle();
    expect(screen.queryByText(/Fleet Valuation/)).not.toBeInTheDocument();
  });

  it("keeps the fleet's purchase prices from a plain member", async () => {
    // The member borrows and returns equipment; the organization's book
    // value is for those who run it. The request is not even made.
    actAs("user");
    serve({ valued: 3 });
    renderPage();
    await screen.findByRole("tab", { name: /Needs attention/ });
    await settle();
    expect(screen.queryByText(/Fleet Valuation/)).not.toBeInTheDocument();
  });

  it("counts the fleet once, and the cell that opens the register names what it leaves out", async () => {
    serve({ totals: { total_assets: 80, retired: 1, active: 4 } });
    renderPage();
    // Retired assets are out of the fleet figure; the register behind the
    // link lists them too, so the cell says how many there are.
    const fleet = await screen.findByRole("link", { name: /In the fleet/ });
    await within(fleet).findByText("79");
    expect(fleet).toHaveTextContent("retired: 1");
    expect(fleet).toHaveAttribute("href", "/equipment/assets");
    await settle();
  });

  it("claims no control over a fleet that has no assets yet", async () => {
    serve({ totals: { total_assets: 0, retired: 0, active: 0 } });
    renderPage();
    // "Fleet under control" over zero assets is a claim about nothing.
    expect(
      await screen.findByText("The fleet has no assets yet."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Fleet under control")).toBeNull();
    expect(screen.queryByRole("tablist")).toBeNull();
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
    await screen.findByText("Fleet under control");
    expect(screen.queryByTestId("header-actions")).toBeNull();
  });
});
