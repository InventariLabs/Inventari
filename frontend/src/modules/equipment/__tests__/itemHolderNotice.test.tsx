import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import ItemHolderNotice from "@/modules/equipment/components/ItemHolderNotice";
import { server } from "@/test/mocks/server";
import { signInWith } from "@/test/auth";
import { renderRouted, screen, waitFor } from "@/test/utils";
import { buildItem } from "@/test/factories/item";

const asset = buildItem({
  id: "asset-1",
  name: "Drill",
  metadata: { equipment: { status: "in_use" } },
});

function serveHistory(rows: unknown[]) {
  let asked = 0;
  server.use(
    http.get("*/equipment/assignments/item/asset-1", () => {
      asked += 1;
      return HttpResponse.json({ items: rows });
    }),
  );
  return () => asked;
}

describe("the asset notice on a product's page", () => {
  it("says who has the asset and leads to its page", async () => {
    signInWith(["equipment:read"]);
    serveHistory([
      {
        id: "a-1",
        holder_kind: "person",
        holder_name: "Dorota",
        checked_in_at: null,
      },
    ]);
    renderRouted(<ItemHolderNotice data={{ item: asset }} />);

    expect(await screen.findByText("Dorota")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open asset" })).toHaveAttribute(
      "href",
      "/equipment/asset-1",
    );
  });

  it("says nothing about an asset that is back", async () => {
    signInWith(["equipment:read"]);
    const asked = serveHistory([
      {
        id: "a-1",
        holder_kind: "person",
        holder_name: "Dorota",
        checked_in_at: "2026-12-01T10:00:00Z",
      },
    ]);
    renderRouted(<ItemHolderNotice data={{ item: asset }} />);

    await waitFor(() => expect(asked()).toBe(1));
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
