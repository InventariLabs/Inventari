import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { http, HttpResponse } from "msw";

import ApprovalsDashboard from "../pages/ApprovalsDashboard";
import { server } from "@/test/mocks/server";
import { signInWith } from "@/test/auth";
import { mockPhoneViewport } from "@/test/viewport";
import * as modulesCtx from "@/contexts/ModulesContext";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const setHeader = vi.fn();
vi.mock("@/hooks/useModulePageHeader", () => ({
  useModulePageHeader: () => ({ setHeader }),
}));

const envelope = (items: unknown[]) => ({
  items,
  total: items.length,
  limit: 200,
  offset: 0,
  has_more: false,
});

const stages = [
  { order: 1, label: "Team lead", approver_user_ids: ["u-marcus"] },
  { order: 2, label: "Finance", approver_user_ids: [] },
];

const laptops = {
  id: "req-mine",
  organization_id: "org-1",
  workflow_id: "wf-1",
  target_type: "purchase_order",
  target_id: "po-6",
  status: "PENDING",
  current_stage: 2,
  total_stages: 2,
  created_by: "u-ava",
  created_by_name: "Ava Brennan",
  meta_data: null,
  viewer_can_decide: true,
  workflow_stages: stages,
  decisions: [
    {
      id: "dec-1",
      stage_order: 1,
      approver_id: "u-marcus",
      approver_name: "Marcus Webb",
      status: "APPROVED",
      notes: "For the new support team",
      decided_at: "2026-07-26T14:30:00Z",
      created_at: "2026-07-26T14:00:00Z",
    },
  ],
  created_at: "2026-07-25T09:00:00Z",
  target_summary: {
    id: "po-6",
    number: "PO/2026/006",
    partner_name: "Northgate IT",
    total_value: "67200.00",
    currency: "USD",
    lines_count: 1,
    scheduled_date: "2027-01-08",
  },
};

const chairs = {
  ...laptops,
  id: "req-theirs",
  target_id: "po-7",
  current_stage: 1,
  viewer_can_decide: false,
  created_by_name: "Priya Nair",
  decisions: [],
  target_summary: {
    ...laptops.target_summary,
    id: "po-7",
    number: "PO/2026/007",
    partner_name: "Baltic Office Supply",
    total_value: "27920.00",
  },
};

const LINES: Record<string, unknown[]> = {
  "req-mine": [
    {
      name: "Dell Latitude 5540",
      quantity: "14",
      uom_symbol: "pcs",
      unit_price: "4800",
    },
  ],
  "req-theirs": [
    {
      name: "Office chair",
      quantity: "8",
      uom_symbol: "pcs",
      unit_price: null,
    },
  ],
};

/** The queue lists the other person's request first: the screen regroups. */
function serveQueue(items: (typeof laptops)[] = [chairs, laptops]) {
  server.use(
    http.get("/api/v1/approvals/requests", () =>
      HttpResponse.json(envelope(items)),
    ),
    http.get("/api/v1/approvals/requests/:id", ({ params }) => {
      const found = [chairs, laptops].find((r) => r.id === params.id);
      return HttpResponse.json({
        ...found,
        target_lines: LINES[params.id as string],
      });
    }),
    http.get("/api/v1/users/org-members", () =>
      HttpResponse.json(
        envelope([
          {
            id: "u-marcus",
            full_name: "Marcus Webb",
            email: "marcus@example.com",
          },
        ]),
      ),
    ),
  );
}

function AddressProbe() {
  return <span data-testid="address">{useLocation().search}</span>;
}

function renderQueue() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AddressProbe />
        <ApprovalsDashboard />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const detail = () => screen.findByTestId("approval-detail");

beforeEach(() => {
  vi.spyOn(modulesCtx, "useModules").mockReturnValue({
    enabledModules: ["approvals"],
    isModuleEnabled: (name: string) => name === "approvals",
    isLoading: false,
    refreshModules: vi.fn(),
    focusModule: null,
    hiddenModules: [],
  });
  vi.clearAllMocks();
  server.resetHandlers();
  signInWith(["approvals:approve", "approvals:read"]);
});

