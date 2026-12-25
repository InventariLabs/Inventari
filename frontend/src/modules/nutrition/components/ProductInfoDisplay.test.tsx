import { describe, it, expect, vi, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import { render, screen, waitFor } from "@/test/utils";
import { server } from "@/test/mocks/server";
import { onePage } from "@/test/mocks/page";
import { serveLocations } from "@/test/serveLocations";
import { settle } from "@/test/time";
import ProductInfoDisplay from "./ProductInfoDisplay";

const profile = vi.hoisted(() => ({ seed: "food_home" }));
vi.mock("@/hooks/useActiveProfile", () => ({
  useActiveProfile: () => ({ id: profile.seed, seed_profile: profile.seed }),
}));

const CATEGORIES = [
  ...["food", "cold_storage", "dry_goods", "equipment"].map((tag) => ({
    id: tag,
    name: tag,
    context_tag: tag,
  })),
  { id: "mine", name: "My things" },
].map((category) => ({ ...category, sort_order: 1, field_definitions: [] }));

const metadata = {
  off_enriched: true,
  nutrition: { energy_kcal: 539, proteins: 6.3 },
};

function show(category_id?: string, location_id?: string) {
  render(
    <ProductInfoDisplay
      data={{ formData: { metadata, category_id, location_id } }}
    />,
  );
}

let answered = 0;

/** The category decides, so the answer waits for it to be read. */
async function expectPanel(shown: boolean) {
  await waitFor(() => expect(answered).toBe(1));
  await settle();
  await waitFor(() => expect(Boolean(screen.queryByText("539"))).toBe(shown));
}

const serve = (tracked: string[] = []) => {
  serveLocations([{ id: "loc-1", name: "Shelf", context_schema: tracked }]);
  server.use(
    http.get("*/api/v1/categories", () => {
      answered += 1;
      return HttpResponse.json(onePage(CATEGORIES));
    }),
  );
};

beforeEach(() => {
  answered = 0;
  profile.seed = "food_home";
  serve();
});

describe("ProductInfoDisplay on the product form", () => {
  it("shows the panel before any category is chosen", async () => {
    show();
    await expectPanel(true);
  });

  it.each(["food", "cold_storage", "dry_goods"])(
    "shows the panel under a %s category",
    async (category) => {
      show(category);
      await expectPanel(true);
    },
  );

  it.each([
    ["food_home", true],
    ["equipment_wms", false],
  ])(
    "takes a home-made category the way the %s profile does",
    async (seed, shown) => {
      profile.seed = seed;
      show("mine");
      await expectPanel(shown);
    },
  );

  it("shows nothing under an equipment category", async () => {
    show("equipment");
    await expectPanel(false);
  });

  it.each([
    [["expiry_date"], "equipment", true],
    [["serial_number"], "food", false],
  ])("goes by the location's own list %j", async (tracked, category, shown) => {
    serve(tracked);
    show(category, "loc-1");
    await expectPanel(shown);
  });
});
