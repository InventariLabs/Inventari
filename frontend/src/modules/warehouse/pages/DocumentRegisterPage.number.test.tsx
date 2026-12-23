/**
 * Finding a document in the register by its number: what the field asks the
 * server, and what the screen shows while it does.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderRouted as render, screen, waitFor } from "@/test/utils";
import DocumentRegisterPage from "./DocumentRegisterPage";
import * as documentsHooks from "@/modules/warehouse/hooks/useDocuments";
import { documentsApi } from "@/modules/warehouse/api/documents";
import { downloadBlob } from "@/utils/helpers";

vi.mock("@/hooks/useModulePageHeader", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useModulePageHeader")>()),
  useModulePageHeader: () => ({ setHeader: vi.fn() }),
}));

vi.mock("@/modules/warehouse/hooks/useDocuments", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/modules/warehouse/hooks/useDocuments")
  >()),
  useDocumentRegister: vi.fn(),
  useDocumentRegisterRows: vi.fn(),
}));

vi.mock("@/modules/warehouse/hooks/useDocumentProfile", () => ({
  useDocumentProfile: () => ({ data: null, isLoading: false }),
}));

vi.mock("@/utils/helpers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/helpers")>()),
  downloadBlob: vi.fn(),
}));

const desktop = vi.hoisted(() => ({ value: false }));
vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => desktop.value,
}));

const totals = {
  currency: "USD",
  total_net: "20.00",
  total_tax: "4.60",
  total_gross: "24.60",
};

function serveRegister(documentCount: number) {
  const counted = {
    document_count: documentCount,
    documents_not_counted: 0,
    ...totals,
    totals_by_currency: [totals],
    totals_by_direction: [],
  };
  vi.mocked(documentsHooks.useDocumentRegister, {
    partial: true,
  }).mockReturnValue({
    data: {
      date_from: "2026-04-01",
      date_to: "2026-04-30",
      group_by: "type",
      groups: documentCount ? [{ key: "IN", label: "IN", ...counted }] : [],
      summary: {
        has_shipments: false,
        scrap_documents: 0,
        documents_without_value: 0,
        documents_not_counted: 0,
        total_documents: documentCount,
        ...totals,
        totals_by_currency: [totals],
        totals_by_direction: [],
      },
    },
    isLoading: false,
    isError: false,
  });
  vi.mocked(documentsHooks.useDocumentRegisterRows, {
    partial: true,
  }).mockReturnValue({
    data: {
      total: 1,
      limit: 50,
      offset: 0,
      has_more: false,
      total_capped: false,
      items: [
        {
          id: "doc-1",
          number: "IN/2026/006",
          type: "IN",
          status: "COMPLETED",
          date: "2026-03-05",
          partner_name: "Acme",
          source_location_id: null,
          target_location_id: null,
          source_location_name: null,
          target_location_name: null,
          total_net: "20.00",
          total_tax: "4.60",
          total_gross: "24.60",
          currency: "USD",
        },
      ],
    },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  });
}

const lastParams = () =>
  vi.mocked(documentsHooks.useDocumentRegister).mock.calls.at(-1)![0];
const lastRowsParams = () =>
  vi.mocked(documentsHooks.useDocumentRegisterRows).mock.calls.at(-1)![0];

describe.each([
  ["stacked", false],
  ["desktop", true],
])("DocumentRegisterPage — by number (%s)", (_name, isDesktop) => {
  beforeEach(() => {
    vi.clearAllMocks();
    desktop.value = isDesktop;
    serveRegister(1);
  });

  it("asks by the number typed and opens what it found", async () => {
    const user = userEvent.setup();
    const { search } = render(<DocumentRegisterPage />);
    expect(lastParams()).not.toHaveProperty("number");
    expect(screen.queryByText("IN/2026/006")).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Document number"), "2026/006");

    await waitFor(() =>
      expect(lastParams()).toMatchObject({ number: "2026/006" }),
    );
    expect(screen.getByText("IN/2026/006")).toBeInTheDocument();
    expect(lastRowsParams()).toMatchObject({ number: "2026/006" });
    expect(new URLSearchParams(search()).get("number")).toBe("2026/006");
    // The window is not what is read, and the screen says so.
    expect(screen.getByLabelText("From")).toBeDisabled();
    expect(screen.getByLabelText("To")).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent(
      "A search by number reads every date.",
    );
  });

  it("lets a group found be closed, and gives the window back", async () => {
    const user = userEvent.setup();
    render(<DocumentRegisterPage />, { address: "/?number=006" });
    expect(screen.getByText("IN/2026/006")).toBeInTheDocument();

    await user.click(screen.getByTestId("register-group-IN"));
    expect(screen.queryByText("IN/2026/006")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("register-group-IN"));
    expect(screen.getByText("IN/2026/006")).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Document number"));
    await waitFor(() => expect(lastParams()).not.toHaveProperty("number"));
    expect(screen.getByLabelText("From")).toBeEnabled();
  });

  it("exports what was found under a name that claims no range", async () => {
    const blob = new Blob(["a,b"]);
    const spy = vi
      .spyOn(documentsApi, "getRegisterCsv")
      .mockResolvedValue(blob);
    const user = userEvent.setup();
    render(<DocumentRegisterPage />, { address: "/?number=006" });

    await user.click(screen.getByRole("button", { name: "Export CSV" }));

    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ number: "006" }),
    );
    expect(downloadBlob).toHaveBeenCalledWith(blob, "register_search.csv");
  });

  it("says no document has the number, not that the range is empty", () => {
    serveRegister(0);
    render(<DocumentRegisterPage />, { address: "/?number=999" });

    expect(
      screen.getByText("No document in the register has a number like this."),
    ).toBeInTheDocument();
  });
});
