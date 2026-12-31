import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import LabelPoolPage from "./LabelPoolPage";
import { useAuthStore } from "@/store/authStore";
import { useSettingsStore } from "@/store/settingsStore";
import enLabels from "@/i18n/locales/en/labels.json";
import { server } from "@/test/mocks/server";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { signInWith } from "@/test/auth";
import { onePage } from "@/test/mocks/page";
import { toast } from "sonner";
import { mockPhoneViewport } from "@/test/viewport";
import { queryKeys } from "@/hooks/queries/keys";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const mockSetHeader = vi.fn();

const createQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

/**
 * Answers the PNG export and records the labels it was asked for. The print
 * preview renders its sheet from that export a moment after it opens, so a
 * test that opens the preview waits for the request: left unanswered, it
 * fires after the test's own handlers are gone and fails the run as an
 * unmocked request.
 */
const captureExport = () => {
  window.URL.createObjectURL = vi.fn(() => "blob:label-sheet");
  window.URL.revokeObjectURL = vi.fn();
  const exported: string[] = [];
  server.use(
    http.get("/api/v1/labels/pool/export/png", ({ request }) => {
      exported.push(...new URL(request.url).searchParams.getAll("label_ids"));
      return new HttpResponse(new Blob(["png"]), {
        headers: { "Content-Type": "image/png" },
      });
    }),
  );
  return exported;
};

