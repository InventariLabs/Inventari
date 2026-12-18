import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { ModulesProvider } from "@/contexts/ModulesContext";
import { onePage } from "@/test/mocks/page";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";

import AddEquipmentPage from "../pages/AddEquipmentPage";

/**
 * A refused serial is not allowed to leave with the confirmation.
 *
 * The reader stays on the form with the failed rows they typed, each naming
 * its own reason, while the created rows leave so a correction cannot make
 * duplicates of them.
 */

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const bulkCreate = vi.fn();

const WORKSTATIONS = {
  id: "cat-ws",
  name: "Workstations",
  context_tag: "equipment",
  field_definitions: [
    { key: "cpu", label: "Processor", type: "text", visible: true },
  ],
};

beforeEach(() => {
  bulkCreate.mockReset();
  signInWith([
    "equipment:read",
    "equipment:write",
    "items:read",
    "items:write",
    "locations:read",
    "categories:read",
  ]);
  server.use(
    http.get("/api/v1/categories", () =>
      HttpResponse.json(onePage([WORKSTATIONS])),
    ),
    http.get("/api/v1/locations", () =>
      HttpResponse.json(
        onePage([{ id: "loc-1", name: "Server Room", items_count: 0 }]),
      ),
    ),
    http.get("/api/v1/equipment/models", () => HttpResponse.json(onePage([]))),
    http.get("/api/v1/organizations/my", () =>
      HttpResponse.json({ id: "org-1", name: "Org", currency: "PLN" }),
    ),
    http.post("/api/v1/equipment/items/bulk", () => {
      bulkCreate();
      return HttpResponse.json({
        created: 1,
        failed: 1,
        items: ["i-1"],
        errors: [
          {
            index: 1,
            serial_number: "SN-BAD",
            error: "Serial number already exists",
            code: "serial_number_exists",
          },
        ],
      });
    }),
  );
});

afterEach(() => {
  signOut();
});

function PageHeaderHost({ children }: { children: React.ReactNode }) {
  const [data, setData] = React.useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider value={{ data, setHeader: setData }}>
      {children}
    </PageHeaderContext.Provider>
  );
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ModulesProvider>
        <MemoryRouter initialEntries={["/equipment/add"]}>
          <PageHeaderHost>
            <Routes>
              <Route path="/equipment/add" element={<AddEquipmentPage />} />
              <Route path="/equipment/assets" element={<p>the asset list</p>} />
            </Routes>
          </PageHeaderHost>
        </MemoryRouter>
      </ModulesProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

async function fillBatch(user: ReturnType<typeof userEvent.setup>) {
  const category = await screen.findByLabelText(/^Category/);
  await screen.findByRole("option", { name: "Workstations" });
  await user.selectOptions(category, "cat-ws");

  await user.click(await screen.findByRole("combobox", { name: /^Location/ }));
  await user.click(await screen.findByText("Server Room"));
  expect(screen.getByRole("combobox", { name: /^Location/ })).toHaveTextContent(
    "Server Room",
  );

  await user.click(screen.getByRole("tab", { name: /Batch/ }));
  await user.type(
    screen.getByLabelText("Serial numbers"),
    "SN-OK{Enter}SN-BAD",
  );
}

describe("AddEquipmentPage — a partly refused batch", () => {
  it("names the refused serial, keeps its row, and stays on the form", async () => {
    const user = renderPage();
    await fillBatch(user);

    await user.click(
      await screen.findByRole("button", { name: "Create 2 assets" }),
    );

    await waitFor(() => expect(bulkCreate).toHaveBeenCalled());
    expect(
      await screen.findByText(/Serial number already exists/),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Some assets were not created"),
    ).toBeInTheDocument();
    expect(screen.getAllByDisplayValue("SN-BAD").length).toBeGreaterThan(0);
    expect(screen.queryAllByDisplayValue("SN-OK")).toHaveLength(0);
    expect(screen.queryByText("the asset list")).not.toBeInTheDocument();
  });

  it("hands the created asset its label and offers the download", async () => {
    server.use(
      http.post("/api/v1/labels/pool/from-codes", () =>
        HttpResponse.json([{ id: "l-1", short_code: "SN-OK" }]),
      ),
      http.post("/api/v1/labels/pool/SN-OK/assign-item", () =>
        HttpResponse.json({ id: "l-1", short_code: "SN-OK" }),
      ),
    );
    const user = renderPage();
    await fillBatch(user);
    await user.click(screen.getByLabelText("Generate & assign QR labels"));

    await user.click(
      await screen.findByRole("button", { name: "Create 2 assets" }),
    );

    expect(
      await screen.findByText(
        "QR labels for the created assets are ready to download.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Download labels (PNG)" }),
    ).toBeInTheDocument();
    expect(screen.getAllByDisplayValue("SN-BAD").length).toBeGreaterThan(0);
  });
});
