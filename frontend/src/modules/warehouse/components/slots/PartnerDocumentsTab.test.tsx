import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";
import { render, screen } from "@/test/utils";
import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { documentRow, warehouseDocument } from "@/test/factories/documents";
import type { Partner } from "@/types";
import PartnerDocumentsTab from "./PartnerDocumentsTab";

const partner = { id: "p1", name: "Kawiarnia Lipowa" } as Partner;

let asked: URLSearchParams | null = null;

function serveDocuments(
  items: ReturnType<typeof documentRow>[],
  total: number,
) {
  server.use(
    http.get("/api/v1/modules/my", () =>
      HttpResponse.json(["core", "warehouse"]),
    ),
    http.get("/api/v1/warehouse/documents", ({ request }) => {
      asked = new URL(request.url).searchParams;
      return HttpResponse.json({ items, total, offset: 0, limit: 10 });
    }),
  );
}

beforeEach(() => {
  asked = null;
  signInWith(["warehouse:read"]);
});

afterEach(() => {
  signOut();
});

describe("the partner page's Documents tab", () => {
  it("lists the partner's latest documents and leads to all of them", async () => {
    serveDocuments(
      [
        documentRow(
          warehouseDocument({
            id: "d1",
            type: "OUT",
            number: "WZ/2026/041",
            status: "COMPLETED",
            partner_id: "p1",
          }),
        ),
      ],
      14,
    );
    const user = userEvent.setup();

    render(<PartnerDocumentsTab data={{ partner }} />);

    expect(await screen.findByText(/WZ\/2026\/041/)).toBeVisible();
    expect(asked?.get("partner_id")).toBe("p1");
    expect(asked?.get("sort_order")).toBe("desc");
    await user.click(screen.getByRole("button", { name: "All documents" }));
    expect(window.location.pathname).toBe("/warehouse/all");
    expect(window.location.search).toBe("?partner_id=p1");
  });

  it("says no document names the partner yet", async () => {
    serveDocuments([], 0);

    render(<PartnerDocumentsTab data={{ partner }} />);

    expect(
      await screen.findByText("No documents with this partner yet"),
    ).toBeVisible();
  });
});