describe("Approvals inbox", () => {
  it("lists what waits for the reader apart from what waits for others", async () => {
    serveQueue();
    renderQueue();

    const mine = await screen.findByRole("region", {
      name: /waiting for you/i,
    });
    const others = screen.getByRole("region", { name: /waiting for others/i });
    expect(within(mine).getByText("Northgate IT")).toBeInTheDocument();
    expect(
      within(others).getByText("Baltic Office Supply"),
    ).toBeInTheDocument();
    // The member list, which names them, arrives after the queue.
    expect(
      await within(others).findByText(/with Marcus Webb/),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(setHeader).toHaveBeenCalledWith(
        expect.objectContaining({
          subtitle: "1 waiting for you · 1 for others",
        }),
      ),
    );
  });

  it("opens the first request of the reader's own beside the list", async () => {
    serveQueue();
    renderQueue();

    const panel = await detail();
    expect(
      within(panel).getByRole("heading", { name: "PO/2026/006" }),
    ).toBeInTheDocument();
    expect(
      await within(panel).findByText("Dell Latitude 5540"),
    ).toBeInTheDocument();
    // Who decided before the reader, what they wrote, and what comes after.
    expect(within(panel).getByText(/Marcus Webb ·/)).toBeInTheDocument();
    expect(
      within(panel).getByText(/For the new support team/),
    ).toBeInTheDocument();
    expect(
      within(panel).getByText("Finance — your decision"),
    ).toBeInTheDocument();
    expect(within(panel).getByText("Order confirmed")).toBeInTheDocument();
    expect(within(panel).getByText(/delivery by/)).toBeInTheDocument();
  });

  it("shows the request picked in the list and keeps it in the address", async () => {
    serveQueue();
    renderQueue();

    await userEvent.click(
      await screen.findByRole("button", { name: /Baltic Office Supply/ }),
    );

    const panel = await detail();
    expect(await within(panel).findByText("Office chair")).toBeInTheDocument();
    expect(screen.getByTestId("address")).toHaveTextContent(
      "request=req-theirs",
    );
    // Not the reader's to decide.
    expect(
      within(panel).queryByRole("button", { name: /^Approve/ }),
    ).not.toBeInTheDocument();
  });

  it("asks for a reason in the note before rejecting", async () => {
    let sent: unknown = null;
    serveQueue();
    server.use(
      http.post("/api/v1/purchase-orders/po-6/reject", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({});
      }),
    );
    renderQueue();
    const panel = await detail();

    await userEvent.click(
      within(panel).getByRole("button", { name: /^Reject/ }),
    );
    expect(
      within(panel).getByText("Please provide a reason for rejecting"),
    ).toBeInTheDocument();
    expect(sent).toBeNull();

    await userEvent.type(
      within(panel).getByLabelText("Note to the decision"),
      "Too expensive",
    );
    await userEvent.click(
      within(panel).getByRole("button", { name: /^Reject/ }),
    );
    await waitFor(() => expect(sent).toEqual({ notes: "Too expensive" }));
  });

  it("carries the note into the approval it confirms", async () => {
    let sent: unknown = null;
    serveQueue();
    server.use(
      http.post("/api/v1/purchase-orders/po-6/approve", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({});
      }),
    );
    renderQueue();
    const panel = await detail();

    await userEvent.type(
      within(panel).getByLabelText("Note to the decision"),
      "Fine by me",
    );
    await userEvent.click(
      within(panel).getByRole("button", { name: /^Approve/ }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByLabelText("Note (optional)")).toHaveValue(
      "Fine by me",
    );
    await userEvent.click(within(dialog).getByText("Approve request"));
    await waitFor(() => expect(sent).toEqual({ notes: "Fine by me" }));
  });

  it("on a phone shows the list first and the request on its own screen", async () => {
    mockPhoneViewport();
    serveQueue();
    server.use(
      http.post("/api/v1/purchase-orders/po-6/reject", () =>
        HttpResponse.json({}),
      ),
    );
    renderQueue();

    await screen.findByText("Northgate IT");
    expect(screen.queryByTestId("approval-detail")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /Northgate IT/ }));
    await detail();
    expect(
      screen.queryByRole("region", { name: /waiting for you/i }),
    ).toBeNull();

    // The reason field stays out of the bar until a rejection is asked for.
    const bar = screen.getByTestId("action-bar");
    expect(within(bar).queryByRole("textbox")).not.toBeInTheDocument();
    await userEvent.click(within(bar).getByRole("button", { name: /^Reject/ }));
    await userEvent.type(
      within(bar).getByLabelText("Rejection reason"),
      "Too expensive",
    );
    await userEvent.click(within(bar).getByRole("button", { name: /Reject/ }));

    await waitFor(() =>
      expect(screen.queryByTestId("approval-detail")).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId("address")).toBeEmptyDOMElement();
  });

  it("keeps the request up, and says so, when its lines cannot be read", async () => {
    serveQueue([laptops]);
    server.use(
      http.get("/api/v1/approvals/requests/:id", () =>
        HttpResponse.json({ detail: "boom" }, { status: 500 }),
      ),
    );
    renderQueue();

    const panel = await detail();
    expect(await within(panel).findByRole("alert")).toBeInTheDocument();
    expect(
      within(panel).getByRole("heading", { name: "PO/2026/006" }),
    ).toBeInTheDocument();
  });
});
