import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";

import { signInWith, signOut } from "@/test/auth";
import { server } from "@/test/mocks/server";
import { renderRouted } from "@/test/utils";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import StockLevelsPage from "./StockLevelsPage";

/**
 * Stock levels counts everything that lies somewhere, while the product and
 * location lists leave out what modules own. The reader is told so exactly
 * when the lists really differ.
 */

const NOTICE = /This list also shows what belongs to modules/;

const page = (items: unknown[], total = items.length) => ({
  items,
  total,
  limit: 50,
  offset: 0,
  has_more: false,
});

/** What the organization has, and what each probe has been asked for. */
function organizationWith({
  showModuleData = false,
  moduleRecords = 0,
  inModulePlace = 0,
}: {
  showModuleData?: boolean;
  moduleRecords?: number;
  inModulePlace?: number;
}) {
  const probes: string[] = [];
  server.use(
    http.get("/api/v1/organizations/my", () =>
      HttpResponse.json({
        id: "1",
        name: "Org",
        settings: { show_module_data: showModuleData },
      }),
    ),
    http.get("/api/v1/stock-quants", () =>
      HttpResponse.json(
        page([
          {
            id: "q1",
            product_template_id: "p1",
            location_id: "l1",
            lot_id: null,
            quantity: "6.000",
            reserved_quantity: "0.000",
            available_quantity: "6.000",
            product_name: "Rye flour",
            uom_symbol: "kg",
            location_name: "Aisle 1",
            lot_name: null,
            lot_status: null,
          },
        ]),
      ),
    ),
    http.get("/api/v1/items", ({ request }) => {
      const general = new URL(request.url).searchParams.has(
        "exclude_module_contexts",
      );
      probes.push(general ? "general" : "everything");
      return HttpResponse.json(page([], general ? 5 : 5 + moduleRecords));
    }),
    http.get("/api/v1/locations", ({ request }) => {
      const asked = new URL(request.url).searchParams;
      if (!asked.has("module_owned_only")) return HttpResponse.json(page([]));
      probes.push("places");
      // The place a module brings with it stands there from the first day.
      return HttpResponse.json(
        page([
          {
            id: "store",
            name: "Equipment Store",
            context_tag: "equipment",
            total_items_count: inModulePlace,
          },
        ]),
      );
    }),
  );
  return probes;
}

function renderPage(address = "/inventory/stock") {
  renderRouted(
    <PageHeaderContext.Provider value={{ data: {}, setHeader: vi.fn() }}>
      <StockLevelsPage />
    </PageHeaderContext.Provider>,
    { address },
  );
}

const allProbed = (probes: string[]) =>
  waitFor(() =>
    expect([...new Set(probes)].sort()).toEqual([
      "everything",
      "general",
      "places",
    ]),
  );

describe("StockLevelsPage beside lists that leave module records out", () => {
  beforeEach(() => {
    signInWith(["items:read", "admin:access"]);
  });

  afterEach(() => {
    signOut();
  });

  it("explains a module's record in the list and opens the setting", async () => {
    organizationWith({ moduleRecords: 1 });
    renderPage();

    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Open settings" }),
    ).toBeInTheDocument();
  });

  it("explains goods that stand in a module's place", async () => {
    organizationWith({ inModulePlace: 2 });
    renderPage();

    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
  });

  it("keeps the explanation while the reader narrows the list", async () => {
    organizationWith({ moduleRecords: 1 });
    renderPage("/inventory/stock?search=rye");

    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
  });

  it("says nothing while a module's place is empty", async () => {
    const probes = organizationWith({});
    renderPage();

    expect((await screen.findAllByText("Rye flour")).length).toBeGreaterThan(0);
    await allProbed(probes);
    await waitFor(() =>
      expect(screen.queryByText(NOTICE)).not.toBeInTheDocument(),
    );
  });

  it("says nothing when the other lists show module records too", async () => {
    organizationWith({ showModuleData: true, moduleRecords: 1 });
    renderPage();

    expect((await screen.findAllByText("Rye flour")).length).toBeGreaterThan(0);
    await waitFor(() =>
      expect(screen.queryByText(NOTICE)).not.toBeInTheDocument(),
    );
  });
});
