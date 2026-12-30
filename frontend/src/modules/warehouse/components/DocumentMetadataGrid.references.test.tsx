import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DocumentMetadataGrid } from "./DocumentMetadataGrid";
import type { WarehouseDocument } from "../types";
import { documentLine } from "@/test/factories/documents";

const modules = vi.hoisted(() => ({ enabled: [] as string[] }));
vi.mock("@/contexts/ModulesContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/contexts/ModulesContext")>()),
  useEnabledModulesOptional: () => modules.enabled,
}));

/**
 * What a document points at, read months later from its own page: the
 * order it was received against, and the reference it carries.
 */

const t = (key: string) =>
  ({
    "warehouse:fields.sourceOrder": "Purchase order",
    "warehouse:fields.externalReference": "Reference / related document",
    "warehouse:references.stockTake": "Stock take",
    "warehouse:references.recipeProduction": "Recipe production",
    "warehouse:references.mcpServer": "MCP server",
    "warehouse:returns.listed": "Returns",
    "warehouse:fields.requestedBy": "Asked by",
    "warehouse:reasons.correction.codes.COUNT_ERROR": "Counting error",
  })[key] ?? key;

const ID = "3f2b8c1e-5d4a-4b6f-9e7d-1a2b3c4d5e6f";

function receipt(
  overrides: Partial<WarehouseDocument> = {},
): WarehouseDocument {
  return {
    id: "doc-1",
    organization_id: "org-1",
    type: "IN",
    number: "PZ/2026/11/0001",
    status: "COMPLETED",
    partner_id: null,
    source_location_id: null,
    target_location_id: null,
    scheduled_date: null,
    notes: null,
    external_reference: null,
    source_orders: [],
    lines: [],
    created_by: "u-1",
    created_at: "2026-11-19T09:00:00Z",
    updated_at: "2026-11-19T09:00:00Z",
    confirmed_at: null,
    completed_at: null,
    ...overrides,
  } as unknown as WarehouseDocument;
}

function renderGrid(doc: WarehouseDocument) {
  render(
    <MemoryRouter>
      <DocumentMetadataGrid
        doc={doc}
        isDraft={false}
        partners={[]}
        onPartnerChange={() => {}}
        formatDate={() => "2026-11-19"}
        formatDateTime={() => "2026-11-19 09:00"}
        t={t}
      />
    </MemoryRouter>,
  );
}

