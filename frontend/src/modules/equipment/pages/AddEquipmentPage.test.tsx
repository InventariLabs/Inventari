import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { http, HttpResponse } from "msw";

import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { onePage } from "@/test/mocks/page";

import AddEquipmentPage from "./AddEquipmentPage";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/contexts/ModulesContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/contexts/ModulesContext")>()),
  useModules: () => ({
    enabledModules: ["equipment"],
    isModuleEnabled: () => true,
    isLoading: false,
    refreshModules: vi.fn(),
  }),
}));

const WORKSTATIONS = {
  id: "cat-ws",
  name: "Workstations",
  code: null,
  context_tag: "equipment",
  field_definitions: [
    { key: "cpu", label: "Processor", type: "text", visible: true },
    {
      key: "serial_number",
      label: "Serial Number",
      type: "text",
      visible: true,
    },
    {
      key: "asset_tag",
      label: "Asset Tag",
      type: "text",
      visible: true,
    },
    // Owned by the purchase card; the category must not draw it twice.
    { key: "warranty_until", label: "Warranty", type: "date", visible: true },
    { key: "secret", label: "Hidden note", type: "text", visible: false },
  ],
};

let categoryReads: number;

beforeEach(() => {
  categoryReads = 0;
  signInWith([
    "equipment:read",
    "equipment:write",
    "items:read",
    "items:write",
    "locations:read",
    "locations:write",
    "categories:read",
  ]);
  server.use(
    http.get("/api/v1/categories", () => {
      categoryReads++;
      return HttpResponse.json(onePage([WORKSTATIONS]));
    }),
    http.get("/api/v1/locations", () =>
      HttpResponse.json(
        onePage([{ id: "loc-1", name: "Server Room", items_count: 0 }]),
      ),
    ),
    http.get("/api/v1/equipment/models", () => HttpResponse.json(onePage([]))),
    http.get("/api/v1/organizations/my", () =>
      HttpResponse.json({ id: "org-1", name: "Org", currency: "EUR" }),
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
      <output aria-label="Level above">
        {[data.backTo, data.backLabel].filter(Boolean).join(" ")}
      </output>
      {children}
    </PageHeaderContext.Provider>
  );
}

function renderPage(path = "/equipment/add") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <PageHeaderHost>
          <Routes>
            <Route path="/equipment/add" element={<AddEquipmentPage />} />
            <Route path="/equipment/:id/edit" element={<AddEquipmentPage />} />
            <Route path="/equipment/:id" element={<p>the asset card</p>} />
            <Route path="/equipment/assets" element={<p>the asset list</p>} />
          </Routes>
        </PageHeaderHost>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

/**
 * The add form grows with the chosen category, switches to a batch of
 * serials, and leaves for the list on Cancel. The failures caught: a
 * category's own fields never shown (or the dedicated date field drawn
 * twice, or a hidden one shown), a batch mode that still offers the single
 * save, and a failed picker list whose retry asks for nothing.
 */
describe("AddEquipmentPage — the form around the record", () => {
  it("shows the chosen category's visible fields, once each", async () => {
    const user = renderPage();

    const category = await screen.findByLabelText(/^Category/);
    expect(
      screen.getByRole("status", { name: "Level above" }),
    ).toHaveTextContent(/^\/equipment\/assets$/);
    await waitFor(() =>
      expect(
        screen.getByRole("option", { name: "Workstations" }),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByLabelText("Processor")).not.toBeInTheDocument();

    await user.selectOptions(category, "cat-ws");
    expect(await screen.findByLabelText("Processor")).toBeInTheDocument();
    expect(screen.queryByLabelText("Hidden note")).not.toBeInTheDocument();
    // The purchase card's own field, and no second one from the category.
    expect(
      screen.getAllByText("Warranty Until", { selector: "label" }),
    ).toHaveLength(1);
  });

  it("trades the single save for the serials panel in batch mode", async () => {
    const user = renderPage();
    await screen.findByLabelText(/^Category/);
    expect(
      screen.getByRole("button", { name: /Save Asset/ }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /Batch/ }));
    expect(
      screen.queryByRole("button", { name: /Save Asset/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Paste list" })).toBeInTheDocument();

    // The panel's own Cancel leaves the form for the list.
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("the asset list")).toBeInTheDocument();
  });

  it("offers no shared serial number or inventory number in batch mode", async () => {
    const user = renderPage();
    const category = await screen.findByLabelText(/^Category/);
    await waitFor(() =>
      expect(
        screen.getByRole("option", { name: "Workstations" }),
      ).toBeInTheDocument(),
    );
    await user.selectOptions(category, "cat-ws");
    expect(await screen.findByLabelText("Serial Number")).toBeInTheDocument();
    expect(screen.getByLabelText("Asset Tag")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /Batch/ }));
    expect(screen.queryByLabelText("Serial Number")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Asset Tag")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Processor")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /Single/ }));
    expect(await screen.findByLabelText("Serial Number")).toBeInTheDocument();
    expect(screen.getByLabelText("Asset Tag")).toBeInTheDocument();
  });

  // The location field searches the server itself and says in its own panel
  // when a search failed; the page-level retry is left with the categories.
  it("asks for the categories again when they failed to load", async () => {
    server.use(
      http.get("/api/v1/categories", () => {
        categoryReads++;
        return HttpResponse.json({}, { status: 500 });
      }),
    );
    const user = renderPage();

    await screen.findByText(/Categories or locations could not be loaded/);
    const before = categoryReads;
    await user.click(screen.getByRole("button", { name: /try again/i }));

    await waitFor(() => expect(categoryReads).toBeGreaterThan(before));
    expect(screen.getByRole("button", { name: /Save Asset/ })).toBeDisabled();
  });

  it("opens the quick location form beside the location picker and closes it", async () => {
    const user = renderPage();
    await screen.findByLabelText(/^Category/);

    await user.click(screen.getByRole("button", { name: "Add Location" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Location" });
    await user.click(
      within(dialog).getByText("Cancel", { selector: "button" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Add Location" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("does not offer a refused status change on a checked-out asset", async () => {
    // Saving AVAILABLE on a handed-out asset is refused by the server; the
    // edit form must not offer it only to take the answer back. The category
    // carries the status field, and the assignment read says it is open.
    server.use(
      http.get("/api/v1/categories", () =>
        HttpResponse.json(
          onePage([
            {
              id: "cat-status",
              name: "Laptops",
              code: null,
              context_tag: "equipment",
              field_definitions: [
                {
                  key: "equipment_status",
                  label: "Status",
                  type: "select",
                  visible: true,
                  options: ["AVAILABLE", "DEPLOYED", "MAINTENANCE", "RETIRED"],
                },
              ],
            },
          ]),
        ),
      ),
      http.get("/api/v1/items/eq-1", () =>
        HttpResponse.json({
          id: "eq-1",
          name: "HP EliteBook",
          barcode: null,
          category_id: "cat-status",
          location_id: "loc-1",
          quantity: 1,
          added_date: "2024-01-01T00:00:00Z",
          created_at: "2024-01-01T00:00:00Z",
          updated_at: "2024-01-01T00:00:00Z",
          metadata: { equipment: { equipment_status: "DEPLOYED" } },
        }),
      ),
      http.get("/api/v1/equipment/assignments/item/eq-1", () =>
        HttpResponse.json(onePage([{ id: "a1", checked_in_at: null }])),
      ),
    );
    renderPage("/equipment/eq-1/edit");

    const status = await screen.findByLabelText("Status");
    // The level above an asset's form is the asset, by its name.
    await waitFor(() =>
      expect(
        screen.getByRole("status", { name: "Level above" }),
      ).toHaveTextContent(/^\/equipment\/eq-1 HP EliteBook$/),
    );
    await waitFor(() => expect(status).toBeDisabled());
    expect(
      within(status).queryByRole("option", { name: "Available" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Cannot change the status — return the asset first"),
    ).toBeInTheDocument();
  });
});

describe("AddEquipmentPage — an account short of a permission", () => {
  function renderAt(path: string, permissions = ["equipment:read"]) {
    signInWith(permissions);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[path]}>
          <PageHeaderHost>
            <Routes>
              <Route path="/equipment/add" element={<AddEquipmentPage />} />
              <Route
                path="/equipment/:id/edit"
                element={<AddEquipmentPage />}
              />
              <Route path="/equipment/:id" element={<p>the asset card</p>} />
              <Route path="/equipment" element={<p>the register</p>} />
            </Routes>
          </PageHeaderHost>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    return userEvent.setup();
  }

  it.each([
    [["equipment:write"]],
    [["equipment:write", "locations:read"]],
    [["equipment:write", "categories:read"]],
  ])(
    "is told what it lacks when %j cannot open the lists the form requires",
    (permissions) => {
      renderAt("/equipment/add", permissions);

      expect(
        screen.getByText(/needs the permission “View equipment”/),
      ).toBeInTheDocument();
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    },
  );

  it.each([
    [["equipment:write", "equipment:read"]],
    [["equipment:write", "warehouse:read"]],
    [["equipment:write", "locations:read", "categories:read"]],
  ])("gets the form when %j opens both lists", async (permissions) => {
    renderAt("/equipment/add", permissions);

    expect(
      await screen.findByRole("textbox", { name: /^name/i }),
    ).toBeInTheDocument();
  });

  it("is taken from the edit form to the asset it may look at", async () => {
    const user = renderAt("/equipment/eq-1/edit");
    expect(screen.getByText(/you can view this/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open the asset" }));
    expect(await screen.findByText("the asset card")).toBeInTheDocument();
  });

  it("is taken from the add form back to the register", async () => {
    const user = renderAt("/equipment/add");
    await user.click(screen.getByRole("button", { name: "Back to list" }));
    expect(await screen.findByText("the register")).toBeInTheDocument();
  });
});

describe("AddEquipmentPage — a refused status change", () => {
  it("marks the status field with the server's sentence", async () => {
    server.use(
      http.get("/api/v1/categories", () =>
        HttpResponse.json(
          onePage([
            {
              ...WORKSTATIONS,
              field_definitions: [
                {
                  key: "equipment_status",
                  label: "Status",
                  type: "select",
                  visible: true,
                  options: ["AVAILABLE", "DEPLOYED", "MAINTENANCE"],
                },
              ],
            },
          ]),
        ),
      ),
      http.get("/api/v1/items/item-1", () =>
        HttpResponse.json({
          id: "item-1",
          name: "Laptop",
          category_id: "cat-ws",
          location_id: "loc-1",
          metadata: { equipment: { equipment_status: "DEPLOYED" } },
        }),
      ),
      http.put("/api/v1/items/item-1", () =>
        HttpResponse.json(
          {
            detail: {
              code: "EQUIPMENT_ASSIGNED",
              message: "The asset is still checked out.",
            },
          },
          { status: 422 },
        ),
      ),
    );
    const user = renderPage("/equipment/item-1/edit");

    const status = await screen.findByRole("combobox", { name: /Status/ });
    await user.selectOptions(status, "AVAILABLE");
    await user.click(screen.getByRole("button", { name: /Save/ }));

    await waitFor(() => expect(status).toHaveAttribute("aria-invalid", "true"));
    expect(status).toHaveAccessibleDescription(
      "The asset is still checked out.",
    );
  });
});
