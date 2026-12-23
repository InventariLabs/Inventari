/**
 * What a register row says about places: a movement between two shows both
 * ends in order, and a single place says whether goods left it or reached it.
 */
import { describe, expect, it, vi } from "vitest";
import { renderRouted as render, screen } from "@/test/utils";
import DocumentRegisterPage from "./DocumentRegisterPage";
import * as documentsHooks from "@/modules/warehouse/hooks/useDocuments";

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

const row = (
  type: string,
  source: string | null,
  target: string | null,
  partner: string | null = null,
) => ({
  id: `${type}-${source}-${target}`,
  number: `${type}/001`,
  type,
  status: "COMPLETED",
  date: "2026-03-05",
  partner_name: partner,
  source_location_id: source,
  target_location_id: target,
  source_location_name: source,
  target_location_name: target,
  total_net: null,
  total_tax: null,
  total_gross: null,
  currency: null,
});

function serveRows(items: ReturnType<typeof row>[]) {
  const money = {
    documents_not_counted: 0,
    currency: null,
    total_net: null,
    total_tax: null,
    total_gross: null,
    totals_by_currency: [],
    totals_by_direction: [],
  };
  vi.mocked(documentsHooks.useDocumentRegister, {
    partial: true,
  }).mockReturnValue({
    data: {
      date_from: "2026-03-01",
      date_to: "2026-03-31",
      group_by: "type",
      groups: [
        { key: "INT", label: "INT", document_count: items.length, ...money },
      ],
      summary: {
        has_shipments: false,
        scrap_documents: 0,
        documents_without_value: 0,
        total_documents: items.length,
        ...money,
      },
    },
    isLoading: false,
    isError: false,
  });
  vi.mocked(documentsHooks.useDocumentRegisterRows, {
    partial: true,
  }).mockReturnValue({
    data: {
      total: items.length,
      limit: 50,
      offset: 0,
      has_more: false,
      total_capped: false,
      items,
    },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  });
}

describe.each([
  ["mobile", false],
  ["desktop", true],
])("DocumentRegisterPage — places (%s)", (_name, isDesktop) => {
  it.each([
    ["a transfer", row("INT", "Store", "Bar"), "Store → Bar"],
    ["an internal issue", row("INTERNAL_OUT", "Store", null), "From Store"],
    ["an internal receipt", row("INTERNAL_IN", null, "Bar"), "To Bar"],
    ["a stock count", row("ADJUSTMENT", null, "Bar"), "Bar"],
    ["a partner's document", row("OUT", "Store", null, "Acme"), "Acme"],
  ])("names %s", (_case, document, subject) => {
    desktop.value = isDesktop;
    serveRows([document]);

    // The search by number opens the group.
    render(<DocumentRegisterPage />, { address: "/?number=001" });

    expect(screen.getByText(subject, { exact: true })).toBeInTheDocument();
  });
});
