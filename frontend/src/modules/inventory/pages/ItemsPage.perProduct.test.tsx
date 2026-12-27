import "@/modules/shopping_lists/module";
import "@/modules/nutrition/module";
import "@/modules/announcements/module";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import { signInWith, signOut } from "@/test/auth";
import { buildItem } from "@/test/factories/item";
import { server } from "@/test/mocks/server";
import { serveLocations } from "@/test/serveLocations";
import { renderRouted, screen, within } from "@/test/utils";
import { mockWideViewport } from "@/test/viewport";
import ItemsPage from "./ItemsPage";

const atHome = vi.hoisted(() => ({ current: true }));
vi.mock("@/hooks/useIsHomeProfile", () => ({
  useIsHomeProfile: () => atHome.current,
}));

let listQueries: URLSearchParams[] = [];

const record = buildItem({
  id: "sooner",
  name: "Smoked bacon",
  template_id: "tpl-1",
  quantity: "0.5",
  uom_id: "2",
  uom: {
    id: "2",
    name: "Kilogram",
    symbol: "kg",
    category_name: "Weight",
    rounding: "0.001",
  },
  location_id: "fridge",
});

beforeEach(() => {
  atHome.current = true;
  listQueries = [];
  signInWith(["items:read", "items:write", "locations:read"]);
  mockWideViewport();
  serveLocations([{ id: "fridge", name: "Fridge" }]);
  server.use(
    http.get("/api/v1/items", ({ request }) => {
      const params = new URL(request.url).searchParams;
      listQueries.push(params);
      const row =
        params.get("per_product") === "true"
          ? {
              ...record,
              packs: {
                ids: ["sooner", "later"],
                quantity: "1.2",
                places: 1,
              },
            }
          : record;
      return HttpResponse.json({ items: [row], total: 1 });
    }),
  );
});
afterEach(() => signOut());

const page = () =>
  renderRouted(
    <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
      <ItemsPage />
    </PageHeaderContext.Provider>,
  );

describe("The product list", () => {
  it("shows a home one row per product, with all its packs together", async () => {
    page();

    const row = await screen.findByTestId("item-row");
    expect(row).toHaveTextContent("2 entries");
    expect(row).toHaveTextContent("1.2kg");
    expect(
      within(row).getByRole("link", { name: "Smoked bacon" }),
    ).toBeVisible();
  });

  it("lists a business profile's records one by one", async () => {
    atHome.current = false;
    page();

    const row = await screen.findByTestId("item-row");
    expect(row).toHaveTextContent("0.5kg");
    expect(row).not.toHaveTextContent("packs");
    expect(listQueries.some((q) => q.has("per_product"))).toBe(false);
  });
});
