import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "@/test/utils";
import { moduleRegistry } from "@/lib/moduleRegistry";
import type {
  WarehouseDocument,
  WarehouseDocumentRow,
} from "@/modules/warehouse/types";
import { documentRow } from "@/test/factories/documents";
import DocumentHistoryPage from "./DocumentHistoryPage";
import { formatDate, formatDateTime } from "@/utils/formatters";

const useDocuments = vi.hoisted(() => vi.fn());
vi.mock("@/modules/warehouse/hooks/useDocuments", () => ({ useDocuments }));

const phone = vi.hoisted(() => ({ value: false }));
vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => phone.value,
}));

let valueTracking = false;
vi.mock("@/modules/warehouse/hooks/useDocumentProfile", () => ({
  useDocumentProfile: () => ({
    data: { value_tracking_enabled: valueTracking },
  }),
}));

let canWrite = true;
vi.mock("@/hooks/useCanWrite", () => ({
  useCanWrite: () => canWrite,
  useCanManage: () => canWrite,
}));

// Which modules the organization has on; the registry itself is the real one.
const enabled = vi.hoisted(() => ({ modules: [] as string[] }));
vi.mock("@/contexts/ModulesContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/contexts/ModulesContext")>()),
  useEnabledModulesOptional: () => enabled.modules,
}));

moduleRegistry.register({
  name: "certs_demo",
  routes: [],
  documentColumnContributors: [
    {
      key: "certificate",
      label: "Certificate",
      hasValue: (d) => d.lines.some((l) => l.metaData.certs_demo?.number),
      render: (d) =>
        d.lines
          .map((l) => l.metaData.certs_demo?.number)
          .filter(Boolean)
          .join(", "),
    },
  ],
  documentFilterContributors: [{ key: "lapsing", label: "Lapsing soon" }],
});

const line = (name: string, quantity: string, symbol = "pcs") => ({
  id: `l-${name}`,
  name,
  quantity,
  done_quantity: quantity,
  uom: { id: "u", symbol, name: symbol, rounding: "1" },
});

// The list answers with rows; each is built from a document the way the
// server builds it, so a test still says what is on the document.
const doc = (overrides: Record<string, unknown>): WarehouseDocumentRow =>
  documentRow({
    id: "d1",
    number: "PZ/2026/014",
    type: "IN",
    status: "COMPLETED",
    created_at: "2026-10-19T08:00:00Z",
    completed_at: "2026-10-19T08:42:00Z",
    completed_by_name: "Anna",
    partner_snapshot: null,
    source_location_name: null,
    target_location_name: null,
    total_gross: null,
    currency: null,
    lines: [],
    ...overrides,
  } as unknown as WarehouseDocument);

const ENTRIES = [
  doc({
    id: "in",
    partner_snapshot: { name: "Mleczarnia Sady" },
    lines: [
      line("Gouda Cheese", "6"),
      line("Butter 200g", "4"),
      line("Plum Butter", "2"),
    ],
  }),
  doc({
    id: "move",
    number: "MM/2026/031",
    type: "INT",
    completed_by_name: "Marek",
    source_location_name: "Fridge A",
    target_location_name: "Fridge B",
    lines: [line("Gouda Cheese", "12")],
  }),
];

function answer(items: WarehouseDocumentRow[]) {
  useDocuments.mockReturnValue({
    data: { items, total: items.length },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  });
}

const lastParams = () => useDocuments.mock.calls.at(-1)?.[0];

