import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@/test/utils";
import { server } from "@/test/mocks/server";
import { LabelFactsSlot } from "@/modules/maker/components/LabelFactsSlot";
import type { LabelFacts } from "@/modules/maker/types/maker";
import { settle } from "@/test/time";
import { onePage } from "@/test/mocks/page";
import { serveLocations } from "@/test/serveLocations";
import { buildItem, buildItemTemplate } from "@/test/factories/item";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/useCanWrite", () => ({
  useCanWrite: () => true,
  useCanManage: () => true,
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

const item = buildItem({
  template_id: "tpl-butter",
  template: buildItemTemplate({ name: "Butter" }),
});

const unchecked: LabelFacts = {
  product_template_id: "tpl-butter",
  label_name: null,
  allergens: null,
  may_contain: [],
  suggested_allergens: ["milk"],
  recipe_id: null,
  derived_allergens: [],
  derived_may_contain: [],
  used_in: [],
};

/** A recipe's output with no category: nothing says it is not food. */
const UNFILED = { category_id: null, location_id: null };

const filedIn = (category_id: string) => ({ category_id, location_id: null });

let answered = 0;

function serve(
  facts: LabelFacts,
  usedIn: LabelFacts["used_in"] = [],
  tracked: string[] = [],
) {
  serveLocations([{ id: "loc-1", name: "Shelf", context_schema: tracked }]);
  server.use(
    http.get("*/api/v1/categories", () =>
      HttpResponse.json(onePage(CATEGORIES)),
    ),
    http.get("*/api/v1/maker/labelling/products/:id", () => {
      answered += 1;
      return HttpResponse.json({ ...facts, used_in: usedIn });
    }),
  );
}

/** The record under one category, as its card or its form hands it over. */
const filed = (category_id: string, location_id = "") => ({
  item: { ...item, category_id, location_id },
});

const box = () => screen.queryByTestId("maker-label-facts");

/** Both the label facts and what decides the box are read. */
async function expectBox(shown: boolean) {
  await waitFor(() => expect(answered).toBe(1));
  await settle();
  await waitFor(() => expect(Boolean(box())).toBe(shown));
}

