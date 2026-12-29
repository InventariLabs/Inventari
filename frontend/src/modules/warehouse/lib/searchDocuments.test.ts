/** The documents the app-wide search answers with. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { moduleRegistry } from "@/lib/moduleRegistry";
import { documentsApi } from "@/modules/warehouse/api/documents";
import { signInWith } from "@/test/auth";
import { documentRow, warehouseDocument } from "@/test/factories/documents";
import { formatDate } from "@/utils/formatters";
import "../module";

const list = vi.spyOn(documentsApi, "list");

/** What the app-wide search asks when the organization has the module on. */
function search(query: string) {
  const [provider] = moduleRegistry.getSearchProviders(["warehouse"]);
  return provider(query);
}

describe("app-wide search for a document number", () => {
  beforeEach(() => {
    list.mockReset();
    signInWith(["warehouse:read"]);
  });

  it("finds the document and says its type, date and partner", async () => {
    const row = documentRow(
      warehouseDocument({
        id: "doc-6",
        number: "IN/2026/006",
        type: "IN",
        partner_snapshot: { name: "Acme" },
      }),
    );
    list.mockResolvedValue({
      items: [{ ...row, document_date: "2026-11-20" }],
      total: 1,
    } as Awaited<ReturnType<typeof documentsApi.list>>);

    const results = await search("IN/2026/006");

    expect(list).toHaveBeenCalledWith({ number: "IN/2026/006", limit: 5 });
    expect(results).toEqual([
      {
        id: "document-doc-6",
        title: "IN/2026/006",
        subtitle: `Receipt · ${formatDate("2026-11-20")} · Acme`,
        path: "/warehouse/documents/doc-6",
        module: "warehouse",
      },
    ]);
  });

  it("asks nothing for a word, which no number is made of", async () => {
    expect(await search("out")).toEqual([]);
    expect(list).not.toHaveBeenCalled();
  });

  it("asks nothing for somebody who may only ask for goods", async () => {
    signInWith(["warehouse:request"]);

    expect(await search("IN/2026/006")).toEqual([]);
    expect(list).not.toHaveBeenCalled();
  });
});