describe("DocumentHistoryPage", () => {
  beforeEach(() => {
    useDocuments.mockReset();
    valueTracking = false;
    canWrite = true;
    enabled.modules = [];
    phone.value = false;
    answer(ENTRIES);
  });

  describe("on a phone", () => {
    beforeEach(() => {
      phone.value = true;
    });

    it("opens an entry's document from its sentence", () => {
      valueTracking = true;
      answer([
        doc({
          id: "in",
          partner_snapshot: { name: "Mleczarnia Sady" },
          target_location_name: "Fridge A",
          total_gross: "83.70",
          currency: "USD",
          lines: [line("Gouda Cheese", "6")],
        }),
      ]);
      renderWithProviders(<DocumentHistoryPage />);

      const row = screen.getByRole("listitem");
      expect(within(row).getByRole("link")).toHaveTextContent(
        "Received 6 pcs. Gouda Cheese from Mleczarnia Sady",
      );
      expect(within(row).getByRole("link")).toHaveAttribute(
        "href",
        "/warehouse/documents/in",
      );
      for (const fact of ["Fridge A", "PZ/2026/014", "Anna", "$83.70"]) {
        expect(row).toHaveTextContent(fact);
      }
      expect(row).toHaveTextContent(formatDateTime("2026-10-19T08:42:00Z"));
    });

    it("says the status of work that is not done yet", () => {
      answer([doc({ status: "DRAFT", completed_at: null })]);
      renderWithProviders(<DocumentHistoryPage />);
      expect(screen.getByRole("listitem")).toHaveTextContent("Draft");
    });

    it("keeps the kinds, the planned work and the modules' filters in one sheet", async () => {
      enabled.modules = ["certs_demo"];
      renderWithProviders(<DocumentHistoryPage />);
      expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
      await userEvent.type(screen.getByRole("textbox"), "gouda");
      await userEvent.click(screen.getByTestId("list-filters"));

      await userEvent.selectOptions(screen.getByRole("combobox"), "receipts");
      await userEvent.click(
        screen.getByRole("switch", { name: "Drafts and planned" }),
      );
      await userEvent.click(
        screen.getByRole("switch", { name: "Lapsing soon" }),
      );
      expect(lastParams()).toMatchObject({
        type: "IN,INTERNAL_IN",
        status: "DRAFT,PENDING_APPROVAL,CONFIRMED",
        module_filter: ["certs_demo:lapsing"],
      });

      await userEvent.click(screen.getByRole("button", { name: "Clear" }));
      expect(lastParams()).toMatchObject({
        search: "gouda",
        type: undefined,
        status: "COMPLETED",
        module_filter: undefined,
      });
    });

    it("shows a module's column on the row it fills", () => {
      enabled.modules = ["certs_demo"];
      answer([
        doc({
          lines: [
            {
              ...line("Butter 200g", "4"),
              meta_data: { certs_demo: { number: "C-17" } },
            },
          ],
        }),
      ]);
      renderWithProviders(<DocumentHistoryPage />);
      expect(screen.getByRole("listitem")).toHaveTextContent(
        "Certificate: C-17",
      );
    });
  });

  it("keeps the history tabs to one line on a phone", () => {
    renderWithProviders(<DocumentHistoryPage />);

    // jsdom lays nothing out: the classes are what keep the row to one line
    // below `md:` and let it wrap from there.
    const list = screen.getByRole("tablist");
    expect(list.className.split(/\s+/)).not.toContain("flex-wrap");
    expect(list.querySelector(".overflow-x-auto")).toHaveClass("md:contents");
  });

  it("asks only for completed documents, latest completed first", () => {
    // The row prints when a document was completed, so that is the order:
    // a dispatch written last week and completed today leads the list.
    renderWithProviders(<DocumentHistoryPage />);
    expect(lastParams()).toMatchObject({
      status: "COMPLETED",
      type: undefined,
      sort_by: "completed_at",
      sort_order: "desc",
    });
  });

  it("names both dates where the document is filed under another day", () => {
    answer([
      { ...doc({ id: "late" }), document_date: "2026-09-20" },
      { ...doc({ id: "same" }), document_date: "2026-10-19" },
    ]);
    renderWithProviders(<DocumentHistoryPage />);

    const done = formatDateTime("2026-10-19T08:42:00Z");
    expect(screen.getByText(`Done: ${done}`)).toBeInTheDocument();
    expect(
      screen.getByText(`Document date: ${formatDate("2026-09-20")}`),
    ).toBeInTheDocument();
    // The entry of one day keeps its one plain date.
    expect(screen.getByText(done)).toBeInTheDocument();
    expect(screen.getAllByText(/Document date/)).toHaveLength(1);
  });

  it("tells each entry as a sentence with its document number and type", () => {
    renderWithProviders(<DocumentHistoryPage />);
    expect(
      screen.getByText("Received 3 products from Mleczarnia Sady"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Gouda Cheese, Butter 200g and 1 other"),
    ).toBeInTheDocument();
    expect(screen.getByText("Moved 12 pcs. Gouda Cheese")).toBeInTheDocument();
    expect(screen.getByText("Fridge A → Fridge B")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "PZ/2026/014" })).toHaveAttribute(
      "href",
      "/warehouse/documents/in",
    );
    expect(screen.getByText("Receipt")).toBeInTheDocument();
    expect(screen.getByText("Anna")).toBeInTheDocument();
  });

  it("names the amount a correction wrote, signed as its document shows it", () => {
    // "Corrected Packing tape 48mm" beside "Received 20 pcs." left the −8 to
    // the document alone.
    answer([
      doc({
        id: "fix",
        number: "KOR/2026/002",
        type: "CORRECTION",
        lines: [line("Packing tape 48mm", "-8")],
      }),
      doc({
        id: "fix-up",
        number: "KOR/2026/003",
        type: "CORRECTION",
        lines: [line("Stretch film", "3")],
      }),
    ]);
    renderWithProviders(<DocumentHistoryPage />);

    expect(
      screen.getByText("Corrected Packing tape 48mm by −8 pcs."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Corrected Stretch film by +3 pcs."),
    ).toBeInTheDocument();
  });

  it("quotes what a correction and a write-off are worth", () => {
    valueTracking = true;
    answer([
      doc({
        id: "fix",
        type: "CORRECTION",
        total_gross: "-83.70",
        currency: "PLN",
        lines: [line("Packing tape 48mm", "-8")],
      }),
      doc({
        id: "scrap",
        type: "SCRAP",
        total_gross: "12.40",
        currency: "PLN",
        lines: [line("Stretch film", "3")],
      }),
    ]);
    renderWithProviders(<DocumentHistoryPage />);

    expect(screen.getByText(/83\.70/)).toBeInTheDocument();
    expect(screen.getByText(/12\.40/)).toBeInTheDocument();
  });

  it("states a correction's stock change, not the delta on its original", () => {
    // Taking one off an issue put it back on the shelf.
    answer([
      doc({
        id: "fix-issue",
        number: "KOR/2026/004",
        type: "CORRECTION",
        corrects_document_type: "OUT",
        lines: [line("Coffee beans", "-1")],
      }),
    ]);
    renderWithProviders(<DocumentHistoryPage />);

    expect(
      screen.getByText("Corrected Coffee beans by +1 pcs."),
    ).toBeInTheDocument();
  });

  it("names the difference a stock take wrote down, with its sign", () => {
    answer([
      doc({
        id: "adj",
        number: "ADJ/2026/001",
        type: "ADJUSTMENT",
        lines: [line("Coffee beans", "-28", "g")],
      }),
      doc({
        id: "adj-up",
        number: "ADJ/2026/002",
        type: "ADJUSTMENT",
        lines: [line("Stretch film", "3")],
      }),
    ]);
    renderWithProviders(<DocumentHistoryPage />);

    expect(
      screen.getByText("Adjusted stock: Coffee beans by −28 g"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Adjusted stock: Stretch film by +3 pcs."),
    ).toBeInTheDocument();
  });

  it("states each named product's difference on a stock take of several lines", () => {
    answer([
      doc({
        id: "adj-many",
        number: "ADJ/2026/003",
        type: "ADJUSTMENT",
        lines: [
          line("Coffee beans", "-28", "g"),
          line("Stretch film", "3"),
          line("Packing tape", "-1"),
        ],
      }),
    ]);
    renderWithProviders(<DocumentHistoryPage />);

    expect(screen.getByText("Adjusted stock: 3 products")).toBeInTheDocument();
    expect(
      screen.getByText("Coffee beans −28 g, Stretch film +3 pcs. and 1 other", {
        exact: false,
      }),
    ).toBeInTheDocument();
    // The rest of the count is one click away: the row's document number
    // opens the page that lists every line and its difference.
    expect(screen.getByRole("link", { name: "ADJ/2026/003" })).toHaveAttribute(
      "href",
      "/warehouse/documents/adj-many",
    );
  });

  it("shows the value only where value is tracked", () => {
    answer([
      doc({ total_gross: "1284.00", currency: "PLN", lines: [line("A", "1")] }),
    ]);
    const { unmount } = renderWithProviders(<DocumentHistoryPage />);
    expect(screen.queryByText(/1[\s,.]?284/)).not.toBeInTheDocument();
    unmount();

    valueTracking = true;
    renderWithProviders(<DocumentHistoryPage />);
    expect(screen.getByText(/1[\s,.]?284/)).toBeInTheDocument();
  });

  it("quotes no amount for a transfer, whatever the profile tracks", () => {
    valueTracking = true;
    answer([
      doc({
        type: "INT",
        number: "MM/2026/031",
        total_gross: "1284.00",
        currency: "PLN",
        lines: [line("A", "1")],
      }),
    ]);

    renderWithProviders(<DocumentHistoryPage />);

    expect(screen.queryByText(/1[\s,.]?284/)).not.toBeInTheDocument();
  });

  it("gives a transfer the same columns as the rows that quote an amount", () => {
    // A row with one track fewer put its document and author further right
    // than the rows around it.
    valueTracking = true;
    answer([
      doc({
        id: "receipt",
        total_gross: "1284.00",
        currency: "PLN",
        lines: [line("A", "1")],
      }),
      doc({ id: "move", type: "INT", number: "MM/2026/031" }),
    ]);

    renderWithProviders(<DocumentHistoryPage />);

    const rows = screen
      .getAllByRole("listitem")
      .filter((li) => li.className.includes("sm:grid"));
    expect(rows).toHaveLength(2);
    const tracks = rows.map((row) =>
      [...row.className.matchAll(/sm:grid-cols-\[[^\]]+\]/g)].join(),
    );
    expect(tracks[1]).toBe(tracks[0]);
    expect(rows[1].lastElementChild).toHaveTextContent("—");
  });

  it("narrows by the kind of action", async () => {
    renderWithProviders(<DocumentHistoryPage />);
    await userEvent.click(screen.getByRole("tab", { name: "Receipts" }));
    expect(lastParams()).toMatchObject({ type: "IN,INTERNAL_IN" });
    await userEvent.click(screen.getByRole("tab", { name: "Corrections" }));
    expect(lastParams()).toMatchObject({ type: "CORRECTION,ADJUSTMENT" });
  });

  it("searches products, partners and numbers through the list search", async () => {
    renderWithProviders(<DocumentHistoryPage />);
    await userEvent.type(screen.getByRole("textbox"), "gouda");
    expect(lastParams()).toMatchObject({ search: "gouda" });
  });

  it("keeps drafts and planned documents behind their own filter", async () => {
    answer([
      doc({
        id: "draft",
        number: "PZ/2026/015",
        status: "DRAFT",
        completed_at: null,
        partner_snapshot: { name: "Mleczarnia Sady" },
        lines: [line("Gouda Cheese", "6")],
      }),
    ]);
    renderWithProviders(<DocumentHistoryPage />);
    await userEvent.click(
      screen.getByRole("button", { name: "Drafts and planned" }),
    );
    // Work not done yet shows when it was typed in, and is ordered by it.
    expect(lastParams()).toMatchObject({
      status: "DRAFT,PENDING_APPROVAL,CONFIRMED",
      sort_by: "created_at",
    });
    // A draft is not told as if it had happened.
    expect(screen.queryByText(/^Received/)).not.toBeInTheDocument();
    expect(
      screen.getByText("Receipt: 6 pcs. Gouda Cheese"),
    ).toBeInTheDocument();
  });

  describe("what a module adds", () => {
    const certified = () =>
      answer([
        doc({
          id: "in",
          lines: [
            { ...line("Gouda Cheese", "6"), meta_data: {} },
            {
              ...line("Butter 200g", "4"),
              meta_data: { certs_demo: { number: "C-17" } },
            },
          ],
        }),
        doc({ id: "move", number: "MM/2026/031", type: "INT" }),
      ]);

    it("shows a module's column, named, on the rows it fills", () => {
      enabled.modules = ["certs_demo"];
      certified();
      renderWithProviders(<DocumentHistoryPage />);

      expect(screen.getByText("C-17")).toBeInTheDocument();
      // The list has no header row: one name per filled cell.
      expect(screen.getAllByText("Certificate")).toHaveLength(1);
    });

    it("leaves the column out when no row on the page fills it", () => {
      enabled.modules = ["certs_demo"];
      renderWithProviders(<DocumentHistoryPage />);

      expect(screen.queryByText("Certificate")).not.toBeInTheDocument();
      // Nor does the row keep an empty track for it.
      for (const row of screen.getAllByRole("listitem")) {
        expect(row).not.toHaveAttribute("style");
      }
    });

    it("narrows the list on the server with a module's chip", async () => {
      enabled.modules = ["certs_demo"];
      renderWithProviders(<DocumentHistoryPage />);
      expect(lastParams().module_filter).toBeUndefined();

      await userEvent.click(
        screen.getByRole("button", { name: "Lapsing soon" }),
      );
      expect(lastParams()).toMatchObject({
        module_filter: ["certs_demo:lapsing"],
      });

      await userEvent.click(
        screen.getByRole("button", { name: "Lapsing soon" }),
      );
      expect(lastParams().module_filter).toBeUndefined();
    });

    it("adds nothing while the module is switched off", () => {
      certified();
      renderWithProviders(<DocumentHistoryPage />);

      expect(screen.queryByText("C-17")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Lapsing soon" }),
      ).not.toBeInTheDocument();
    });
  });

  it("offers the register, the month close and a manual document", () => {
    renderWithProviders(<DocumentHistoryPage />);
    const panel = screen.getByRole("complementary", { name: "For the office" });
    expect(
      within(panel).getByRole("link", { name: /^Documents/ }),
    ).toHaveAttribute("href", "/warehouse/all");
    expect(
      within(panel).getByRole("link", { name: /Document register/ }),
    ).toHaveAttribute("href", "/warehouse/register");
    expect(
      within(panel).getByRole("link", { name: /Close month/ }),
    ).toHaveAttribute("href", "/warehouse/periods");
    const manual = within(panel).getByRole("button", {
      name: /New document manually/,
    });
    // The description names every type the menu under it offers, from the
    // menu's own labels: the hand-kept list promised five and the menu made
    // six, so the write-off read as an offer the panel never mentioned.
    expect(manual).toHaveTextContent(
      "Receipt, Delivery, Transfer, Internal receipt, Internal issue, Scrap",
    );
  });

  it("tells a read-only account nothing to do about an entry or a month", () => {
    canWrite = false;
    renderWithProviders(<DocumentHistoryPage />);

    expect(
      screen.queryByText("Something wrong in an entry?"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Close month/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Closed months/ })).toHaveAttribute(
      "href",
      "/warehouse/periods",
    );
  });

  it("does not offer a manual document to a read-only account", () => {
    canWrite = false;
    renderWithProviders(<DocumentHistoryPage />);
    expect(
      screen.queryByRole("button", { name: /New document manually/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Document register/ }),
    ).toBeInTheDocument();
  });

  it("says so when nothing matches the search", async () => {
    answer([]);
    renderWithProviders(<DocumentHistoryPage />);
    expect(screen.getByText("Nothing has moved yet")).toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox"), "zzz");
    expect(
      screen.getByText("No documents match the filter"),
    ).toBeInTheDocument();
  });
});
