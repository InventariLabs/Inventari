import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";
import { addDays, format } from "date-fns";
import { toast } from "sonner";
import { render, screen, waitFor } from "@/test/utils";
import { server } from "@/test/mocks/server";
import { onePage } from "@/test/mocks/page";
import { serveLocations } from "@/test/serveLocations";
import { signInWith, signOut } from "@/test/auth";
import { buildItem, buildItemTemplate } from "@/test/factories/item";
import ItemEditModal from "./ItemEditModal";
import type { Item } from "@/types";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

const profile = vi.hoisted(() => ({ seed: "food_home" }));
vi.mock("@/hooks/useActiveProfile", () => ({
  useActiveProfile: () => ({ id: profile.seed, seed_profile: profile.seed }),
}));

const CATEGORIES = [
  { id: "tools", name: "Tools", context_tag: "equipment" },
  { id: "dairy", name: "Dairy", context_tag: "cold_storage" },
  { id: "mine", name: "My things" },
].map((category) => ({ ...category, sort_order: 1, field_definitions: [] }));

function serve(
  item: Partial<Item>,
  tracked: string[] = [],
  template: Partial<NonNullable<Item["template"]>> = {},
) {
  serveLocations([{ id: "loc-1", name: "Shelf", context_schema: tracked }]);
  server.use(
    http.get("*/api/v1/items/product-templates/:id", () =>
      HttpResponse.json({ id: "tpl-1", name: "Printer" }),
    ),
    http.get("*/api/v1/categories", () =>
      HttpResponse.json(onePage(CATEGORIES)),
    ),
    http.get("*/api/v1/items/:id", () =>
      HttpResponse.json(
        buildItem({
          id: "1",
          name: "Printer",
          template_id: "tpl-1",
          template: buildItemTemplate(template),
          ...item,
        }),
      ),
    ),
  );
}

const inDays = (days: number) =>
  format(addDays(new Date(), days), "yyyy-MM-dd");

const open = () => render(<ItemEditModal itemId="1" onClose={vi.fn()} />);

const keepsFor = () => screen.queryByLabelText(/keeps for/i);
const expiry = () =>
  document.querySelector('[data-field-key="expiry_date"]') as Element | null;

/** The form has read the record, its category and its place. */
async function settled() {
  await screen.findByDisplayValue("Printer");
  await screen.findByText("Shelf");
}

beforeEach(() => {
  profile.seed = "food_home";
  signInWith(["items:read", "items:write"]);
});
afterEach(() => signOut());

describe("shelf life on the product form", () => {
  it("is not asked of a printer filed under Tools", async () => {
    serve({ category_id: "tools" });
    open();
    await settled();

    await waitFor(() => expect(keepsFor()).not.toBeInTheDocument());
    expect(expiry()).toBeNull();
  });

  it("follows the category picked while the form is open", async () => {
    serve({ category_id: "tools" });
    open();
    await settled();
    await waitFor(() => expect(keepsFor()).not.toBeInTheDocument());

    await userEvent.click(screen.getByRole("combobox", { name: /category/i }));
    await userEvent.click(await screen.findByRole("button", { name: /Dairy/ }));

    await waitFor(() => expect(keepsFor()).toBeInTheDocument());
    expect(expiry()).not.toBeNull();
  });

  it.each([
    ["food_home", true],
    ["equipment_wms", false],
  ])(
    "takes a home-made category the way the %s profile does",
    async (seed, shown) => {
      profile.seed = seed;
      serve({ category_id: "mine" });
      open();
      await settled();

      await waitFor(() => expect(Boolean(keepsFor())).toBe(shown));
      expect(Boolean(expiry())).toBe(shown);
    },
  );

  it.each([
    [["expiry_date"], "tools", true],
    [["serial_number"], "dairy", false],
  ])("goes by the location's own list %j", async (tracked, category, shown) => {
    serve({ category_id: category }, tracked);
    open();
    await settled();

    await waitFor(() => expect(Boolean(expiry())).toBe(shown));
    expect(Boolean(keepsFor())).toBe(shown);
  });

  it("warns when a home-made category would drop a filled expiry date", async () => {
    profile.seed = "equipment_wms";
    serve({ category_id: "dairy", expiry_date: inDays(60) });
    open();
    await settled();

    await userEvent.click(screen.getByRole("combobox", { name: /category/i }));
    await userEvent.click(
      await screen.findByRole("button", { name: /My things/ }),
    );

    expect(toast.warning).toHaveBeenCalledWith(
      expect.stringContaining("Expiry"),
    );
  });

  it("never hides a number the product already keeps", async () => {
    serve({ category_id: "tools" }, [], { frozen_shelf_life_days: 90 });
    open();
    await settled();

    // The field, not the "?" beside its label, which the label names too.
    const frozen = () =>
      screen.getByLabelText(/frozen/i, { selector: "input" });
    expect(frozen()).toHaveValue(90);
    // Emptied to be typed again, the field stays.
    await userEvent.clear(frozen());
    expect(keepsFor()).toBeInTheDocument();
  });

  it("stays for a product filed under no category", async () => {
    serve({ category_id: null }, ["serial_number"]);
    open();
    await settled();

    expect(keepsFor()).toBeInTheDocument();
  });
});
