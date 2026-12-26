import React from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { Receipt, Truck } from "lucide-react";
import { server } from "@/test/mocks/server";
import { mockPhoneViewport } from "@/test/viewport";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import {
  moduleRegistry,
  slotComponent,
  type SlotDataMap,
} from "@/lib/moduleRegistry";
import PartnerPage from "./PartnerPage";
import type { Partner } from "@/types";

const enabled = { value: [] as string[] };

vi.mock("@/contexts/ModulesContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/contexts/ModulesContext")>()),
  useModules: () => ({
    enabledModules: ["partners", ...enabled.value],
    // The partners module itself is always on: the page is its own.
    isModuleEnabled: (name: string) =>
      name === "partners" || enabled.value.includes(name),
    isLoading: false,
    refreshModules: vi.fn(),
  }),
}));

const auth: { user: { role: string; permissions: string[] } } = {
  user: { role: "user", permissions: ["partners:read", "partners:write"] },
};

vi.mock("@/store/authStore", () => ({
  useAuthStore: (selector?: (s: typeof auth) => unknown) =>
    selector ? selector(auth) : auth,
}));

const partner: Partner = {
  id: "p1",
  organization_id: "org-1",
  name: "Kawiarnia Lipowa",
  code: "CUS-014",
  type: "CUSTOMER",
  tax_id: null,
  is_consumer: false,
  email: "marta@lipowa.example",
  phone: null,
  website: null,
  contact_person: "Marta",
  address: null,
  notes: null,
  is_active: true,
  created_by: null,
  created_at: "2026-07-01T10:00:00Z",
  updated_at: "2026-07-15T10:00:00Z",
  document_count: 12,
  purchase_order_count: 3,
};

function OrdersTab({ data }: { data: SlotDataMap["partner_tab"] }) {
  return <p>Orders of {data.partner.name}</p>;
}
function DeliveriesTab({ data }: { data: SlotDataMap["partner_tab"] }) {
  return <p>Deliveries of {data.partner.name}</p>;
}
function NewOrderAction({
  data,
}: {
  data: SlotDataMap["partner_header_actions"];
}) {
  return <button type="button">New order for {data.partner.name}</button>;
}

// Registered once for the file; each test enables the modules it needs.
moduleRegistry.register({
  name: "probe_deliveries",
  routes: [],
  slots: [
    {
      slot: "partner_tab",
      component: slotComponent(DeliveriesTab),
      priority: 30,
      tab: {
        key: "deliveries",
        label: "Deliveries",
        icon: Truck,
        count: (p) => p.document_count,
        permission: "probe:read",
      },
    },
  ],
});
moduleRegistry.register({
  name: "probe_orders",
  routes: [],
  slots: [
    {
      slot: "partner_tab",
      component: slotComponent(OrdersTab),
      priority: 10,
      tab: {
        key: "orders",
        label: "Orders",
        icon: Receipt,
        count: (p) => p.purchase_order_count,
      },
    },
    {
      slot: "partner_header_actions",
      component: slotComponent(NewOrderAction),
    },
  ],
});

/** The shell's header, reduced to what the page hands it. */
function ShellHeader({ children }: { children: React.ReactNode }) {
  const [header, setHeader] = React.useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider value={{ data: header, setHeader }}>
      <header aria-label="Page header">
        <h1>{header.title}</h1>
        <span data-testid="back-to">{header.backTo}</span>
        {header.statusBadge}
        {header.actions}
      </header>
      <main aria-label="Page body">{children}</main>
    </PageHeaderContext.Provider>
  );
}

function Address() {
  const location = useLocation();
  return <span data-testid="address">{location.search}</span>;
}