describe("LabelPoolPage", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = createQueryClient();
    vi.clearAllMocks();
    server.use(
      http.get("/api/v1/labels/pool", () =>
        HttpResponse.json({
          items: [
            {
              id: "1",
              short_code: "STM-0001",
              label_type: "GENERIC",
              is_assigned: false,
              printed_at: null,
              is_item_deleted: false,
              description: null,
              created_at: new Date().toISOString(),
            },
            {
              id: "2",
              short_code: "STM-0002",
              label_type: "GENERIC",
              is_assigned: false,
              printed_at: null,
              is_item_deleted: false,
              description: null,
              created_at: new Date().toISOString(),
            },
          ],
          total: 2,
          limit: 50,
          offset: 0,
          has_more: false,
        }),
      ),
      http.post("/api/v1/labels/pool/generate", () =>
        HttpResponse.json({ message: "Success" }, { status: 201 }),
      ),
      http.delete(
        "/api/v1/labels/pool/1",
        () => new HttpResponse(null, { status: 204 }),
      ),
      http.get("/api/v1/locations", () => HttpResponse.json(onePage([]))),
    );
    useAuthStore.setState({
      user: {
        is_blocked: false,
        is_superuser: false,
        is_active: true,
        id: "1",
        full_name: "Test User",
        email: "test@example.com",
        preferred_language: "en",
        role: "user",
        // Generating and deleting labels go through the Core labels API,
        // which asks for `items:write`.
        permissions: ["items:read", "items:write"],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      isAuthenticated: true,
    });
  });

  it("should render label pool with data", async () => {
    render(
      <PageHeaderContext.Provider
        value={{ data: {}, setHeader: mockSetHeader }}
      >
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <LabelPoolPage />
          </MemoryRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    expect(await screen.findByText(/STM-0001/i)).toBeInTheDocument();
    expect(screen.getByText(/STM-0002/i)).toBeInTheDocument();
    expect(screen.getByText(/2 labels/i)).toBeInTheDocument();
  });

  it("should register generate button in page header", async () => {
    render(
      <PageHeaderContext.Provider
        value={{ data: {}, setHeader: mockSetHeader }}
      >
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <LabelPoolPage />
          </MemoryRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    await screen.findByText(/STM-0001/i);

    expect(mockSetHeader).toHaveBeenCalledWith(
      expect.objectContaining({ actions: expect.anything() }),
    );
  });

  it("should handle download selected labels", async () => {
    const exported = captureExport();
    render(
      <PageHeaderContext.Provider
        value={{ data: {}, setHeader: mockSetHeader }}
      >
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <LabelPoolPage />
          </MemoryRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    // Select the first label card
    const labelCard = await screen.findByText(/STM-0001/i);
    fireEvent.click(labelCard);

    const downloadBtn = await screen.findByText(/Print Preview/i);
    fireEvent.click(downloadBtn);

    // Should show preview modal - check for multiple instances if needed, or specific role
    const previewTitles = await screen.findAllByText(/Print Preview/i);
    expect(previewTitles.length).toBeGreaterThan(0);
    await waitFor(() => expect(exported).toEqual(["1"]));
  });

  /**
   * The selection is a passing state: its actions sit in a floating toolbar, not
   * in a band of the page that is present whether or not the selection still
   * matters.
   */
  it("puts the actions for a selection in a floating toolbar", async () => {
    render(
      <PageHeaderContext.Provider
        value={{ data: {}, setHeader: mockSetHeader }}
      >
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <LabelPoolPage />
          </MemoryRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    await screen.findByText(/STM-0001/i);
    expect(screen.queryByRole("toolbar")).toBeNull();

    fireEvent.click(screen.getAllByRole("checkbox")[1]);

    const toolbar = await screen.findByRole("toolbar");
    expect(within(toolbar).getByText("1 selected")).toBeInTheDocument();
    expect(
      within(toolbar).getByRole("button", { name: /Delete Selected/i }),
    ).toBeInTheDocument();
  });

  /**
   * Freshly generated labels carry neither a description nor an item,
   * so the description column was a column of dashes taking width from the
   * columns that had something to say.
   */
  describe("the description column", () => {
    const renderPage = () =>
      render(
        <PageHeaderContext.Provider
          value={{ data: {}, setHeader: mockSetHeader }}
        >
          <QueryClientProvider client={queryClient}>
            <MemoryRouter>
              <LabelPoolPage />
            </MemoryRouter>
          </QueryClientProvider>
        </PageHeaderContext.Provider>,
      );

    it("is dropped when no label on the page fills it", async () => {
      renderPage();

      await screen.findByText(/STM-0001/i);
      expect(screen.queryByText(/Description \(Internal use\)/i)).toBeNull();
    });

    it("is kept as soon as one label fills it", async () => {
      server.use(
        http.get("/api/v1/labels/pool", () =>
          HttpResponse.json({
            items: [
              {
                id: "1",
                short_code: "STM-0001",
                label_type: "GENERIC",
                is_assigned: false,
                printed_at: null,
                is_item_deleted: false,
                description: "Cold storage batch",
                created_at: new Date().toISOString(),
              },
            ],
            total: 1,
            limit: 50,
            offset: 0,
            has_more: false,
          }),
        ),
      );

      renderPage();

      await screen.findByText(/STM-0001/i);
      expect(
        screen.getByText(/Description \(Internal use\)/i),
      ).toBeInTheDocument();
      expect(screen.getAllByText("Cold storage batch").length).toBeGreaterThan(
        0,
      );
    });
  });

  /**
   * The preview modal is reachable without checking anything: the row and the
   * card open it for a single label. Its download button read ``selectedIds``,
   * which is empty on that path, and returned before firing a request — no
   * network call, no error, a button that did nothing.
   */
  describe("the download button in the preview", () => {
    const renderPage = () =>
      render(
        <PageHeaderContext.Provider
          value={{ data: {}, setHeader: mockSetHeader }}
        >
          <QueryClientProvider client={queryClient}>
            <MemoryRouter>
              <LabelPoolPage />
            </MemoryRouter>
          </QueryClientProvider>
        </PageHeaderContext.Provider>,
      );

    beforeEach(() => {
      window.URL.createObjectURL = vi.fn(() => "blob:label-batch");
      window.URL.revokeObjectURL = vi.fn();
      // jsdom implements no navigation — the download anchor's click would
      // land on "Not implemented: navigation" after the test ends.
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
        () => {},
      );
    });

    it("exports the label the preview is showing, with nothing checked", async () => {
      const exported = captureExport();

      renderPage();
      await screen.findByText(/STM-0001/i);

      fireEvent.click(
        (await screen.findAllByRole("button", { name: /Print Preview/i }))[0],
      );
      // One row, one label in the operation: the action says so, not "batch".
      fireEvent.click(
        await screen.findByRole("button", { name: /Download 1 label/i }),
      );

      await waitFor(() => expect(exported).toEqual(["1"]));
    });

    it("exports every checked label when the preview was opened in bulk", async () => {
      const exported = captureExport();

      renderPage();
      await screen.findByText(/STM-0001/i);

      const checkboxes = screen.getAllByRole("checkbox");
      fireEvent.click(checkboxes[1]);
      fireEvent.click(checkboxes[2]);

      // The selection's actions moved into the floating toolbar, which carries
      // the count itself — so the button no longer repeats it in its label.
      const toolbar = await screen.findByRole("toolbar");
      expect(within(toolbar).getByText("2 selected")).toBeInTheDocument();
      fireEvent.click(
        within(toolbar).getByRole("button", { name: /Print Preview/i }),
      );
      fireEvent.click(
        await screen.findByRole("button", { name: /Download 2 labels/i }),
      );

      await waitFor(() => expect(exported).toEqual(["1", "2"]));
    });

    it("keeps a description typed in the preview when the pool refetches", async () => {
      captureExport();
      let calls = 0;
      let refreshed = false;
      server.use(
        http.get("/api/v1/labels/pool", () => {
          calls += 1;
          return HttpResponse.json({
            items: [
              {
                id: "1",
                short_code: "STM-0001",
                label_type: "GENERIC",
                is_assigned: false,
                printed_at: null,
                is_item_deleted: false,
                description: refreshed
                  ? "Refreshed description"
                  : "Cold storage batch",
                created_at: new Date().toISOString(),
              },
            ],
            total: 1,
            limit: 50,
            offset: 0,
            has_more: false,
          });
        }),
      );

      renderPage();
      await screen.findByText(/STM-0001/i);
      fireEvent.click(
        (await screen.findAllByRole("button", { name: /Print Preview/i }))[0],
      );

      const description = await screen.findByLabelText(
        "Label Description (on PNG)",
      );
      expect(description).toHaveValue("Cold storage batch");
      fireEvent.change(description, { target: { value: "Grandma's jam" } });

      refreshed = true;
      await act(async () => {
        await queryClient.invalidateQueries({
          queryKey: queryKeys.labels.all,
        });
      });
      expect(
        (await screen.findAllByText("Refreshed description")).length,
      ).toBeGreaterThan(0);
      expect(calls).toBeGreaterThan(1);

      // The refresh brings a new label object; the description the reader
      // typed belongs to the preview, not to the list response.
      expect(screen.getByLabelText("Label Description (on PNG)")).toHaveValue(
        "Grandma's jam",
      );
    });

    it("says the operation's size in labels, copies included", async () => {
      // Copies multiply what the file will hold; a name that ignored them
      // would promise one label and deliver three.
      const exported = captureExport();

      renderPage();
      await screen.findByText(/STM-0001/i);

      fireEvent.click(
        (await screen.findAllByRole("button", { name: /Print Preview/i }))[0],
      );
      fireEvent.change(await screen.findByLabelText(/copies per label/i), {
        target: { value: "3" },
      });

      const download = await screen.findByRole("button", {
        name: /Download 3 labels/i,
      });
      fireEvent.click(download);

      await waitFor(() => expect(exported).toEqual(["1", "1", "1"]));
    });

    it("remembers the downloaded sizes per content and opens at them after a reload", async () => {
      useSettingsStore.setState({
        defaultLabelWidth: 50,
        defaultLabelHeight: 24,
        labelSizeWithDescription: null,
        labelSizeWithoutDescription: null,
      });
      window.URL.createObjectURL = vi.fn(() => "blob:sheet");
      window.URL.revokeObjectURL = vi.fn();
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
        () => {},
      );
      const requests: URLSearchParams[] = [];
      server.use(
        http.get("/api/v1/labels/pool", () =>
          HttpResponse.json({
            items: [
              {
                id: "1",
                short_code: "STM-0001",
                label_type: "GENERIC",
                is_assigned: false,
                printed_at: null,
                is_item_deleted: false,
                description: "Minced beef",
                created_at: new Date().toISOString(),
              },
            ],
            total: 1,
            limit: 50,
            offset: 0,
            has_more: false,
          }),
        ),
        http.get("/api/v1/labels/pool/export/png", ({ request }) => {
          requests.push(new URL(request.url).searchParams);
          return new HttpResponse(new Blob(["png"]), {
            headers: { "Content-Type": "image/png" },
          });
        }),
      );

      const { unmount } = renderPage();
      await screen.findByText(/STM-0001/i);
      fireEvent.click(
        (await screen.findAllByRole("button", { name: /Print Preview/i }))[0],
      );
      fireEvent.click(
        await screen.findByRole("button", {
          name: `${enLabels.previewModal.preset.tape} 50×18`,
        }),
      );
      fireEvent.click(
        await screen.findByRole("button", { name: /Download 1 label/i }),
      );
      await waitFor(() =>
        expect(useSettingsStore.getState().labelSizeWithDescription).toEqual({
          width: 50,
          height: 18,
        }),
      );

      fireEvent.click(
        (await screen.findAllByRole("button", { name: /Print Preview/i }))[0],
      );
      fireEvent.click(
        await screen.findByRole("radio", {
          name: enLabels.previewModal.content.qrOnly,
        }),
      );
      fireEvent.click(
        await screen.findByRole("button", { name: /Download 1 label/i }),
      );
      await waitFor(() =>
        expect(useSettingsStore.getState().labelSizeWithoutDescription).toEqual(
          { width: 20, height: 18 },
        ),
      );
      expect(useSettingsStore.getState().labelSizeWithDescription).toEqual({
        width: 50,
        height: 18,
      });
      expect(requests.at(-1)?.get("width")).toBe("20");
      expect(requests.at(-1)?.get("height")).toBe("18");

      const persisted = localStorage.getItem("inventari-settings");
      expect(persisted).not.toBeNull();
      unmount();
      useSettingsStore.setState({
        labelSizeWithDescription: null,
        labelSizeWithoutDescription: null,
        defaultLabelWidth: 50,
        defaultLabelHeight: 24,
      });
      localStorage.setItem("inventari-settings", persisted as string);
      await useSettingsStore.persist.rehydrate();

      renderPage();
      await screen.findByText(/STM-0001/i);
      fireEvent.click(
        (await screen.findAllByRole("button", { name: /Print Preview/i }))[0],
      );
      expect(await screen.findByLabelText("Width (mm)")).toHaveValue(50);
      expect(screen.getByLabelText("Height (mm)")).toHaveValue(18);

      fireEvent.click(
        screen.getByRole("radio", {
          name: enLabels.previewModal.content.qrOnly,
        }),
      );
      expect(screen.getByLabelText("Width (mm)")).toHaveValue(20);
      expect(screen.getByLabelText("Height (mm)")).toHaveValue(18);
    });
  });

  it("should call delete API when trash button clicked", async () => {
    const deleted: string[] = [];
    server.use(
      http.delete("/api/v1/labels/pool/:id", ({ params }) => {
        deleted.push(String(params.id));
        return new HttpResponse(null, { status: 204 });
      }),
    );

    render(
      <PageHeaderContext.Provider
        value={{ data: {}, setHeader: mockSetHeader }}
      >
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <LabelPoolPage />
          </MemoryRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    // By its own test id: the old lookup searched for
    // svg[data-testid="icon-trash2"], which no icon carries, so `if (trashBtn)`
    // meant the test never clicked anything.
    const trashBtn = (await screen.findAllByTestId("label-delete-btn"))[0];
    fireEvent.click(trashBtn);

    // Deletion goes through the in-app ConfirmDialog, not window.confirm —
    // which the old test stubbed, so nothing was ever confirmed.
    const confirmBtn = await screen.findByRole("button", { name: "Delete" });
    fireEvent.click(confirmBtn);

    await waitFor(() => expect(deleted).toEqual(["1"]));
  });

  it("keeps the question open, with the reason, when the delete is refused", async () => {
    server.use(
      http.delete("/api/v1/labels/pool/:id", () =>
        HttpResponse.json(
          { detail: { code: "X", message: "This label is in use." } },
          { status: 409 },
        ),
      ),
    );
    render(
      <PageHeaderContext.Provider
        value={{ data: {}, setHeader: mockSetHeader }}
      >
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <LabelPoolPage />
          </MemoryRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    fireEvent.click((await screen.findAllByTestId("label-delete-btn"))[0]);
    const question = await screen.findByRole("alertdialog");
    fireEvent.click(within(question).getByRole("button", { name: "Delete" }));

    expect(await within(question).findByRole("alert")).toHaveTextContent(
      "This label is in use.",
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("gives every icon button a name that says which label it acts on", async () => {
    // Fifty trash icons with no accessible name at all, and a header checkbox
    // that the products list calls "Select all" and this one called nothing.
    render(
      <PageHeaderContext.Provider
        value={{ data: {}, setHeader: mockSetHeader }}
      >
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <LabelPoolPage />
          </MemoryRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    expect(
      await screen.findByRole("button", { name: "Delete label STM-0001" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: "Select label STM-0002" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: "Select all" }),
    ).toBeInTheDocument();
  });

  it("does not report an empty pool, or a count of zero, when the request failed", async () => {
    // The invitation this replaces — "no labels yet / generate the first
    // labels" — prints a second set of codes for stickers already on shelves.
    server.use(
      http.get(
        "/api/v1/labels/pool",
        () => new HttpResponse(null, { status: 500 }),
      ),
    );

    render(
      <PageHeaderContext.Provider
        value={{ data: {}, setHeader: mockSetHeader }}
      >
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <LabelPoolPage />
          </MemoryRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    expect(await screen.findByText("An error occurred")).toBeInTheDocument();
    expect(screen.queryByText(/no labels yet/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/0 labels/i)).not.toBeInTheDocument();
  });

  it("leaves the primary slot to the header's generate on the empty pool", async () => {
    // The header already carries the view's one filled generate button; the
    // empty pool does not repeat it as a second filled one. The entry stays,
    // demoted rather than removed, because the empty pool is where the reader
    // decides to make the first codes.
    server.use(
      http.get("/api/v1/labels/pool", () =>
        HttpResponse.json({
          items: [],
          total: 0,
          limit: 50,
          offset: 0,
          has_more: false,
        }),
      ),
    );

    render(
      <PageHeaderContext.Provider
        value={{ data: {}, setHeader: mockSetHeader }}
      >
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <LabelPoolPage />
          </MemoryRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    const generate = await screen.findByRole("button", {
      name: /generate the first labels/i,
    });
    // EmptyStateAction's filled face is bg-primary-600; the outline carry
    // has neither filled class.
    expect(generate).not.toHaveClass("bg-primary-600");
    expect(generate).not.toHaveClass("bg-primary-700");
  });

  /**
   * The page's own handlers: every one of them is a closure that only a click
   * reaches, and a click that lands nowhere (a stale setter, a wrong id) looks
   * fine until somebody uses the screen.
   */
  describe("what the page's controls do", () => {
    const poolItem = (id: string, code: string, assigned = false) => ({
      id,
      short_code: code,
      label_type: "GENERIC",
      is_assigned: assigned,
      assigned_item_name: assigned ? "Router" : null,
      printed_at: null,
      is_item_deleted: false,
      description: null,
      created_at: new Date().toISOString(),
    });

    const renderPage = () =>
      render(
        <PageHeaderContext.Provider
          value={{ data: {}, setHeader: mockSetHeader }}
        >
          <QueryClientProvider client={queryClient}>
            <MemoryRouter>
              <LabelPoolPage />
            </MemoryRouter>
          </QueryClientProvider>
        </PageHeaderContext.Provider>,
      );

    /** Serves a pool of `total` labels and records every query it is asked. */
    const servePool = (total: number, items = [poolItem("1", "STM-0001")]) => {
      const queries: URLSearchParams[] = [];
      server.use(
        http.get("/api/v1/labels/pool", ({ request }) => {
          queries.push(new URL(request.url).searchParams);
          return HttpResponse.json({
            items,
            total,
            limit: 50,
            offset: 0,
            has_more: false,
          });
        }),
      );
      return queries;
    };

    it("opens the generate form from the header button and closes it again", async () => {
      renderPage();
      await screen.findByText(/STM-0001/i);

      // The page hands its header button to the shell; draw it the way the
      // shell would and press it.
      const header = mockSetHeader.mock.calls.at(-1)?.[0] as {
        actions: React.ReactNode;
      };
      render(<div>{header.actions}</div>);
      fireEvent.click(screen.getByRole("button", { name: "Generate Labels" }));

      expect(
        await screen.findByLabelText("Number of labels (1–500)"),
      ).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await waitFor(() =>
        expect(screen.queryByLabelText("Number of labels (1–500)")).toBeNull(),
      );
    });

    it("starts the next label batch clean after a cancelled one", async () => {
      renderPage();
      await screen.findByText(/STM-0001/i);

      const header = mockSetHeader.mock.calls.at(-1)?.[0] as {
        actions: React.ReactNode;
      };
      render(<div>{header.actions}</div>);
      const open = () =>
        fireEvent.click(
          screen.getByRole("button", { name: "Generate Labels" }),
        );
      open();
      fireEvent.change(
        await screen.findByLabelText("Number of labels (1–500)"),
        { target: { value: "25" } },
      );
      fireEvent.change(screen.getByLabelText("Description (Internal use)"), {
        target: { value: "Regał A" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await waitFor(() =>
        expect(screen.queryByLabelText("Number of labels (1–500)")).toBeNull(),
      );

      open();
      expect(
        await screen.findByLabelText("Number of labels (1–500)"),
      ).toHaveValue(1);
      expect(screen.getByLabelText("Description (Internal use)")).toHaveValue(
        "",
      );
    });

    it("sends the next and the previous page as an offset, 50 labels apart", async () => {
      // A button that moved the page number but not the request would leave
      // the first fifty labels on screen under a "51–100" caption.
      const queries = servePool(120);
      renderPage();
      await screen.findByText(/STM-0001/i);

      fireEvent.click(screen.getByRole("button", { name: "Next page" }));
      await waitFor(() =>
        expect(queries.map((q) => q.get("offset"))).toContain("50"),
      );

      fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
      await waitFor(() => expect(queries.at(-1)?.get("offset")).toBe("0"));
    });

    it("filters by status and returns to the first page when the filter changes", async () => {
      const queries = servePool(120);
      renderPage();
      await screen.findByText(/STM-0001/i);

      fireEvent.click(screen.getByRole("button", { name: "Next page" }));
      await waitFor(() => expect(queries.at(-1)?.get("offset")).toBe("50"));

      await userEvent.click(screen.getByRole("tab", { name: "Printed" }));

      await waitFor(() => {
        const last = queries.at(-1);
        expect(last?.get("status")).toBe("PRINTED");
        // Staying on offset 50 of a shorter list would show an empty page.
        expect(last?.get("offset")).toBe("0");
      });
    });

    it("offers the whole pool back when a status filter matches nothing", async () => {
      const queries = servePool(0, []);
      renderPage();
      await screen.findByText("No labels yet");

      await userEvent.click(screen.getByRole("tab", { name: "Printed" }));
      fireEvent.click(
        await screen.findByRole("button", { name: "Show all labels" }),
      );

      await waitFor(() => {
        const last = queries.at(-1);
        expect(last?.has("status")).toBe(false);
        expect(last?.get("offset")).toBe("0");
      });
      expect(screen.queryByText("No labels with this status")).toBeNull();
    });

    it("does not tell a read-only account to generate labels", async () => {
      useAuthStore.setState((s) => ({
        user: s.user && { ...s.user, permissions: ["items:read"] },
      }));
      servePool(0, []);
      renderPage();

      expect(
        await screen.findByText(
          "Labels mark products, equipment and locations.",
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText(/generate/i)).toBeNull();
    });

    it("opens the generate form from the empty pool's own entry", async () => {
      servePool(0, []);
      renderPage();

      fireEvent.click(
        await screen.findByRole("button", {
          name: /generate the first labels/i,
        }),
      );

      expect(
        await screen.findByLabelText("Number of labels (1–500)"),
      ).toBeInTheDocument();
    });

    it("selects and clears the whole page from the header checkbox", async () => {
      servePool(2, [poolItem("1", "STM-0001"), poolItem("2", "STM-0002")]);
      renderPage();
      await screen.findByText(/STM-0001/i);

      const all = screen.getByRole("checkbox", { name: "Select all" });
      fireEvent.click(all);
      expect(await screen.findByText("2 selected")).toBeInTheDocument();

      fireEvent.click(all);
      await waitFor(() => expect(screen.queryByRole("toolbar")).toBeNull());
    });

    it("completes a half-made selection instead of clearing it", async () => {
      servePool(2, [poolItem("1", "STM-0001"), poolItem("2", "STM-0002")]);
      renderPage();
      await screen.findByText(/STM-0001/i);

      fireEvent.click(
        screen.getByRole("checkbox", { name: "Select label STM-0001" }),
      );
      expect(await screen.findByText("1 selected")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
      expect(await screen.findByText("2 selected")).toBeInTheDocument();
    });

    it("drops the selection from the toolbar's clear button", async () => {
      servePool(1);
      renderPage();
      await screen.findByText(/STM-0001/i);

      fireEvent.click(screen.getAllByRole("checkbox")[1]);
      await screen.findByRole("toolbar");
      fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));

      await waitFor(() => expect(screen.queryByRole("toolbar")).toBeNull());
    });

    it("deletes every checked label after a confirmation, then clears the selection", async () => {
      servePool(2, [poolItem("1", "STM-0001"), poolItem("2", "STM-0002")]);
      const deleted: string[] = [];
      server.use(
        http.delete("/api/v1/labels/pool/:id", ({ params }) => {
          deleted.push(String(params.id));
          return new HttpResponse(null, { status: 204 });
        }),
      );
      renderPage();
      await screen.findByText(/STM-0001/i);

      fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
      const toolbar = await screen.findByRole("toolbar");
      fireEvent.click(
        within(toolbar).getByRole("button", { name: /Delete Selected/i }),
      );
      fireEvent.click(await screen.findByRole("button", { name: "Delete" }));

      await waitFor(() => expect(deleted).toEqual(["1", "2"]));
      await waitFor(() => expect(screen.queryByRole("toolbar")).toBeNull());
      expect(toast.success).toHaveBeenCalledWith("Label deleted");
    });

    it("asks before deleting: one label by its code, several by their count, and a printed sticker stops scanning", async () => {
      servePool(2, [poolItem("1", "STM-0001"), poolItem("2", "STM-0002")]);
      renderPage();
      await screen.findByText(/STM-0001/i);

      fireEvent.click(
        screen.getByRole("button", { name: "Delete label STM-0002" }),
      );
      const one = await screen.findByRole("alertdialog");
      expect(one).toHaveTextContent(
        "Delete label STM-0002? A sticker already printed with this code is no longer recognized when it is scanned.",
      );
      fireEvent.click(within(one).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

      fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
      const toolbar = await screen.findByRole("toolbar");
      fireEvent.click(
        within(toolbar).getByRole("button", { name: /Delete Selected/i }),
      );
      expect(await screen.findByRole("alertdialog")).toHaveTextContent(
        "Delete 2 labels? Stickers already printed with their codes are no longer recognized when they are scanned.",
      );
    });

    it("leaves labels in use out of Delete Selected and names them", async () => {
      servePool(2, [
        poolItem("1", "STM-0001"),
        poolItem("2", "STM-0002", true),
      ]);
      const deleted: string[] = [];
      server.use(
        http.delete("/api/v1/labels/pool/:id", ({ params }) => {
          deleted.push(String(params.id));
          return new HttpResponse(null, { status: 204 });
        }),
      );
      renderPage();
      await screen.findByText(/STM-0001/i);

      fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
      const toolbar = await screen.findByRole("toolbar");
      fireEvent.click(
        within(toolbar).getByRole("button", { name: /Delete Selected/i }),
      );

      const dialog = await screen.findByRole("alertdialog");
      expect(dialog).toHaveTextContent("Delete 1 label?");
      expect(dialog).toHaveTextContent("1 label in use is left out: STM-0002.");
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

      await waitFor(() => expect(deleted).toEqual(["1"]));
    });

    it("leaves a label on an archived product out of the count and says why", async () => {
      servePool(2, [
        poolItem("1", "STM-0001"),
        { ...poolItem("2", "ARCH-0002", true), is_item_deleted: true },
      ]);
      const deleted: string[] = [];
      server.use(
        http.delete("/api/v1/labels/pool/:id", ({ params }) => {
          deleted.push(String(params.id));
          return new HttpResponse(null, { status: 204 });
        }),
      );
      renderPage();
      await screen.findByText(/STM-0001/i);

      fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
      const toolbar = await screen.findByRole("toolbar");
      fireEvent.click(
        within(toolbar).getByRole("button", { name: /Delete Selected/i }),
      );

      const dialog = await screen.findByRole("alertdialog");
      expect(dialog).toHaveTextContent("Delete 1 label?");
      expect(dialog).toHaveTextContent(
        "1 label on an archived product is left out: ARCH-0002.",
      );
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

      await waitFor(() => expect(deleted).toEqual(["1"]));
    });

    it("calls a label on an archived product archived, not in use", async () => {
      servePool(1, [
        { ...poolItem("1", "ARCH-0001", true), is_item_deleted: true },
      ]);
      renderPage();
      await screen.findByText(/ARCH-0001/i);

      fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
      const toolbar = await screen.findByRole("toolbar");
      fireEvent.click(
        within(toolbar).getByRole("button", { name: /Delete Selected/i }),
      );

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          "Nothing to delete: the selected label is on an archived product (ARCH-0001). Free it first — the archived product stays.",
        ),
      );
    });

    it("leaves a row unticked by a click in the confirmation it raised", async () => {
      server.use(
        http.get("/api/v1/labels/pool", () =>
          HttpResponse.json({
            items: [poolItem("9", "OLD-0009", true)],
            total: 1,
            limit: 50,
            offset: 0,
            has_more: false,
          }),
        ),
      );
      renderPage();
      await screen.findByText(/OLD-0009/i);

      fireEvent.click(
        screen.getByRole("button", { name: "Free label OLD-0009" }),
      );
      const question = await screen.findByRole("alertdialog");
      fireEvent.click(within(question).getByRole("heading"));

      expect(screen.queryByText("1 selected")).not.toBeInTheDocument();
    });

    it("deletes a label ticked while in use and then freed from its row", async () => {
      let assigned = true;
      const deleted: string[] = [];
      server.use(
        http.get("/api/v1/labels/pool", () =>
          HttpResponse.json({
            items: [poolItem("9", "OLD-0009", assigned)],
            total: 1,
            limit: 50,
            offset: 0,
            has_more: false,
          }),
        ),
        http.post("/api/v1/labels/pool/:code/unassign", () => {
          assigned = false;
          return HttpResponse.json({ message: "Label is now free for reuse" });
        }),
        http.delete("/api/v1/labels/pool/:id", ({ params }) => {
          deleted.push(String(params.id));
          return new HttpResponse(null, { status: 204 });
        }),
      );
      renderPage();
      await screen.findByText(/OLD-0009/i);

      fireEvent.click(
        screen.getByRole("checkbox", { name: "Select label OLD-0009" }),
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Free label OLD-0009" }),
      );
      fireEvent.click(
        await screen.findByRole("button", { name: "Free label" }),
      );

      // The row was ticked while in use; Delete Selected must read it as
      // refetched, free.
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Delete label OLD-0009" }),
        ).toBeInTheDocument(),
      );
      expect(screen.getByText("1 selected")).toBeInTheDocument();
      const toolbar = screen.getByRole("toolbar");
      fireEvent.click(
        within(toolbar).getByRole("button", { name: /Delete Selected/i }),
      );
      const dialog = await screen.findByRole("alertdialog");
      expect(dialog).toHaveTextContent("Delete 1 label?");
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

      await waitFor(() => expect(deleted).toEqual(["9"]));
    });

    it("keeps deleting after a refused label and says what stayed", async () => {
      servePool(3, [
        poolItem("1", "STM-0001"),
        poolItem("2", "STM-0002"),
        poolItem("3", "STM-0003"),
      ]);
      const deleted: string[] = [];
      server.use(
        http.delete("/api/v1/labels/pool/:id", ({ params }) => {
          const id = String(params.id);
          if (id === "2") {
            return HttpResponse.json(
              {
                detail: {
                  code: "LABEL_IN_USE_BY_PRODUCT",
                  message: "Free the label first.",
                },
              },
              { status: 400 },
            );
          }
          deleted.push(id);
          return new HttpResponse(null, { status: 204 });
        }),
      );
      renderPage();
      await screen.findByText(/STM-0001/i);

      fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
      const toolbar = await screen.findByRole("toolbar");
      fireEvent.click(
        within(toolbar).getByRole("button", { name: /Delete Selected/i }),
      );
      fireEvent.click(await screen.findByRole("button", { name: "Delete" }));

      await waitFor(() => expect(deleted).toEqual(["1", "3"]));
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          expect.stringContaining(
            "Deleted: 2. Not deleted: 1 — STM-0002: Free the label first.",
          ),
        ),
      );
    });

    it("sends nothing when the bulk delete is not confirmed", async () => {
      servePool(1);
      const deleted: string[] = [];
      server.use(
        http.delete("/api/v1/labels/pool/:id", ({ params }) => {
          deleted.push(String(params.id));
          return new HttpResponse(null, { status: 204 });
        }),
      );
      renderPage();
      await screen.findByText(/STM-0001/i);

      fireEvent.click(screen.getAllByRole("checkbox")[1]);
      const toolbar = await screen.findByRole("toolbar");
      fireEvent.click(
        within(toolbar).getByRole("button", { name: /Delete Selected/i }),
      );
      fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull(),
      );
      expect(deleted).toEqual([]);
      expect(screen.getByRole("toolbar")).toBeInTheDocument();
    });

    it("forgets a single label from the selection once it is deleted", async () => {
      // A deleted label that stayed in selectedIds would be sent to the next
      // bulk action and answered with a 404.
      servePool(1);
      renderPage();
      await screen.findByText(/STM-0001/i);

      fireEvent.click(screen.getAllByRole("checkbox")[1]);
      await screen.findByRole("toolbar");

      fireEvent.click(
        screen.getByRole("button", { name: "Delete label STM-0001" }),
      );
      fireEvent.click(await screen.findByRole("button", { name: "Delete" }));

      await waitFor(() => expect(screen.queryByRole("toolbar")).toBeNull());
      expect(toast.success).toHaveBeenCalledWith("Label deleted");
    });

    it("prints the short code when a label has no description to print", async () => {
      const exported = captureExport();
      renderPage();
      await screen.findByText(/STM-0001/i);

      fireEvent.click(
        (await screen.findAllByRole("button", { name: /Print Preview/i }))[0],
      );

      // Both pool labels have a null description: the default content must
      // leave something a person can read if the QR will not scan.
      expect(
        await screen.findByRole("radio", {
          name: "Description and short code",
        }),
      ).toHaveAttribute("aria-checked", "true");
      await waitFor(() => expect(exported).toEqual(["1"]));
    });

    it("closes the print preview from its own close button", async () => {
      server.use(
        http.get(
          "/api/v1/labels/pool/export/png",
          () =>
            new HttpResponse(new Blob(["png"]), {
              headers: { "Content-Type": "image/png" },
            }),
        ),
      );
      window.URL.createObjectURL = vi.fn(() => "blob:preview");
      window.URL.revokeObjectURL = vi.fn();
      renderPage();
      await screen.findByText(/STM-0001/i);

      fireEvent.click(
        (await screen.findAllByRole("button", { name: /Print Preview/i }))[0],
      );
      // The sheet has a cross in its header and a Close at its foot.
      const close = (
        await screen.findAllByRole("button", { name: "Close" })
      )[1];
      fireEvent.click(close);

      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Close" })).toBeNull(),
      );
    });

    it("tells the reader when the label file could not be produced", async () => {
      server.use(
        http.get(
          "/api/v1/labels/pool/export/png",
          () => new HttpResponse(null, { status: 500 }),
        ),
      );
      renderPage();
      await screen.findByText(/STM-0001/i);

      fireEvent.click(
        (await screen.findAllByRole("button", { name: /Print Preview/i }))[0],
      );
      fireEvent.click(
        await screen.findByRole("button", { name: /Download 1 label/i }),
      );

      await waitFor(() => expect(toast.error).toHaveBeenCalled());
    });

    describe("in the grid", () => {
      const openGrid = async () => {
        renderPage();
        await screen.findByText(/STM-0001/i);
        fireEvent.click(screen.getByRole("button", { name: "Grid view" }));
        return screen.findAllByTestId("label-card");
      };

      it("selects a card by clicking it and opens its preview from the eye", async () => {
        const exported = captureExport();
        const cards = await openGrid();

        fireEvent.click(cards[0]);
        expect(await screen.findByText("1 selected")).toBeInTheDocument();

        fireEvent.click(
          within(cards[1]).getByRole("button", {
            name: /^Print preview of label /,
          }),
        );
        expect(
          await screen.findByRole("button", { name: /Download 1 label/i }),
        ).toBeInTheDocument();
        await waitFor(() => expect(exported).toEqual(["2"]));
      });

      it("deletes the card's own label after a confirmation", async () => {
        const deleted: string[] = [];
        server.use(
          http.delete("/api/v1/labels/pool/:id", ({ params }) => {
            deleted.push(String(params.id));
            return new HttpResponse(null, { status: 204 });
          }),
        );
        const cards = await openGrid();

        fireEvent.click(within(cards[1]).getByTestId("label-delete-btn"));
        fireEvent.click(await screen.findByRole("button", { name: "Delete" }));

        await waitFor(() => expect(deleted).toEqual(["2"]));
      });
    });
  });

  describe("a label in use", () => {
    it("can be freed from its row, after asking", async () => {
      const freed: string[] = [];
      server.use(
        http.get("/api/v1/labels/pool", () =>
          HttpResponse.json({
            items: [
              {
                id: "9",
                short_code: "OLD-0009",
                label_type: "GENERIC",
                is_assigned: true,
                assigned_item_name: "Router",
                printed_at: null,
                is_item_deleted: false,
                description: null,
                created_at: new Date().toISOString(),
              },
            ],
            total: 1,
            limit: 50,
            offset: 0,
            has_more: false,
          }),
        ),
        http.post("/api/v1/labels/pool/:code/unassign", ({ params }) => {
          freed.push(String(params.code));
          return HttpResponse.json({ message: "Label is now free for reuse" });
        }),
      );
      render(
        <PageHeaderContext.Provider
          value={{ data: {}, setHeader: mockSetHeader }}
        >
          <QueryClientProvider client={queryClient}>
            <MemoryRouter>
              <LabelPoolPage />
            </MemoryRouter>
          </QueryClientProvider>
        </PageHeaderContext.Provider>,
      );
      await screen.findByText("OLD-0009");

      fireEvent.click(
        screen.getByRole("button", { name: "Free label OLD-0009" }),
      );
      expect(freed).toEqual([]);
      fireEvent.click(
        await screen.findByRole("button", { name: "Free label" }),
      );

      await waitFor(() => expect(freed).toEqual(["OLD-0009"]));
    });
  });

  describe("after Generate Labels", () => {
    const poolRow = (id: string, code: string, assigned: boolean) => ({
      id,
      short_code: code,
      label_type: "GENERIC",
      is_assigned: assigned,
      assigned_item_name: assigned ? "Router" : null,
      printed_at: null,
      is_item_deleted: false,
      description: null,
      created_at: new Date().toISOString(),
    });

    it("moves a filter that excludes the new labels to New, where they are listed", async () => {
      let generated = false;
      server.use(
        http.get("/api/v1/labels/pool", ({ request }) => {
          const status = new URL(request.url).searchParams.get("status");
          const items =
            status === "ASSIGNED"
              ? [poolRow("9", "OLD-0009", true)]
              : status === "FREE" && generated
                ? [poolRow("10", "NEW-0010", false)]
                : [];
          return HttpResponse.json({
            items,
            total: items.length,
            limit: 50,
            offset: 0,
            has_more: false,
          });
        }),
        http.post("/api/v1/labels/pool/generate", () => {
          generated = true;
          return HttpResponse.json([{ id: "10" }], { status: 201 });
        }),
      );

      render(
        <PageHeaderContext.Provider
          value={{ data: {}, setHeader: mockSetHeader }}
        >
          <QueryClientProvider client={queryClient}>
            <MemoryRouter>
              <LabelPoolPage />
            </MemoryRouter>
          </QueryClientProvider>
        </PageHeaderContext.Provider>,
      );

      await userEvent.click(await screen.findByRole("tab", { name: "In use" }));
      expect(await screen.findByText("OLD-0009")).toBeInTheDocument();

      // The header's Generate Labels button lives outside the page's tree.
      const { actions } = mockSetHeader.mock.calls.at(-1)![0];
      render(actions);
      // A press focuses the button, as it does for a reader; the sheet hands
      // the focus back to it on close, not to the tab that held it before.
      await userEvent.click(
        screen.getByRole("button", { name: /generate labels/i }),
      );
      fireEvent.click(await screen.findByTestId("export-labels-btn"));

      expect(await screen.findByText("NEW-0010")).toBeInTheDocument();
      expect(screen.queryByText("OLD-0009")).toBeNull();
      expect(screen.getByRole("tab", { name: "New" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    });
  });
});

/**
 * On a phone the list is one row per label. A tap opens the label's preview,
 * whose menu frees or deletes it; ticking several is a mode the header starts.
 */
describe("LabelPoolPage on a phone", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = createQueryClient();
    mockPhoneViewport();
    signInWith(["items:read", "items:write"]);
    server.use(
      http.get("/api/v1/labels/pool", () =>
        HttpResponse.json({
          items: [
            {
              id: "arch-1",
              short_code: "ARCH-0001",
              label_type: "GENERIC",
              is_assigned: true,
              is_item_deleted: true,
              assigned_item_name: "Old drill",
              assigned_item_context_tag: "equipment",
              printed_at: "2026-04-02T00:00:00Z",
              description: "Workshop shelf",
              created_at: "2026-04-02T00:00:00Z",
            },
          ],
          total: 1,
          limit: 50,
          offset: 0,
          has_more: false,
        }),
      ),
    );
  });

  const renderPhone = () => {
    function Screen() {
      const [data, setHeader] = useState<PageHeaderData>({ title: "" });
      return (
        <PageHeaderContext.Provider value={{ data, setHeader }}>
          <header>{data.actions}</header>
          <LabelPoolPage />
        </PageHeaderContext.Provider>
      );
    }
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <Screen />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };

  const openMenuOf = async (user: UserEvent, code: string) => {
    await user.click(await screen.findByRole("button", { name: code }));
    await user.click(
      await screen.findByRole("button", { name: `Actions for ${code}` }),
    );
  };

  it("shows a label's code, state and product, and nothing to press but the row", async () => {
    renderPhone();

    const row = await screen.findByTestId("label-phone-row");
    expect(row).toHaveTextContent("ARCH-0001");
    expect(row).toHaveTextContent("Archived");
    expect(row).toHaveTextContent("Old drill");
    expect(within(row).getAllByRole("button")).toHaveLength(1);
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("frees a label from its preview, and closes the preview", async () => {
    const freed: string[] = [];
    server.use(
      http.post("/api/v1/labels/pool/:code/unassign", ({ params }) => {
        freed.push(String(params.code));
        return HttpResponse.json({ message: "Label is now free for reuse" });
      }),
    );
    const exported = captureExport();
    const user = userEvent.setup();
    renderPhone();

    await openMenuOf(user, "ARCH-0001");
    await waitFor(() => expect(exported).toEqual(["arch-1"]));
    await user.click(await screen.findByRole("button", { name: "Free label" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Free label" }),
    );

    await waitFor(() => expect(freed).toEqual(["ARCH-0001"]));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("ticks rows only while selecting, and Cancel takes the ticks back", async () => {
    const user = userEvent.setup();
    renderPhone();
    await screen.findByTestId("label-phone-row");

    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(
      await screen.findByRole("button", { name: "Select labels" }),
    );
    expect(
      await screen.findByRole("checkbox", { name: "Select all" }),
    ).toBeInTheDocument();
    // The row's own tap ticks it now, instead of opening the preview.
    await user.click(screen.getByRole("button", { name: "ARCH-0001" }));
    expect(await screen.findByText("1 selected")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.queryByText("1 selected")).not.toBeInTheDocument();
  });
  it("deletes a label freed after it was ticked, as the row now stands", async () => {
    let assigned = true;
    const deleted: string[] = [];
    server.use(
      http.get("/api/v1/labels/pool", () =>
        HttpResponse.json({
          items: [
            {
              id: "9",
              short_code: "OLD-0009",
              label_type: "GENERIC",
              is_assigned: assigned,
              assigned_item_name: assigned ? "Router" : null,
              printed_at: null,
              is_item_deleted: false,
              description: null,
              created_at: "2026-04-02T00:00:00Z",
            },
          ],
          total: 1,
          limit: 50,
          offset: 0,
          has_more: false,
        }),
      ),
      http.delete("/api/v1/labels/pool/:id", ({ params }) => {
        deleted.push(String(params.id));
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    renderPhone();
    await screen.findByTestId("label-phone-row");
    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(
      await screen.findByRole("button", { name: "Select labels" }),
    );
    await user.click(screen.getByRole("button", { name: "OLD-0009" }));
    await screen.findByText("1 selected");

    // Freed elsewhere: Delete Selected must judge the refetched row as free.
    assigned = false;
    await act(() => queryClient.invalidateQueries());
    await waitFor(() =>
      expect(screen.getByTestId("label-phone-row")).toHaveTextContent("New"),
    );

    const toolbar = screen.getByRole("toolbar");
    fireEvent.click(
      within(toolbar).getByRole("button", { name: /Delete Selected/i }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Delete 1 label?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(deleted).toEqual(["9"]));
  });
});
