import { afterEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";

import { moduleRegistry } from "@/lib/moduleRegistry";
import { signInWith, signOut } from "@/test/auth";
import { onePage } from "@/test/mocks/page";
import { server } from "@/test/mocks/server";
import "../module";

afterEach(() => signOut());

/** Serves the order list and keeps what each request asked for. */
function serveOrders(): URLSearchParams[] {
  const asked: URLSearchParams[] = [];
  server.use(
    http.get("/api/v1/sales/orders", ({ request }) => {
      asked.push(new URL(request.url).searchParams);
      return HttpResponse.json(
        onePage([
          { id: "o-1", number: "SO/2026/001", partner_name: "Café Aroma" },
          { id: "o-2", number: "SO/2026/002", partner_name: null },
        ]),
      );
    }),
  );
  return asked;
}

const search = (query: string) =>
  moduleRegistry.getModule("sales")!.searchProvider!(query);

describe("orders in the global search", () => {
  it("asks the order list for the typed text and opens the order itself", async () => {
    signInWith(["sales:read"]);
    const asked = serveOrders();

    expect(await search("Aroma")).toEqual([
      {
        id: "sales-order-o-1",
        title: "SO/2026/001",
        subtitle: "Café Aroma",
        path: "/sales/orders/o-1",
        module: "sales",
      },
      {
        id: "sales-order-o-2",
        title: "SO/2026/002",
        subtitle: undefined,
        path: "/sales/orders/o-2",
        module: "sales",
      },
    ]);
    expect(asked.map((params) => params.get("search"))).toEqual(["Aroma"]);
    expect(asked[0].get("limit")).toBe("5");
  });

  it("asks nothing for an account that may not read sales", async () => {
    signInWith(["items:read"]);
    const asked = serveOrders();

    expect(await search("Aroma")).toEqual([]);
    expect(asked).toEqual([]);
  });
});