describe("DocumentMetadataGrid references", () => {
  beforeEach(() => {
    modules.enabled = ["stock_takes", "recipes"];
  });

  it("names the purchase order a receipt came from and links to it", () => {
    renderGrid(
      receipt({
        external_reference: "WZ-778/2026",
        source_orders: [{ id: "po-1", number: "PO/2026/11/0001" }],
      }),
    );

    expect(screen.getByText("Purchase order")).toBeVisible();
    expect(
      screen.getByRole("link", { name: /PO\/2026\/11\/0001/ }),
    ).toHaveAttribute("href", "/purchase-orders/po-1");
    expect(screen.getByText("WZ-778/2026")).toBeVisible();
  });

  it("does not repeat an order number kept as the reference", () => {
    renderGrid(
      receipt({
        external_reference: "PO/2026/11/0001",
        source_orders: [{ id: "po-1", number: "PO/2026/11/0001" }],
      }),
    );

    expect(screen.getAllByText("PO/2026/11/0001")).toHaveLength(1);
    expect(screen.queryByText("Reference / related document")).toBeNull();
  });

  it("names no order on a receipt without one", () => {
    renderGrid(receipt());

    expect(screen.queryByText("Purchase order")).toBeNull();
  });

  it("names a draft backorder by its kind, not by its raw identifier", () => {
    const spoken: unknown[] = [];
    render(
      <MemoryRouter>
        <DocumentMetadataGrid
          doc={receipt({
            generated_backorder_id: "bo-1",
            generated_backorder_number: "DRAFT-7FFC907ABBAB",
          })}
          isDraft={false}
          partners={[]}
          onPartnerChange={() => {}}
          formatDate={() => "2026-11-19"}
          formatDateTime={() => "2026-11-19 09:00"}
          t={(key, options) => {
            if (key === "warehouse:backorder.createdBanner")
              spoken.push(options?.number);
            return key === "warehouse:draftTitle"
              ? `draft ${String(options?.suffix)}`
              : key;
          }}
        />
      </MemoryRouter>,
    );

    expect(spoken).toContain("draft BBAB");
  });

  it("names a stock take's reference in words and links to its report", () => {
    renderGrid(
      receipt({ type: "INTERNAL_IN", external_reference: `stock_take:${ID}` }),
    );

    expect(screen.getByRole("link", { name: /Stock take/ })).toHaveAttribute(
      "href",
      `/inventory/stock-takes/${ID}/report`,
    );
    expect(screen.queryByText(new RegExp(ID))).toBeNull();
  });

  it("names a recipe's cooking in words and links to the recipe", () => {
    renderGrid(
      receipt({ type: "INTERNAL_OUT", external_reference: `recipe:${ID}` }),
    );

    expect(
      screen.getByRole("link", { name: /Recipe production/ }),
    ).toHaveAttribute("href", `/recipes/${ID}`);
  });

  it("names a picking session in words, with no page to open", () => {
    renderGrid(
      receipt({ type: "INTERNAL_OUT", external_reference: `picking:${ID}` }),
    );

    expect(screen.getByText("Recipe production")).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText(new RegExp(ID))).toBeNull();
  });

  it("names an agent's adjustment as the MCP server, with no page to open", () => {
    renderGrid(
      receipt({ type: "ADJUSTMENT", external_reference: `mcp:${ID}` }),
    );

    expect(screen.getByText("MCP server")).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText(new RegExp(ID))).toBeNull();
  });

  it("offers no page while the module that serves it is off", () => {
    modules.enabled = [];
    renderGrid(
      receipt({ type: "INTERNAL_IN", external_reference: `stock_take:${ID}` }),
    );

    expect(screen.getByText("Stock take")).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("leads from a sales order's number to the order while Sales is on", () => {
    modules.enabled = ["sales"];
    renderGrid(
      receipt({
        type: "OUT",
        external_reference: "SO/2026/001",
        meta_data: { sales: { order_id: ID, number: "SO/2026/001" } },
      }),
    );

    expect(screen.getByRole("link", { name: "SO/2026/001" })).toHaveAttribute(
      "href",
      `/sales/orders/${ID}`,
    );
  });

  it.each([
    ["Sales is off", [], "SO/2026/001"],
    ["the reader wrote another reference over it", ["sales"], "WZ-1"],
  ])("keeps the number as text where %s", (_why, enabled, reference) => {
    modules.enabled = enabled;
    renderGrid(
      receipt({
        type: "OUT",
        external_reference: reference,
        meta_data: { sales: { order_id: ID, number: "SO/2026/001" } },
      }),
    );

    expect(screen.getByText(reference)).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("keeps a typed reference that only looks like one, as typed", () => {
    renderGrid(receipt({ external_reference: "stock_take:week 4" }));

    expect(screen.getByText("stock_take:week 4")).toBeVisible();
  });
});

describe("DocumentMetadataGrid returns", () => {
  it("links each return raised against the document", () => {
    renderGrid(
      receipt({
        returns: [
          { id: "ret-1", number: "OUT/2026/0004", type: "OUT" },
          { id: "ret-2", number: "OUT/2026/0009", type: "OUT" },
        ],
      }),
    );

    expect(screen.getByRole("link", { name: "OUT/2026/0004" })).toHaveAttribute(
      "href",
      "/warehouse/documents/ret-1",
    );
    expect(screen.getByRole("link", { name: "OUT/2026/0009" })).toHaveAttribute(
      "href",
      "/warehouse/documents/ret-2",
    );
    expect(screen.getByText("Returns")).toBeInTheDocument();
  });

  it("says nothing of returns on a document nothing came back from", () => {
    renderGrid(receipt({ returns: [] }));

    expect(screen.queryByText("Returns")).not.toBeInTheDocument();
  });
});

describe("DocumentMetadataGrid requester", () => {
  it("names who asked for the goods, and nobody on an ordinary document", () => {
    renderGrid(receipt({ requested_by_name: "Ola Nowak" }));
    expect(screen.getByText("Asked by")).toBeVisible();
    expect(screen.getByText("Ola Nowak")).toBeVisible();

    cleanup();
    renderGrid(receipt({ requested_by_name: null }));
    expect(screen.queryByText("Asked by")).toBeNull();
  });
});

describe("DocumentMetadataGrid place", () => {
  it.each([
    ["ADJUSTMENT", "warehouse:fields.location"],
    ["IN", "warehouse:fields.targetLocation"],
  ] as const)("labels the place of a %s document", (type, label) => {
    renderGrid(receipt({ type, target_location_name: "Main store" }));

    expect(screen.getByText(label)).toBeInTheDocument();
  });
});

describe("DocumentMetadataGrid places", () => {
  const landed = (id: string, name: string) =>
    documentLine({ executed_location_id: id, executed_location_name: name });
  const asked = { target_location_id: "b", target_location_name: "Rack B" };

  it("names where a receipt's goods landed, not the shelf it asked for", () => {
    renderGrid(receipt({ ...asked, lines: [landed("a", "Rack A")] }));

    expect(screen.getByText("Rack A")).toBeInTheDocument();
    expect(screen.queryByText("Rack B")).not.toBeInTheDocument();
  });

  it("names every shelf a receipt's lines landed on, each once", () => {
    renderGrid(
      receipt({
        ...asked,
        lines: [
          landed("a", "Rack A"),
          landed("b", "Rack B"),
          landed("a", "Rack A"),
        ],
      }),
    );

    expect(screen.getByText("Rack A, Rack B")).toBeInTheDocument();
  });

  const planned = (id: string, name: string) =>
    documentLine({ planned_location_id: id, planned_location_name: name });

  it.each(["IN", "INTERNAL_IN"] as const)(
    "names the shelf the plan sends a waiting %s receipt to, not the asked one",
    (type) => {
      renderGrid(
        receipt({
          ...asked,
          type,
          status: "CONFIRMED",
          lines: [planned("a", "Rack A")],
        }),
      );

      expect(screen.getByText("Rack A")).toBeInTheDocument();
      expect(screen.queryByText("Rack B")).not.toBeInTheDocument();
    },
  );

  it("names both shelves when the plan splits a receipt, even of one name", () => {
    renderGrid(
      receipt({
        ...asked,
        status: "CONFIRMED",
        lines: [
          planned("a", "Shelf 1"),
          planned("b", "Shelf 1"),
          planned("a", "Shelf 1"),
        ],
      }),
    );

    expect(screen.getByText("Shelf 1, Shelf 1")).toBeInTheDocument();
  });

  it("keeps the asked shelf on a cancelled receipt", () => {
    renderGrid(
      receipt({
        ...asked,
        status: "CANCELLED",
        lines: [planned("a", "Rack A")],
      }),
    );

    expect(screen.getByText("Rack B")).toBeInTheDocument();
  });

  it("leaves out the plan of a line a finished receipt brought nothing on", () => {
    renderGrid(
      receipt({
        ...asked,
        lines: [landed("c", "Rack C"), planned("a", "Rack A")],
      }),
    );

    expect(screen.getByText("Rack C")).toBeInTheDocument();
  });

  it("keeps the asked shelf while nothing has landed", () => {
    renderGrid(receipt({ ...asked, status: "DRAFT", lines: [] }));

    expect(screen.getByText("Rack B")).toBeInTheDocument();
  });
});

describe("DocumentMetadataGrid on a transfer back that corrects its original", () => {
  it("names the corrected document once and reads the reason as a correction's", () => {
    renderGrid(
      receipt({
        type: "INT",
        return_of_id: "doc-0",
        return_of_number: "MM/2026/11/0001",
        corrects_document_id: "doc-0",
        external_reference: "MM/2026/11/0001",
        reason_code: "COUNT_ERROR",
      }),
    );

    const named = screen.getAllByText(/MM\/2026\/11\/0001/);
    expect(named).toHaveLength(1);
    expect(named[0].closest("a")).toHaveAttribute(
      "href",
      "/warehouse/documents/doc-0",
    );
    expect(screen.getByText("Counting error")).toBeVisible();
  });
});
