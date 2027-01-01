import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";

import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { mockPhoneViewport } from "@/test/viewport";
import { withModules } from "@/test/moduleList";
import { ModulesProvider } from "@/contexts/ModulesContext";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { formatDate } from "@/utils/formatters";
import { downloadBlob } from "@/utils/helpers";

import OrderDetailPage from "../pages/OrderDetailPage";
import StartPage from "../pages/StartPage";
import GuidePage from "../pages/GuidePage";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/utils/helpers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/helpers")>()),
  downloadBlob: vi.fn(),
}));

const ORDER_ID = "33333333-3333-4333-8333-333333333333";

function record(shipment: string | null, state: string, extra = {}) {
  return {
    id: `record-${shipment?.replaceAll("/", "-") ?? "services"}`,
    order_id: ORDER_ID,
    state,
    invoice_number: null,
    invoice_url: null,
    invoice_id: null,
    failure_reason: null,
    retry_may_help: null,
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
    text: `Order ZK/2026/0001, shipment ${shipment}`,
    record: {
      version: 1,
      order_number: "ZK/2026/0001",
      shipment,
      shipment_date: shipment ? "2026-12-02" : null,
      currency: "EUR",
      total_gross: "61.50",
      lines: [],
    },
    ...extra,
  };
}

function orderWith(records: ReturnType<typeof record>[]) {
  return {
    id: ORDER_ID,
    number: "ZK/2026/0001",
    status: "CONFIRMED",
    shipping_state: "partly_shipped",
    origin: "typed",
    partner_name: "Cafe Rose",
    currency: "EUR",
    version: 3,
    late: false,
    external_invoice_number: null,
    money: {
      total_net: "100.00",
      total_tax: "23.00",
      total_gross: "123.00",
      paid: "0.00",
      shipped_gross: "61.50",
      owed_now: "61.50",
      balance_to_return: "0.00",
      payment_state: "unpaid",
      due_on: null,
    },
    lines: [],
    documents: [],
    payments: [],
    invoice_records: records,
  };
}

function renderPage(element: React.ReactElement, path = "/sales") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  function HeaderHost({ children }: { children: React.ReactNode }) {
    const [data, setData] = React.useState<PageHeaderData>({});
    return (
      <PageHeaderContext.Provider value={{ data, setHeader: setData }}>
        {data.actions}
        {children}
      </PageHeaderContext.Provider>
    );
  }
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={queryClient}>
      <ModulesProvider>
        <MemoryRouter initialEntries={[path.replace(":id", ORDER_ID)]}>
          <HeaderHost>
            <Routes>
              <Route path={path} element={element} />
            </Routes>
          </HeaderHost>
        </MemoryRouter>
      </ModulesProvider>
    </QueryClientProvider>,
  );
  return user;
}

function showOrder(records: ReturnType<typeof record>[]) {
  server.use(
    http.get("/api/v1/sales/orders/:id", () =>
      HttpResponse.json(orderWith(records)),
    ),
  );
  return renderPage(<OrderDetailPage />, "/sales/orders/:id");
}

const row = (name: string) => screen.findByRole("listitem", { name });

const readBlob = (blob: Blob) =>
  new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(blob);
  });

beforeEach(() => {
  signInWith(["sales:read", "sales:write"]);
  withModules("sales", "warehouse", "partners");
  vi.mocked(downloadBlob).mockClear();
});

afterEach(() => {
  signOut();
});

