/**
 * A number handed out stays in the register whatever became of its document:
 * what the screen asks for, and how it tells the listed from the summed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderRouted as render, screen } from "@/test/utils";
import DocumentRegisterPage from "./DocumentRegisterPage";
import * as documentsHooks from "@/modules/warehouse/hooks/useDocuments";
import type { RegisterDocumentRow } from "@/modules/warehouse/types";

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

function row(number: string, status: string): RegisterDocumentRow {
  const summed = status === "COMPLETED";
  return {
    id: number,
    number,
    type: "IN",
    status,
    date: "2026-04-05",
    partner_name: "Acme",
    source_location_id: null,
    target_location_id: null,
    source_location_name: null,
    target_location_name: null,
    total_net: summed ? "20.00" : null,
    total_tax: summed ? "4.60" : null,
    total_gross: summed ? "24.60" : null,
    currency: "USD",
  };
}

function serveRegister(rows: RegisterDocumentRow[]) {
  const notCounted = rows.filter((each) => each.status !== "COMPLETED").length;
  const counted = {
    document_count: rows.length,
    documents_not_counted: notCounted,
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
      groups: [{ key: "IN", label: "IN", ...counted }],
      summary: {
        has_shipments: false,
        scrap_documents: 0,
        documents_without_value: 0,
        documents_not_counted: notCounted,
        total_documents: rows.length,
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
      total: rows.length,
      limit: 50,
      offset: 0,
      has_more: false,
      total_capped: false,
      items: rows,
    },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  });
}

describe.each([
  ["stacked", false],
  ["desktop", true],
])("DocumentRegisterPage — statuses (%s)", (_name, isDesktop) => {
  beforeEach(() => {
    vi.clearAllMocks();
    desktop.value = isDesktop;
    serveRegister([
      row("IN/2026/001", "COMPLETED"),
      row("IN/2026/002", "CONFIRMED"),
      row("IN/2026/003", "CANCELLED"),
    ]);
  });

  const openGroup = async () => {
    const user = userEvent.setup();
    render(<DocumentRegisterPage />);
    await user.click(screen.getByTestId("register-group-IN"));
  };

  it("asks for every status and marks the rows that are not completed", async () => {
    await openGroup();

    for (const hook of [
      documentsHooks.useDocumentRegister,
      documentsHooks.useDocumentRegisterRows,
    ]) {
      expect(vi.mocked(hook).mock.calls.at(-1)![0]).not.toHaveProperty(
        "status",
      );
    }
    expect(screen.getByText("Confirmed")).toBeInTheDocument();
    expect(screen.getByText("Cancelled")).toBeInTheDocument();
    expect(screen.queryByText("Completed")).not.toBeInTheDocument();
  });

  it("counts under the group sum only what the sum adds", async () => {
    await openGroup();

    const sum = isDesktop
      ? screen.getByText("Group total · 1")
      : screen.getByText("Group total").nextElementSibling;
    expect(sum).toHaveTextContent(/1$/);
  });

  it("says how many listed documents the totals leave out", () => {
    render(<DocumentRegisterPage />);

    expect(
      screen.getByText(/Cancelled or unfinished documents listed below: 2\./),
    ).toBeInTheDocument();
  });

  it("counts on the Documents card only what the totals add", () => {
    render(<DocumentRegisterPage />);

    expect(screen.getByText("Documents").nextElementSibling).toHaveTextContent(
      /^1$/,
    );
  });

  it("says nothing of the kind when every document listed is summed", () => {
    serveRegister([row("IN/2026/001", "COMPLETED")]);
    render(<DocumentRegisterPage />);

    expect(screen.queryByText(/listed below/)).not.toBeInTheDocument();
  });
});
