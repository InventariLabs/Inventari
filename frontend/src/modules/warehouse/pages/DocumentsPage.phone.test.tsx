import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import DocumentsPage from "@/modules/warehouse/pages/DocumentsPage";
import type { WarehouseDocument } from "@/modules/warehouse/types";
import { signInWith, signOut } from "@/test/auth";
import { documentRow } from "@/test/factories/documents";
import { server } from "@/test/mocks/server";
import { onePage } from "@/test/mocks/page";
import { renderRouted } from "@/test/utils";
import { mockPhoneViewport } from "@/test/viewport";

const mockNavigate = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router-dom")>()),
  useNavigate: () => mockNavigate,
}));

vi.mock("@/contexts/ModulesContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/contexts/ModulesContext")>()),
  useModules: () => ({
    enabledModules: ["warehouse", "partners"],
    isModuleEnabled: () => true,
    isLoading: false,
    refreshModules: vi.fn(),
  }),
}));

/** Below `md` the list is the shared phone one: rows, one sheet, one menu. */

const document = (over: Record<string, unknown>) =>
  documentRow({
    organization_id: "org-1",
    type: "IN",
    status: "COMPLETED",
    partner_id: "p-1",
    partner_snapshot: { name: "Nowak" },
    corrects_document_id: null,
    source_location_id: null,
    target_location_id: "loc-1",
    target_location_name: "Shelf",
    scheduled_date: null,
    notes: null,
    external_reference: null,
    lines: [],
    created_at: "2026-03-04T09:00:00Z",
    updated_at: "2026-03-04T09:00:00Z",
    ...over,
  } as unknown as WarehouseDocument);

let asks: URLSearchParams[] = [];

function PageHeaderHost({ children }: { children: ReactNode }) {
  const [data, setData] = useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider value={{ data, setHeader: setData }}>
      <div data-testid="page-header">{data.actions}</div>
      {children}
    </PageHeaderContext.Provider>
  );
}

function renderList() {
  return renderRouted(
    <PageHeaderHost>
      <DocumentsPage />
    </PageHeaderHost>,
    { address: "/warehouse" },
  );
}

const header = () => within(screen.getByTestId("page-header"));

beforeEach(() => {
  asks = [];
  mockPhoneViewport();
  mockNavigate.mockClear();
  server.use(
    http.get("/api/v1/warehouse/documents", ({ request }) => {
      asks.push(new URL(request.url).searchParams);
      return HttpResponse.json(
        onePage([
          document({ id: "d-1", number: "IN/2026/024" }),
          document({
            id: "d-2",
            number: "DRAFT-33FEA44A36CB",
            status: "DRAFT",
          }),
        ]),
      );
    }),
    http.get("/api/v1/warehouse/profile", () =>
      HttpResponse.json({ value_tracking_enabled: true }),
    ),
    http.get("/api/v1/locations", () =>
      HttpResponse.json(
        onePage([
          {
            id: "loc-1",
            name: "Shelf 2",
            full_path: "Main warehouse › Cold room › Shelf 2",
          },
        ]),
      ),
    ),
  );
  signInWith(["warehouse:read", "warehouse:write"]);
});

afterEach(() => signOut());

describe("Documents list — on a phone", () => {
  it("names a draft by its type and a place by the end of its path", async () => {
    renderList();
    const rows = await screen.findAllByTestId("document-row");

    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Nowak");
    expect(rows[0]).not.toHaveTextContent("Receipt");
    expect(rows[1]).toHaveTextContent("Receipt · Nowak");
    expect(
      within(rows[1]).getByRole("button", { name: "Draft 36CB" }),
    ).toBeInTheDocument();
    await waitFor(() => expect(rows[0]).toHaveTextContent("Shelf 2"));
    expect(rows[0]).not.toHaveTextContent("Cold room");
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("opens a document from its row, and keeps the row's menu", async () => {
    const user = userEvent.setup();
    renderList();
    await screen.findByText("IN/2026/024");

    await user.click(screen.getByRole("button", { name: "IN/2026/024" }));
    expect(mockNavigate).toHaveBeenCalledWith("/warehouse/documents/d-1");
    expect(
      screen.getByRole("button", { name: /actions for IN\/2026\/024/i }),
    ).toBeInTheDocument();
  });

  it("selects from the header's menu, and drops the boxes on Cancel", async () => {
    const user = userEvent.setup();
    renderList();
    await screen.findByText("IN/2026/024");
    expect(header().getByRole("button", { name: "New" })).toBeInTheDocument();

    await user.click(header().getByRole("button", { name: "More actions" }));
    const menu = within(await screen.findByRole("dialog"));
    expect(
      menu.getAllByRole("button").map((b) => b.textContent?.trim()),
    ).toEqual(["Opening stock", "Select"]);
    await user.click(menu.getByRole("button", { name: "Select" }));

    expect(
      screen.getByRole("checkbox", { name: "Select all" }),
    ).not.toBeChecked();
    mockNavigate.mockClear();
    await user.click(screen.getByRole("button", { name: "IN/2026/024" }));
    expect(
      screen.getByRole("checkbox", { name: /IN\/2026\/024/ }),
    ).toBeChecked();
    expect(mockNavigate).not.toHaveBeenCalled();

    await user.click(header().getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("lets a viewer select, and offers nothing that writes", async () => {
    signInWith(["warehouse:read"]);
    const user = userEvent.setup();
    renderList();
    await screen.findByText("IN/2026/024");

    expect(
      header().queryByRole("button", { name: "New" }),
    ).not.toBeInTheDocument();
    await user.click(header().getByRole("button", { name: "More actions" }));
    const menu = within(await screen.findByRole("dialog"));
    expect(
      menu.getAllByRole("button").map((b) => b.textContent?.trim()),
    ).toEqual(["Select"]);
  });

  it("filters and orders from one sheet, and clears it in one press", async () => {
    const user = userEvent.setup();
    renderList();
    await screen.findByText("IN/2026/024");
    const filters = screen.getByRole("button", {
      name: /^Filters and sorting/,
    });

    await user.click(filters);
    const sheet = within(
      await screen.findByRole("dialog", { name: "Filters and sorting" }),
    );
    await user.selectOptions(
      sheet.getByRole("combobox", { name: "Type" }),
      "OUT",
    );
    await user.selectOptions(
      sheet.getByRole("combobox", { name: "Status" }),
      "DRAFT",
    );
    await user.selectOptions(
      sheet.getByRole("combobox", { name: "Order" }),
      "number_asc",
    );
    await waitFor(() => {
      expect(asks.at(-1)?.get("type")).toBe("OUT");
      expect(asks.at(-1)?.get("status")).toBe("DRAFT");
      expect(asks.at(-1)?.get("sort_by")).toBe("number");
    });
    await user.click(sheet.getByRole("button", { name: "Show" }));
    expect(filters).toHaveTextContent("2");

    await user.click(filters);
    await user.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => {
      expect(asks.at(-1)?.get("type")).toBeNull();
      expect(asks.at(-1)?.get("status")).toBeNull();
      expect(asks.at(-1)?.get("sort_by")).toBe("document_date");
    });
    expect(filters).not.toHaveTextContent("2");
  });
});