function renderPage(path = "/partners/p1") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path="/partners/:id"
            element={
              <ShellHeader>
                <PartnerPage />
                <Address />
              </ShellHeader>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const header = () => screen.getByRole("banner", { name: "Page header" });

beforeEach(() => {
  enabled.value = [];
  auth.user.permissions = ["partners:read", "partners:write"];
  server.use(
    // No place stands at the partner: the goods section stays away.
    http.get("/api/v1/partners/:id/stock", () =>
      HttpResponse.json({ places: [], lines: [], currency: null }),
    ),
    http.get("/api/v1/partners/:id", ({ params }) =>
      params.id === "p1"
        ? HttpResponse.json(partner)
        : HttpResponse.json({ detail: "Partner not found" }, { status: 404 }),
    ),
  );
});

describe("PartnerPage", () => {
  it("shows the partner's data alone when no module fills the partner tab", async () => {
    renderPage();

    expect(
      await within(header()).findByRole("heading", {
        name: "Kawiarnia Lipowa",
      }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("back-to")).toHaveTextContent("/partners");
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Details"]);
    expect(screen.getByText("marta@lipowa.example")).toBeInTheDocument();
    expect(
      within(header()).getByRole("button", { name: /edit/i }),
    ).toBeVisible();
    // The data tab fills the page like every module tab beside it.
    expect(
      screen.getByText("marta@lipowa.example").closest(".rounded-xl"),
    ).not.toHaveClass("max-w-3xl");
    // The page tabs scroll sideways on a phone instead of wrapping out of order.
    const tablist = screen.getByRole("tablist");
    expect(tablist).not.toHaveClass("flex-wrap");
    expect(tablist.querySelector(".overflow-x-auto")).toContainElement(
      tabs[0]!,
    );
  });

  it("puts a tab for each enabled module after the data, in priority order, with its count", async () => {
    enabled.value = ["probe_deliveries", "probe_orders"];
    auth.user.permissions = ["partners:read", "probe:read"];
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole("tab", { name: /Orders/ });
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "Details",
      "Orders3",
      "Deliveries12",
    ]);

    await user.click(screen.getByRole("tab", { name: /Deliveries/ }));
    expect(
      await screen.findByText("Deliveries of Kawiarnia Lipowa"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("address")).toHaveTextContent("?tab=deliveries");
  });

  it("offers a module's tab only to a role holding the read it names", async () => {
    enabled.value = ["probe_deliveries", "probe_orders"];
    renderPage();

    await screen.findByRole("tab", { name: /Orders/ });
    expect(
      screen.queryByRole("tab", { name: /Deliveries/ }),
    ).not.toBeInTheDocument();
  });

  it("opens the tab a link names, and the data for a tab no module answers to", async () => {
    enabled.value = ["probe_orders"];
    const { unmount } = renderPage("/partners/p1?tab=orders");

    expect(
      await screen.findByText("Orders of Kawiarnia Lipowa"),
    ).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Orders/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    unmount();

    renderPage("/partners/p1?tab=deliveries");
    expect(await screen.findByRole("tab", { name: "Details" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("adds the header actions an enabled module contributes, given the partner", async () => {
    enabled.value = ["probe_orders"];
    renderPage();

    expect(
      await within(header()).findByRole("button", {
        name: "New order for Kawiarnia Lipowa",
      }),
    ).toBeInTheDocument();
  });

  it("says the partner was not found for an unknown id", async () => {
    renderPage("/partners/missing");

    expect(await screen.findByText("Partner not found")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Back to partners" }),
    ).toBeInTheDocument();
  });

  it("tells an account that cannot write that the partner is view only", async () => {
    auth.user.permissions = ["partners:read"];
    renderPage();

    expect(await screen.findByRole("note")).toHaveTextContent(
      "You can view this, not change it",
    );
  });

  it("draws a phone's partner as rows, folding what is empty", async () => {
    mockPhoneViewport();
    server.use(
      http.get("/api/v1/partners/:id/stock", () =>
        HttpResponse.json({
          places: [{ id: "shelf", name: "Café shelf", full_path: null }],
          lines: [
            {
              product_template_id: "jam",
              product_name: "Plum jam",
              uom_symbol: null,
              quantity: "6.000",
              value: "15.00",
            },
          ],
          total_value: "15.00",
          currency: "EUR",
        }),
      ),
    );
    const user = userEvent.setup();
    renderPage();

    const fields = within(await screen.findByTestId("partner-fields"));
    expect(
      fields.getByRole("link", { name: "marta@lipowa.example" }),
    ).toHaveAttribute("href", "mailto:marta@lipowa.example");
    expect(fields.getByText("CUS-014")).toBeInTheDocument();
    // The count of documents is a figure above the fields.
    expect(screen.getByText("12")).toBeInTheDocument();

    // Phone, address, website, tax id, notes and last activity.
    expect(fields.queryByText("Tax ID / VAT")).toBeNull();
    await user.click(
      fields.getByRole("button", { name: "Show 6 empty fields" }),
    );
    expect(fields.getByText("Tax ID / VAT")).toBeInTheDocument();

    const goods = within(await screen.findByTestId("partner-goods"));
    expect(goods.getByText("Café shelf")).toBeInTheDocument();
    const row = goods.getByTestId("partner-goods-row");
    expect(row).toHaveTextContent("Plum jam");
    expect(row).toHaveTextContent("€15.00");
  });

  it("prints a dash for the turnover of a phone's partner without documents", async () => {
    mockPhoneViewport();
    server.use(
      http.get("/api/v1/partners/:id", () =>
        HttpResponse.json({ ...partner, document_count: 0 }),
      ),
    );
    renderPage();

    const label = await screen.findByText(
      "Turnover on warehouse documents, all time",
    );
    expect(label.nextElementSibling).toHaveTextContent("—");
  });
});