describe("the invoice card of an order", () => {
  it("shows where each shipment's record stands", async () => {
    showOrder([
      record("WZ/2026/0001", "invoiced", {
        invoice_number: "FV/7",
        invoice_url: "https://books.example/7",
      }),
      record("WZ/2026/0002", "failed", {
        failure_reason: "Unknown tax id",
        retry_may_help: false,
      }),
      record(null, "ready"),
    ]);

    const invoiced = await row("WZ/2026/0001");
    expect(within(invoiced).getByText("Invoiced")).toBeInTheDocument();
    expect(
      within(invoiced).getByText(new RegExp(`· ${formatDate("2026-12-02")}`)),
    ).toBeInTheDocument();
    expect(within(invoiced).queryByText(/2026-12-02/)).not.toBeInTheDocument();
    expect(
      within(invoiced).getByRole("link", { name: "FV/7" }),
    ).toHaveAttribute("href", "https://books.example/7");
    const failed = await row("WZ/2026/0002");
    expect(within(failed).getByText("Failed")).toBeInTheDocument();
    expect(within(failed).getByText("Unknown tax id")).toBeInTheDocument();
    const services = await row("Services");
    expect(within(services).getByText("Ready to invoice")).toBeInTheDocument();
  });

  it("copies a record and downloads it as CSV and as JSON", async () => {
    server.use(
      http.get("/api/v1/sales/invoice-records/:id/csv", () =>
        HttpResponse.text("order_number\nZK/2026/0001"),
      ),
    );
    const user = showOrder([record("WZ/2026/0001", "ready")]);
    const shipment = await row("WZ/2026/0001");

    await user.click(
      within(shipment).getByRole("button", { name: "Copy invoice data" }),
    );
    expect(await navigator.clipboard.readText()).toBe(
      "Order ZK/2026/0001, shipment WZ/2026/0001",
    );

    await user.click(
      within(shipment).getByRole("button", { name: "Download CSV" }),
    );
    await waitFor(() =>
      expect(downloadBlob).toHaveBeenCalledWith(
        expect.anything(),
        "ZK-2026-0001-WZ-2026-0001.csv",
      ),
    );

    await user.click(
      within(shipment).getByRole("button", { name: "Download JSON" }),
    );
    const [blob, name] = vi.mocked(downloadBlob).mock.calls.at(-1) ?? [];
    expect(name).toBe("ZK-2026-0001-WZ-2026-0001.json");
    expect(JSON.parse(await readBlob(blob as Blob))).toMatchObject({
      version: 1,
      shipment: "WZ/2026/0001",
    });
  });

  it("says which file did not download when the server refuses it", async () => {
    server.use(
      http.get("/api/v1/sales/invoice-records/:id/csv", () =>
        HttpResponse.json({ detail: "boom" }, { status: 500 }),
      ),
    );
    const user = showOrder([record("WZ/2026/0001", "ready")]);

    await user.click(
      within(await row("WZ/2026/0001")).getByRole("button", {
        name: "Download CSV",
      }),
    );

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Could not download the file ZK-2026-0001-WZ-2026-0001.csv.",
      ),
    );
    expect(downloadBlob).not.toHaveBeenCalled();
  });

  it("settles a record with the number a person types", async () => {
    let sent: unknown;
    server.use(
      http.post(
        "/api/v1/sales/invoice-records/:id/outcome",
        async ({ request }) => {
          sent = await request.json();
          return HttpResponse.json(record("WZ/2026/0001", "settled"));
        },
      ),
    );
    const user = showOrder([record("WZ/2026/0001", "ready")]);

    await user.click(
      within(await row("WZ/2026/0001")).getByRole("button", {
        name: "Enter invoice number",
      }),
    );
    const sheet = screen.getByRole("dialog", { name: "Enter invoice number" });
    await user.type(within(sheet).getByLabelText("Invoice number"), "FV/9");
    await user.click(within(sheet).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(sent).toMatchObject({
        outcome: "settled",
        invoice_number: "FV/9",
      }),
    );
  });

  it("says the number was not saved when the server fails, and keeps it", async () => {
    server.use(
      http.post(
        "/api/v1/sales/invoice-records/:id/outcome",
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    const user = showOrder([record("WZ/2026/0001", "ready")]);
    await user.click(
      within(await row("WZ/2026/0001")).getByRole("button", {
        name: "Enter invoice number",
      }),
    );
    const sheet = screen.getByRole("dialog", { name: "Enter invoice number" });
    await user.type(within(sheet).getByLabelText("Invoice number"), "FV/9");
    await user.click(within(sheet).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "The invoice number was not saved. Try again.",
      ),
    );
    expect(within(sheet).getByLabelText("Invoice number")).toHaveValue("FV/9");
  });

  it("reopens an invoiced record only after asking", async () => {
    let reopened = 0;
    server.use(
      http.post("/api/v1/sales/invoice-records/:id/reopen", () => {
        reopened += 1;
        return HttpResponse.json(record("WZ/2026/0001", "ready"));
      }),
    );
    const user = showOrder([
      record("WZ/2026/0001", "invoiced", { invoice_number: "FV/7" }),
    ]);

    await user.click(
      within(await row("WZ/2026/0001")).getByRole("button", { name: "Reopen" }),
    );
    expect(reopened).toBe(0);
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Reopen",
      }),
    );
    await waitFor(() => expect(reopened).toBe(1));
  });

  it("leaves the invoice number to the records once an order has them", async () => {
    const user = showOrder([record("WZ/2026/0001", "ready")]);
    await row("WZ/2026/0001");

    await user.click(screen.getByRole("button", { name: "Edit details" }));

    const sheet = screen.getByRole("dialog", { name: "Edit details" });
    expect(
      within(sheet).queryByLabelText("Invoice number"),
    ).not.toBeInTheDocument();
  });

  it("changes nothing for somebody who may only read", async () => {
    signInWith(["sales:read"]);
    showOrder([record("WZ/2026/0001", "failed")]);
    const shipment = await row("WZ/2026/0001");

    expect(
      within(shipment).getByRole("button", { name: "Download CSV" }),
    ).toBeInTheDocument();
    expect(
      within(shipment).queryByRole("button", { name: "Reopen" }),
    ).not.toBeInTheDocument();
    expect(
      within(shipment).queryByRole("button", { name: "Enter invoice number" }),
    ).not.toBeInTheDocument();
  });
});