describe("LabelFactsSlot", () => {
  let saved: unknown;

  beforeEach(() => {
    saved = undefined;
    answered = 0;
    profile.seed = "food_home";
    server.use(
      http.put("*/api/v1/maker/labelling/products/:id", async ({ request }) => {
        saved = await request.json();
        return HttpResponse.json({
          ...unchecked,
          ...(saved as object),
        });
      }),
    );
  });

  it("offers what an ingredient's name suggests, and saves it only once confirmed", async () => {
    serve(unchecked, [UNFILED]);
    render(<LabelFactsSlot data={{ item }} />);

    expect(
      await screen.findByText(
        "Allergens not checked yet. The name suggests: Milk.",
      ),
    ).toBeInTheDocument();
    expect(saved).toBeUndefined();

    fireEvent.click(screen.getByTestId("maker-label-confirm-suggestion"));

    await waitFor(() =>
      expect(saved).toEqual({
        label_name: null,
        allergens: ["milk"],
        may_contain: [],
      }),
    );
  });

  it("says a checked product contains none, and what it may contain", async () => {
    serve({ ...unchecked, allergens: [], may_contain: ["nuts"] }, [UNFILED]);
    render(<LabelFactsSlot data={{ item }} />);

    expect(await screen.findByTestId("maker-label-contains")).toHaveTextContent(
      "None",
    );
    expect(screen.getByTestId("maker-label-may-contain")).toHaveTextContent(
      "Nuts",
    );
  });

  it("shows a made product's allergens with the ingredient that brings each", async () => {
    serve({
      ...unchecked,
      product_template_id: "tpl-cake",
      allergens: ["sesame"],
      recipe_id: "recipe-cake",
      recipe_name: "Cake, without nuts",
      derived_allergens: [
        {
          allergen: "gluten",
          sources: [{ template_id: "tpl-flour", name: "Wheat flour" }],
          declared_on_product: false,
        },
        {
          allergen: "sesame",
          sources: [],
          declared_on_product: true,
        },
      ],
    });
    render(<LabelFactsSlot data={{ item }} />);

    expect(await screen.findByTestId("maker-label-contains")).toHaveTextContent(
      "Sesame",
    );
    expect(screen.getByText("Declared on this product")).toBeInTheDocument();
    const derived = screen.getByTestId("maker-label-derived");
    expect(derived).toHaveTextContent("Gluten — from Wheat flour");
    expect(derived).toHaveTextContent("Sesame — declared on the product");
    // A product may have several BOMs: the card names the one it read.
    expect(screen.getByText("From the main recipe")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Cake, without nuts" }),
    ).toHaveAttribute("href", "/maker/recipes/recipe-cake");
    expect(
      screen.getByText(/Computed from the recipe and its ingredients' cards/),
    ).toBeInTheDocument();
  });

  it("keeps the name a product goes under in a list when the field is left", async () => {
    serve({ ...unchecked, allergens: ["gluten"] }, [UNFILED]);
    render(<LabelFactsSlot data={{ item }} />);

    const field = await screen.findByTestId("maker-label-name-input");
    fireEvent.change(field, { target: { value: "Wheat flour" } });
    fireEvent.blur(field);

    await waitFor(() =>
      expect(saved).toEqual({
        label_name: "Wheat flour",
        allergens: ["gluten"],
        may_contain: [],
      }),
    );
  });

  it("does not ask a made product to check what its BOM already answers", async () => {
    serve({
      ...unchecked,
      recipe_id: "recipe-cake",
      suggested_allergens: [],
    });
    render(<LabelFactsSlot data={{ item }} />);

    expect(await screen.findByTestId("maker-label-contains")).toHaveTextContent(
      "None",
    );
    expect(screen.queryByTestId("maker-label-unchecked")).toBeNull();
  });

  it("says the answer is missing when the card's label could not be read", async () => {
    server.use(
      http.get("*/api/v1/maker/labelling/products/:id", () =>
        HttpResponse.json({ detail: "down" }, { status: 500 }),
      ),
    );
    render(<LabelFactsSlot data={{ item }} />);

    expect(
      await screen.findByTestId("maker-label-facts", {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("stays away from a product no formula touches", async () => {
    serve(unchecked);
    render(<LabelFactsSlot data={{ item }} />);

    // The answer is in, and still nothing: not a slot waiting to load.
    await expectBox(false);
  });

  it.each([
    ["a screw in a shelf", unchecked, [filedIn("tools")], false],
    [
      "the shelf itself",
      { ...unchecked, recipe_id: "recipe-shelf" },
      [],
      false,
    ],
    ["a box in a cake", unchecked, [filedIn("dairy")], true],
    [
      "a part of a filling that a cake takes",
      unchecked,
      [filedIn("tools"), filedIn("dairy")],
      true,
    ],
    ["a part of something filed nowhere", unchecked, [UNFILED], true],
    [
      "a product already answered for",
      { ...unchecked, allergens: [] },
      [filedIn("tools")],
      true,
    ],
    [
      "a product with a name for the list",
      { ...unchecked, label_name: "Beech wood" },
      [],
      true,
    ],
  ])("asks by what %s goes into", async (_case, facts, usedIn, shown) => {
    serve(facts, usedIn);
    render(<LabelFactsSlot data={filed("tools")} />);

    await expectBox(shown);
  });

  it("asks of flour in a cake, and says it is not checked", async () => {
    serve(unchecked, [filedIn("dairy")]);
    render(<LabelFactsSlot data={filed("dairy")} />);

    expect(
      await screen.findByTestId("maker-label-unchecked"),
    ).toBeInTheDocument();
  });

  it.each([
    ["food_home", true],
    ["equipment_wms", false],
  ])(
    "takes a home-made category the way the %s profile does",
    async (seed, shown) => {
      profile.seed = seed;
      serve(unchecked);
      render(<LabelFactsSlot data={filed("mine")} />);

      await expectBox(shown);
    },
  );

  it.each([
    [["expiry_date"], "tools", true],
    [["serial_number"], "dairy", false],
  ])("goes by the location's own list %j", async (tracked, category, shown) => {
    serve(unchecked, [], tracked);
    render(<LabelFactsSlot data={filed(category, "loc-1")} />);

    await expectBox(shown);
  });

  it("follows the category picked in the open form", async () => {
    serve(unchecked, [filedIn("tools")]);
    const data = filed("tools");
    const { rerender } = render(<LabelFactsSlot data={data} />);
    await expectBox(false);

    rerender(
      <LabelFactsSlot data={{ ...data, formData: { category_id: "dairy" } }} />,
    );

    expect(
      await screen.findByTestId("maker-label-unchecked"),
    ).toBeInTheDocument();
  });
});