describe("a failed invoice on the Sales start screen", () => {
  it("is something to do, leading to its order", async () => {
    server.use(
      http.get("/api/v1/sales/start", () =>
        HttpResponse.json({
          counts: {
            late: 0,
            ready_to_ship: 0,
            waiting_for_goods: 0,
            goods_arrived: 0,
            owed_now: "0.00",
            owed_orders: 0,
          },
          todo: [
            {
              order_id: ORDER_ID,
              number: "ZK/2026/0001",
              partner_name: "Cafe Rose",
              kind: "invoice_failed",
              promised_date: null,
              document_number: "WZ/2026/0001",
            },
          ],
          owed: [],
        }),
      ),
    );
    renderPage(<StartPage />);

    const todo = await screen.findByRole("link", {
      name: /Cafe Rose: an invoice was not made/,
    });
    expect(todo).toHaveAttribute("href", `/sales/orders/${ORDER_ID}`);
    expect(within(todo).getByText("Invoice failed")).toBeInTheDocument();
  });
});

describe("the sales guide", () => {
  it("walks through making the invoice from the event to the number", () => {
    renderPage(<GuidePage />);

    expect(
      screen.getByRole("heading", { name: "Making the invoices with n8n" }),
    ).toBeInTheDocument();
    const page = document.body.textContent ?? "";
    expect(page).toContain("sales.invoice_ready");
    expect(page).toContain("GET /api/v1/sales/invoice-records/");
    expect(page).toContain("/outcome");
    expect(page).toContain('"invoice_number"');
  });
});

describe("the invoices of an order on a phone", () => {
  it("keeps the number and the failure in sight, the hand-off behind a press", async () => {
    mockPhoneViewport();
    const user = showOrder([
      record("WZ/2026/0001", "invoiced", {
        invoice_number: "FV/118",
        invoice_url: "https://invoices.example/118",
      }),
      record("WZ/2026/0002", "failed", {
        failure_reason: "No tax number",
        retry_may_help: false,
      }),
    ]);

    const frame = within(await screen.findByTestId("order-invoices"));
    expect(frame.getByRole("link", { name: "FV/118" })).toHaveAttribute(
      "href",
      "https://invoices.example/118",
    );
    expect(frame.getByText("No tax number")).toBeInTheDocument();
    expect(frame.queryByRole("button", { name: /CSV/ })).toBeNull();
    const [, failed] = frame.getAllByTestId("order-invoice");
    await user.click(within(failed!).getByRole("button"));
    expect(frame.getAllByRole("button", { name: /CSV/ })).toHaveLength(1);
    expect(frame.getAllByRole("button", { name: /JSON/ })).toHaveLength(1);
  });
});
